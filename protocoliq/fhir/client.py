"""Minimal FHIR client for the SIIM hackathon server (HAPI, FHIR R5).

Follows the server's rules (see hackathon-docs agents/SKILL.md): `apikey` header,
retry only 429/5xx honouring Retry-After, no retry on 403/404/413, small pages.

Every successful GET is also written to data/fhir_cache/ so the demo keeps
working offline: event keys stop working Dec 2, 2026 at 6:00 PM CT and the
server wipes uploads nightly at 3:00 AM ET. Set PROTOCOLIQ_OFFLINE=1 to read
only from that cache.
"""

from __future__ import annotations

import hashlib
import json
import os
import threading
from collections.abc import Iterator
from typing import Any

import httpx

from protocoliq import siim
from protocoliq.config import DATA_DIR, FHIR_BASE_URL, SIIM_API_KEY

CACHE_DIR = DATA_DIR / "fhir_cache"
FHIR_JSON = "application/fhir+json"


class FhirError(RuntimeError):
    pass


class FhirClient:
    def __init__(self, base_url: str = FHIR_BASE_URL, api_key: str = SIIM_API_KEY, offline: bool | None = None):
        self.base = base_url.rstrip("/")
        self.offline = offline if offline is not None else os.environ.get("PROTOCOLIQ_OFFLINE") == "1"
        self._http = httpx.Client(
            timeout=httpx.Timeout(30, connect=6),  # an unreachable server must fail over to the snapshot quickly
            headers={"apikey": api_key, "Accept": FHIR_JSON, "Content-Type": FHIR_JSON},
        )

    # ------------------------------------------------------------ transport

    def _request(self, method: str, path: str, max_attempts: int = 5, **kw) -> httpx.Response:
        """One request through the shared SIIM gate (rate limit, 429/5xx retry). Raises FhirError on failure."""
        url = path if path.startswith("http") else f"{self.base}/{path.lstrip('/')}"
        try:
            r = siim.send(self._http, method, url, attempts=max_attempts, **kw)
        except httpx.TransportError as e:
            raise FhirError(f"{method} {path}: could not reach the FHIR server ({e.__class__.__name__})") from e
        if r.status_code == 429 or r.status_code >= 500:
            raise FhirError(f"{method} {path} still failing after {max_attempts} attempts ({r.status_code})")
        if r.status_code >= 400:
            raise FhirError(f"{method} {path} -> {r.status_code}: {r.text[:300]}")
        return r

    @staticmethod
    def _cache_key(path: str, params: dict | None) -> str:
        raw = path + json.dumps(params or {}, sort_keys=True)
        return hashlib.sha1(raw.encode()).hexdigest()[:16]

    def get(self, path: str, params: dict | None = None) -> dict[str, Any]:
        key = self._cache_key(path, params)
        cache = CACHE_DIR / f"{key}.json"
        if self.offline:
            if cache.exists():
                return json.loads(cache.read_text())
            raise FhirError(f"offline and not cached: {path} {params}")
        if siim.denied() and cache.exists():  # the key was just refused: do not ask 266 more times per refresh
            return json.loads(cache.read_text())
        try:
            data = self._request("GET", path, params=params).json()
        except (FhirError, ValueError):
            if cache.exists():  # server down / key expired -> last good copy
                return json.loads(cache.read_text())
            raise
        CACHE_DIR.mkdir(parents=True, exist_ok=True)
        # write-then-rename: another thread reading the same key never sees half a file
        tmp = cache.with_suffix(f".{threading.get_ident()}.tmp")
        tmp.write_text(json.dumps(data))
        tmp.replace(cache)
        return data

    # ------------------------------------------------------------ helpers

    def search(self, resource: str, params: dict | None = None, max_pages: int = 5) -> Iterator[dict]:
        """Yield resources from a search, following `next` links for a few pages."""
        params = {"_count": 100, **(params or {})}
        bundle = self.get(resource, params)
        for _ in range(max_pages):
            for e in bundle.get("entry", []):
                if "resource" in e:
                    yield e["resource"]
            nxt = next((ln["url"] for ln in bundle.get("link", []) if ln.get("relation") == "next"), None)
            if not nxt:
                return
            # HAPI builds `next` with its internal host; keep only the query string.
            bundle = self.get(f"{self.base}/?{nxt.split('?', 1)[1]}" if "?" in nxt else nxt)

    def read(self, resource: str, rid: str) -> dict:
        return self.get(f"{resource}/{rid}")

    def put(self, resource: dict) -> dict:
        return self._request("PUT", f"{resource['resourceType']}/{resource['id']}", json=resource).json()

    def transaction(self, resources: list[dict]) -> dict:
        """PUT many resources in one round trip (HAPI transaction bundle)."""
        bundle = {"resourceType": "Bundle", "type": "transaction", "entry": [
            {"resource": r, "request": {"method": "PUT", "url": f"{r['resourceType']}/{r['id']}"}} for r in resources]}
        return self._request("POST", "", json=bundle).json()

    def exists(self, resource: str, rid: str) -> bool:
        """Live check, bypassing the offline cache."""
        try:
            self._request("GET", f"{resource}/{rid}", max_attempts=2)
            return True
        except FhirError:
            return False

    def post(self, resource: dict) -> dict:
        return self._request("POST", resource["resourceType"], json=resource).json()
