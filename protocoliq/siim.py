"""One shared gate for every request to the SIIM hackathon server (FHIR and DICOMweb).

The server allows each API key 15 requests per second with short bursts, and asks clients to keep
few requests in flight. The FHIR client, the image viewer and the seeding job all use the same key,
so they share this gate: at most MAX_IN_FLIGHT requests at once, at most RATE per second, and 429 /
5xx answers are retried with the server's Retry-After (or a short backoff).

It also records whether the server answered recently, so the UI can say "live" or "snapshot".
"""

from __future__ import annotations

import random
import threading
import time

import httpx

MAX_IN_FLIGHT = 4
RATE = 10.0  # requests per second, kept under the server's 15/s
BURST = 6

_slots = threading.BoundedSemaphore(MAX_IN_FLIGHT)
_lock = threading.Lock()
_tokens = float(BURST)
_stamp = time.monotonic()

_last_ok = 0.0
_last_fail = 0.0
_down_until = 0.0  # after the server stayed unreachable through a full retry cycle: one quick attempt per request
DOWN_SECONDS = 60
_denied_until = 0.0  # the server refused the key (expired or revoked): readers go straight to their snapshot for a while
DENIED_SECONDS = 300


def _take_token() -> None:
    """Token bucket: block until one request may leave."""
    global _tokens, _stamp
    while True:
        with _lock:
            now = time.monotonic()
            _tokens = min(BURST, _tokens + (now - _stamp) * RATE)
            _stamp = now
            if _tokens >= 1:
                _tokens -= 1
                return
            wait = (1 - _tokens) / RATE
        time.sleep(wait)


def _retry_after(r: httpx.Response, attempt: int) -> float:
    ra = r.headers.get("Retry-After", "")
    base = float(ra) if ra.replace(".", "", 1).isdigit() else min(0.4 * 2**attempt, 8)
    return min(base, 20) + random.uniform(0, 0.3)


TRANSIENT = frozenset({429, 502, 503, 504})


def send(client: httpx.Client, method: str, url: str, *, attempts: int = 4, retry_500: bool = True, **kw) -> httpx.Response:
    """client.request through the shared gate. Retries 429 / 502 / 503 / 504 and transport errors, and a plain
    500 when retry_500 (the image server answers 500 for things it cannot do, which no retry will fix).

    Returns the last response (the caller checks the status); raises httpx.TransportError only when
    every attempt failed to reach the server.
    """
    global _last_ok, _last_fail, _down_until, _denied_until
    last_exc: httpx.TransportError | None = None
    r: httpx.Response | None = None
    if time.time() < _down_until:
        attempts = 1  # known to be down: fall back to the snapshot quickly instead of backing off again
    for attempt in range(attempts):
        _take_token()
        with _slots:
            try:
                r = client.request(method, url, **kw)
                last_exc = None
            except httpx.TransportError as e:
                last_exc, r = e, None
        if r is not None:
            retryable = r.status_code in TRANSIENT or (retry_500 and r.status_code >= 500)
            if not retryable:
                if r.status_code in (401, 403):
                    _last_fail = time.time()  # key expired or revoked
                    _denied_until = time.time() + DENIED_SECONDS
                else:
                    _last_ok = time.time()  # the server answered, even if with an error for this request
                return r
            if r.status_code >= 500:
                _last_fail = time.time()
        else:
            _last_fail = time.time()
        if attempt < attempts - 1:
            time.sleep(_retry_after(r, attempt) if r is not None else min(0.5 * 2**attempt, 4))
    if r is None or r.status_code >= 500:
        _down_until = time.time() + DOWN_SECONDS
    if r is not None:
        return r
    assert last_exc is not None
    raise last_exc


def denied() -> bool:
    """True for a few minutes after the server refused the key: a snapshot is the answer, asking again is not."""
    return time.time() < _denied_until


def status() -> str:
    """'live' when the server answered more recently than it failed, 'snapshot' when it did not, else 'unknown'."""
    if not _last_ok and not _last_fail:
        return "unknown"
    return "live" if _last_ok >= _last_fail else "snapshot"
