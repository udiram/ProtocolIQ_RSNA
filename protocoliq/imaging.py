"""Imaging for the viewer: SIIM DICOMweb studies, series metadata and pixel data.

Grayscale frames are sent as raw pixel values (after rescale slope/intercept) so the browser can
window/level them like a native viewer. Colour frames (photos, OCT fundus, pathology) are sent as
JPEG. Whole-slide pathology (SM) is shown as its lowest-resolution pyramid level, stitched.

The SIIM API key never leaves the server.
"""

from __future__ import annotations

import hashlib
import io
import json
import re
import threading
import zlib
from functools import lru_cache

import httpx
import numpy as np

from protocoliq import siim
from protocoliq.config import DATA_DIR, FHIR_BASE_URL, SIIM_API_KEY
from protocoliq.kb.pdf import LOCK as PDF_LOCK

DICOMWEB = FHIR_BASE_URL.rsplit("/fhir", 1)[0] + "/dicomweb"
_http = httpx.Client(timeout=httpx.Timeout(60, connect=6), headers={"apikey": SIIM_API_KEY})
JSON = {"Accept": "application/dicom+json"}
RAW_LE = {"Accept": 'multipart/related; type="application/octet-stream"; transfer-syntax=1.2.840.10008.1.2.1'}
RAW_ANY = {"Accept": 'multipart/related; type="application/octet-stream"; transfer-syntax=*'}
DICOM_FILE = {"Accept": 'multipart/related; type="application/dicom"; transfer-syntax=*'}
ENCAPSULATED_PDF = "1.2.840.10008.5.1.4.1.1.104.1"  # a report stored as a PDF inside a DICOM object
PDF_DPI = 130

IMAGE_MODALITIES = {"CT", "MR", "PT", "CR", "DX", "MG", "US", "XA", "RF", "NM", "OP", "OPT", "SM", "XC", "IO", "PX", "ES", "OT"}
MAX_GRAY = 1024  # longest side sent to the browser for grayscale
MAX_COLOR = 1600


def _v(d: dict, tag: str, i: int = 0):
    vals = d.get(tag, {}).get("Value") or []
    return vals[i] if len(vals) > i else None


def _vals(d: dict, tag: str) -> list:
    return d.get(tag, {}).get("Value") or []


def _get(url: str, **kw) -> httpx.Response:
    """GET through the shared SIIM gate: rate-limited, 429 and gateway errors retried. A plain 500 is not
    retried: the image server uses it for requests it cannot serve (e.g. frames of a PDF object)."""
    return siim.send(_http, "GET", url, retry_500=False, **kw)


# ---------------------------------------------------------------- on-disk copy
#
# A stored DICOM object never changes, so what was fetched once is kept on disk and served from there: the
# viewer gets faster, the image server gets fewer requests, and the studies shipped in data/dicom_cache keep
# opening after the hackathon key expires. Only the list of a patient's studies is asked live first.

CACHE = DATA_DIR / "dicom_cache"
CACHE_LIMIT = 1_500_000_000  # bytes written by this process; the snapshot shipped with the app is not counted
_written = 0
_disk_lock = threading.Lock()


def _slot(kind: str, *parts):
    name = hashlib.sha1("|".join(str(x) for x in parts).encode()).hexdigest()[:24]
    return CACHE / kind / name


def _disk_get(kind: str, *parts) -> bytes | None:
    try:
        return _slot(kind, *parts).read_bytes()
    except OSError:
        return None


def _disk_put(kind: str, data: bytes, *parts) -> None:
    global _written
    with _disk_lock:
        if _written + len(data) > CACHE_LIMIT:
            return
        _written += len(data)
    try:
        f = _slot(kind, *parts)
        f.parent.mkdir(parents=True, exist_ok=True)
        tmp = f.with_suffix(f".{threading.get_ident()}.tmp")
        tmp.write_bytes(data)
        tmp.replace(f)
    except OSError:
        pass  # a full or read-only disk only costs the cache


def _num(x, default=None):
    try:
        return float(x)
    except (TypeError, ValueError):
        return default


# ---------------------------------------------------------------- studies


@lru_cache(maxsize=64)
def studies(patient_id: str) -> list[dict]:
    """Every study whose DICOM PatientID (0010,0020) is this identifier. Matching is by identifier, never by
    name: two patients can share a name. Asked live (new studies appear); the saved list answers when the
    server does not."""
    try:
        out = _studies_live(patient_id)
    except Exception:  # noqa: BLE001 - rate limit exhausted, expired key, server down
        saved = _disk_get("studies", patient_id)
        if saved is None:
            raise
        return json.loads(saved)
    _disk_put("studies", json.dumps(out).encode(), patient_id)
    return out


def _studies_live(patient_id: str) -> list[dict]:
    r = _get(f"{DICOMWEB}/studies", params={"00100020": patient_id, "limit": 50,
                                            "includefield": "00081030,00080061,00080020,00201206,00201208"}, headers=JSON)
    r.raise_for_status()  # an error is raised, not cached: a rate-limited lookup must not stick as "no images"
    out = []
    for s in r.json():
        uid = _v(s, "0020000D")
        sr = _get(f"{DICOMWEB}/studies/{uid}/series", params={"includefield": "0008103E,00201209,00200011"}, headers=JSON)
        sr.raise_for_status()
        series = []
        for se in sr.json():
            mod = _v(se, "00080060")
            series.append({
                "uid": _v(se, "0020000E"), "modality": mod, "description": _v(se, "0008103E"),
                "number": _v(se, "00200011"), "count": _v(se, "00201209") or 0,
                "image": mod in IMAGE_MODALITIES,
            })
        series.sort(key=lambda x: (not x["image"], x["number"] if isinstance(x["number"], int) else 999))
        date = _v(s, "00080020") or ""
        out.append({
            "uid": uid,
            "date": f"{date[:4]}-{date[4:6]}-{date[6:8]}" if len(date) == 8 else date,
            "description": _v(s, "00081030"),
            "modalities": _vals(s, "00080061"),
            "instances": _v(s, "00201208"),
            "series": series,
        })
    out.sort(key=lambda x: x["date"] or "", reverse=True)
    return out


# ---------------------------------------------------------------- series metadata


@lru_cache(maxsize=128)
def series_meta(study: str, series: str) -> dict:
    saved = _disk_get("meta", study, series)
    if saved is not None:
        return json.loads(saved)
    out = _series_meta_live(study, series)
    _disk_put("meta", json.dumps(out).encode(), study, series)
    return out


def _series_meta_live(study: str, series: str) -> dict:
    r = _get(f"{DICOMWEB}/studies/{study}/series/{series}/metadata", headers=JSON)
    r.raise_for_status()
    inst = r.json()
    if not inst:
        raise ValueError("empty series")
    first = inst[0]
    modality = _v(first, "00080060")

    if _v(first, "00080016") == ENCAPSULATED_PDF:  # a PDF report filed under an imaging modality: show its pages
        slices, rows, cols = [], 0, 0
        for d in inst:
            uid = _v(d, "00080018")
            n, w, h = _pdf_info(study, series, uid)
            rows, cols = rows or h, cols or w
            slices += [{"instance": uid, "frame": pg, "slope": 1.0, "intercept": 0.0} for pg in range(1, n + 1)]
        return {
            "study": study, "series": series, "modality": modality,
            "description": _v(first, "0008103E") or _v(first, "00420010"), "study_description": _v(first, "00081030"),
            "kind": "color", "rows": rows, "cols": cols, "photometric": "RGB", "window": None,
            "pixel_spacing": None, "slice_thickness": None, "slices": slices, "document": True,
        }
    if not _v(first, "00280010") and modality != "SM":
        raise ValueError("this series holds a document, not an image")

    if modality == "SM":  # whole-slide: show the lowest-resolution level as one stitched image
        def tiles(d):
            W, H = _num(_v(d, "00480006"), 0) or 0, _num(_v(d, "00480007"), 0) or 0
            tw, th = _num(_v(d, "00280011"), 1) or 1, _num(_v(d, "00280010"), 1) or 1
            return int(-(-W // tw) * -(-H // th)), W
        levels = [d for d in inst if _v(d, "00480006")]
        ok = [d for d in levels if 0 < tiles(d)[0] <= 36]
        lvl = max(ok, key=lambda d: tiles(d)[1]) if ok else min(levels or inst, key=lambda d: tiles(d)[1] or 1e12)
        slices = [{"instance": _v(lvl, "00080018"), "frame": 1, "slope": 1.0, "intercept": 0.0}]
        first = lvl
        kind = "color"
    else:
        def order(d):
            pos = _vals(d, "00200032")
            return (_v(d, "00200013") if isinstance(_v(d, "00200013"), (int, float)) else 1e9, -(pos[2] if len(pos) == 3 else 0))
        slices = []
        for d in sorted(inst, key=order):
            nframes = int(_num(_v(d, "00280008"), 1) or 1)
            for f in range(1, nframes + 1):
                slices.append({"instance": _v(d, "00080018"), "frame": f,
                               "slope": _num(_v(d, "00281053"), 1.0), "intercept": _num(_v(d, "00281052"), 0.0)})
        kind = "gray" if (_v(first, "00280002") or 1) == 1 else "color"

    rows, cols = int(_v(first, "00280010") or 0), int(_v(first, "00280011") or 0)
    if modality == "SM":
        rows = int(_v(first, "00480007") or rows)
        cols = int(_v(first, "00480006") or cols)
    wc, ww = _num(_v(first, "00281050")), _num(_v(first, "00281051"))
    spacing = _vals(first, "00280030")
    return {
        "study": study, "series": series, "modality": modality,
        "description": _v(first, "0008103E"), "study_description": _v(first, "00081030"),
        "kind": kind, "rows": rows, "cols": cols,
        "photometric": _v(first, "00280004"),
        "window": {"center": wc, "width": ww} if wc is not None and ww else None,
        "pixel_spacing": [float(x) for x in spacing] if spacing else None,
        "slice_thickness": _num(_v(first, "00180050")),
        "slices": slices,
    }


# ---------------------------------------------------------------- pixels


def _multipart_body(r: httpx.Response) -> bytes:
    ctype = r.headers.get("content-type", "")
    m = re.search(r'boundary="?([^";]+)"?', ctype)
    if not m:
        return r.content
    boundary = ("--" + m.group(1)).encode()
    part = r.content.split(boundary)[1]
    return part.split(b"\r\n\r\n", 1)[1].rsplit(b"\r\n", 1)[0]


def _frame_bytes(study: str, series: str, instance: str, frame: int, prefer_original: bool = False) -> tuple[bytes, str]:
    """Grayscale: ask for uncompressed pixels (real values). Colour: take the original encoding (JPEG
    decodes locally far faster than the server transcodes it)."""
    url = f"{DICOMWEB}/studies/{study}/series/{series}/instances/{instance}/frames/{frame}"
    r = _get(url, headers=RAW_ANY if prefer_original else RAW_LE)
    if r.status_code >= 400 and r.status_code != 429:
        r = _get(url, headers=RAW_LE if prefer_original else RAW_ANY)
    r.raise_for_status()
    return _multipart_body(r), r.headers.get("content-type", "")


def _is_uncompressed(ctype: str) -> bool:
    m = re.search(r"transfer-syntax=([0-9.]+)", ctype)
    return not m or m.group(1) in ("1.2.840.10008.1.2.1", "1.2.840.10008.1.2", "1.2.840.10008.1.2.2")


@lru_cache(maxsize=96)
def _instance_meta(study: str, series: str, instance: str) -> dict:
    r = _get(f"{DICOMWEB}/studies/{study}/series/{series}/instances/{instance}/metadata", headers=JSON)
    r.raise_for_status()
    return r.json()[0]


# ---------------------------------------------------------------- PDF reports stored as DICOM


@lru_cache(maxsize=12)
def _pdf_bytes(study: str, series: str, instance: str) -> bytes:
    """The PDF inside an Encapsulated PDF object (the whole object is fetched; the PDF is its last element)."""
    saved = _disk_get("pdf", study, series, instance)
    if saved is not None:
        return saved
    r = _get(f"{DICOMWEB}/studies/{study}/series/{series}/instances/{instance}", headers=DICOM_FILE)
    r.raise_for_status()
    body = _multipart_body(r)
    i, j = body.find(b"%PDF-"), body.rfind(b"%%EOF")
    if i < 0 or j < i:
        raise ValueError("no PDF found in this object")
    _disk_put("pdf", body[i : j + 5], study, series, instance)
    return body[i : j + 5]


def _pdf_info(study: str, series: str, instance: str) -> tuple[int, int, int]:
    """-> (pages, width px, height px of page 1 at PDF_DPI)."""
    import pymupdf

    with PDF_LOCK:
        doc = pymupdf.open(stream=_pdf_bytes(study, series, instance), filetype="pdf")
        rect = doc[0].rect
        return doc.page_count, int(rect.width * PDF_DPI / 72), int(rect.height * PDF_DPI / 72)


def _pdf_page(study: str, series: str, instance: str, page: int) -> np.ndarray:
    import pymupdf

    with PDF_LOCK:
        doc = pymupdf.open(stream=_pdf_bytes(study, series, instance), filetype="pdf")
        pix = doc[max(0, min(doc.page_count - 1, page - 1))].get_pixmap(dpi=PDF_DPI, alpha=False)
        return np.frombuffer(pix.samples, dtype=np.uint8).reshape(pix.height, pix.width, pix.n)[..., :3].copy()


def _downscale(a: np.ndarray, max_side: int) -> np.ndarray:
    step = int(np.ceil(max(a.shape[0], a.shape[1]) / max_side))
    if step <= 1:
        return a
    h, w = (a.shape[0] // step) * step, (a.shape[1] // step) * step
    a = a[:h, :w]
    if a.ndim == 2:
        return a.reshape(h // step, step, w // step, step).mean(axis=(1, 3))
    return a.reshape(h // step, step, w // step, step, a.shape[2]).mean(axis=(1, 3))


def _decode(raw: bytes, ctype: str, m: dict) -> np.ndarray:
    rows, cols = int(_v(m, "00280010")), int(_v(m, "00280011"))
    spp = int(_v(m, "00280002") or 1)
    bits = int(_v(m, "00280100") or 16)
    signed = int(_v(m, "00280103") or 0)
    if not _is_uncompressed(ctype):
        from PIL import Image  # compressed frame (JPEG / JPEG 2000) the server would not transcode

        img = Image.open(io.BytesIO(raw))
        if img.mode not in ("L", "RGB", "I;16", "I"):
            img = img.convert("RGB")
        return np.asarray(img)
    if spp == 1:
        dt = {8: np.int8 if signed else np.uint8, 16: np.int16 if signed else np.uint16, 32: np.int32 if signed else np.uint32}[bits]
        return np.frombuffer(raw, dtype=dt)[: rows * cols].reshape(rows, cols)
    a = np.frombuffer(raw, dtype=np.uint8)[: rows * cols * spp]
    if int(_v(m, "00280006") or 0) == 1:  # planar
        a = a.reshape(spp, rows, cols).transpose(1, 2, 0)
    else:
        a = a.reshape(rows, cols, spp)
    if str(_v(m, "00280004") or "").startswith("YBR"):
        y, cb, cr = a[..., 0].astype(np.float32), a[..., 1].astype(np.float32) - 128, a[..., 2].astype(np.float32) - 128
        a = np.stack([y + 1.402 * cr, y - 0.344136 * cb - 0.714136 * cr, y + 1.772 * cb], -1).clip(0, 255).astype(np.uint8)
    return a


@lru_cache(maxsize=200)
def gray_frame(study: str, series: str, instance: str, frame: int, slope: float, intercept: float) -> tuple[bytes, dict]:
    """-> (raw little-endian pixels, header info). Values are real units (e.g. HU) = stored*scale + offset."""
    saved = _disk_get("gray", study, series, instance, frame, slope, intercept)
    if saved is not None:
        head, _, body = saved.partition(b"\n")
        return zlib.decompress(body), json.loads(head)
    data, info = _gray_frame_live(study, series, instance, frame, slope, intercept)
    _disk_put("gray", json.dumps(info).encode() + b"\n" + zlib.compress(data, 6), study, series, instance, frame, slope, intercept)
    return data, info


def _gray_frame_live(study: str, series: str, instance: str, frame: int, slope: float, intercept: float) -> tuple[bytes, dict]:
    raw, ctype = _frame_bytes(study, series, instance, frame)
    a = _decode(raw, ctype, _instance_meta(study, series, instance))
    if a.ndim == 3:  # a grayscale series stored as RGB
        a = a[..., 0]
    a = a.astype(np.float32) * slope + intercept
    a = _downscale(a, MAX_GRAY)
    lo, hi = float(a.min()), float(a.max())
    if lo >= -32768 and hi <= 32767 and float(slope).is_integer():
        return a.round().astype("<i2").tobytes(), {"dtype": "int16", "rows": a.shape[0], "cols": a.shape[1], "scale": 1, "offset": 0, "min": lo, "max": hi}
    scale = (hi - lo) / 65535 if hi > lo else 1.0
    q = ((a - lo) / scale).round().clip(0, 65535).astype("<u2")
    return q.tobytes(), {"dtype": "uint16", "rows": a.shape[0], "cols": a.shape[1], "scale": scale, "offset": lo, "min": lo, "max": hi}


@lru_cache(maxsize=120)
def color_frame(study: str, series: str, instance: str, frame: int) -> bytes:
    saved = _disk_get("color", study, series, instance, frame)
    if saved is not None:
        return saved
    out = _color_frame_live(study, series, instance, frame)
    _disk_put("color", out, study, series, instance, frame)
    return out


def _color_frame_live(study: str, series: str, instance: str, frame: int) -> bytes:
    from PIL import Image

    m = _instance_meta(study, series, instance)
    if _v(m, "00080016") == ENCAPSULATED_PDF:
        a = _pdf_page(study, series, instance, frame)
    elif _v(m, "00080060") == "SM" and _v(m, "00480006"):
        # stitch the tiles of this (lowest) pyramid level
        tw, th = int(_v(m, "00280011")), int(_v(m, "00280010"))
        W, H = int(_v(m, "00480006")), int(_v(m, "00480007"))
        nx, ny = -(-W // tw), -(-H // th)
        if nx * ny > 64:
            raise ValueError("slide level too large to stitch")
        canvas = np.zeros((ny * th, nx * tw, 3), dtype=np.uint8)
        for i in range(nx * ny):
            raw, ctype = _frame_bytes(study, series, instance, i + 1, prefer_original=True)
            tile = _decode(raw, ctype, m)
            if tile.ndim == 2:
                tile = np.stack([tile] * 3, -1)
            y, x = divmod(i, nx)
            canvas[y * th:(y + 1) * th, x * tw:(x + 1) * tw] = tile[:th, :tw, :3]
        a = canvas[:H, :W]
    else:
        raw, ctype = _frame_bytes(study, series, instance, frame, prefer_original=True)
        a = _decode(raw, ctype, m)
        if a.ndim == 2:
            a = np.stack([a] * 3, -1)
        if a.dtype != np.uint8:
            a = (255 * (a - a.min()) / max(1, a.max() - a.min())).astype(np.uint8)
    img = Image.fromarray(a[..., :3].astype(np.uint8))
    img.thumbnail((MAX_COLOR, MAX_COLOR))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=88)
    return buf.getvalue()


@lru_cache(maxsize=256)
def series_thumb(study: str, series: str) -> bytes:
    """Middle image of a series as a small JPEG (server-rendered with the DICOM's own window)."""
    saved = _disk_get("thumb", study, series)
    if saved is not None:
        return saved
    out = _series_thumb_live(study, series)
    _disk_put("thumb", out, study, series)
    return out


def _series_thumb_live(study: str, series: str) -> bytes:
    from PIL import Image

    m = series_meta(study, series)
    sl = m["slices"][0 if m.get("document") else len(m["slices"]) // 2]  # a report: its first page
    if m["kind"] == "color":
        data = color_frame(study, series, sl["instance"], sl["frame"])
    else:
        r = _get(f"{DICOMWEB}/studies/{study}/series/{series}/instances/{sl['instance']}/frames/{sl['frame']}/rendered",
                 headers={"Accept": "image/jpeg"})
        r.raise_for_status()
        data = r.content
    img = Image.open(io.BytesIO(data)).convert("RGB")
    img.thumbnail((256, 256))
    buf = io.BytesIO()
    img.save(buf, "JPEG", quality=80)
    return buf.getvalue()
