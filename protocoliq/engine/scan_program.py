"""Turn a UW/GE protocol (several manual pages) into a structured scanner program.

The result mirrors how a CT console organises a protocol: patient position, scout, series and
groups (timing, kV/mA, scan type, coverage speed), contrast, recons and reformats. Every value
carries the manual page it came from, and is checked against that page's text: values whose
text is not on the cited page are flagged (`verified: false`), never silently trusted.

Protocol content is static, so results are cached per protocol in data/scan_programs/.
"""

from __future__ import annotations

import json
import re
import threading

import anthropic

from protocoliq.config import ANTHROPIC_MODEL, DATA_DIR
from protocoliq.kb.uw_manual import UwProtocol, load_protocols, page_text

CACHE = DATA_DIR / "scan_programs"
VERSION = "2"
_locks: dict[str, threading.Lock] = {}

SYSTEM_HEAD = """You convert one CT protocol from the UW/GE protocol manual into the structure a technologist sets up on the scanner console.

Copy values exactly as written on the pages (keep units and notation such as "350/50", "0.992:1", "40% / 20% / Low", "Standard"). Never invent or infer a value: use an empty string when the pages do not state it. For every value give the page number it came from.

The manual's tables are flattened into text: a header row (e.g. DFOV, Recon Type, WW/WL, Recon Option, ASiR/ASiR256/DLIR, Slice Thickness, Interval) is followed by the values in the same order, one row per patient size or option. Read them in that order. Where several size rows exist, use the first (smallest/standard) row and say so in notes.

Pages can begin with the tail of the previous protocol; ignore anything before this protocol's own title.

Answer as a flat list of fields. Use these sections and keys (omit fields the pages don't state):
"""

SECTIONS = {
    "patient": ["position", "orientation", "landmark", "arms"],
    "prep": ["oral_contrast", "pre_scan_instructions"],
    "contrast": ["agent", "concentration", "volume", "rate", "injector_program", "saline_flush"],
    "scout": ["views", "range", "kv", "ma"],
    "group": ["scan_type", "start_location", "end_location", "timing", "kv", "ma_control", "noise_index",
              "detector_coverage", "pitch", "rotation_time", "sfov", "breath_hold"],
    "recon": ["applies_to", "dfov", "recon_type", "ww_wl", "asir_v", "slice_thickness", "interval", "matrix_or_option"],
    "reformat": ["source", "method", "rendering", "ww_wl", "slice_thickness", "interval", "orientation"],
}

SCHEMA = {
    "type": "object",
    "properties": {
        "fields": {"type": "array", "items": {
            "type": "object",
            "properties": {
                "section": {"type": "string", "enum": list(SECTIONS)},
                "item": {"type": "string"},
                "key": {"type": "string"},
                "value": {"type": "string"},
                "page": {"type": "integer"},
            },
            "required": ["section", "item", "key", "value", "page"],
            "additionalProperties": False,
        }},
        "notes": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["fields", "notes"],
    "additionalProperties": False,
}

FIELD_GUIDE = "\n".join(f"- section {k!r}: keys {', '.join(v)}" for k, v in SECTIONS.items())


def _structure(fields: list[dict]) -> dict:
    """Flat rows -> {patient:{..}, ..., series:[{name, groups:[{name, ..}]}], recons:[..], reformats:[..]}."""
    out: dict = {k: {} for k in ("patient", "prep", "contrast", "scout")}
    groups: dict[str, dict] = {}
    recons: dict[str, dict] = {}
    reformats: dict[str, dict] = {}
    for f in fields:
        sec, item, key = f["section"], (f["item"] or "").strip(), f["key"].strip()
        leaf = {"value": f["value"], "page": f["page"]}
        if sec in out:
            out[sec][key] = leaf
        elif sec == "group":
            groups.setdefault(item or "Series 2", {"name": item or "Series 2"})[key] = leaf
        elif sec == "recon":
            recons.setdefault(item or "Recon", {"name": item or "Recon"})[key] = leaf
        elif sec == "reformat":
            reformats.setdefault(item or "Reformat", {"name": item or "Reformat"})[key] = leaf
    series: dict[str, list] = {}
    for name, g in groups.items():
        sname = name.split(",")[0].split("/")[0].strip() if name.lower().startswith("series") else "Series 2"
        series.setdefault(sname, []).append(g)
    out["series"] = [{"name": k, "groups": v} for k, v in series.items()]
    out["recons"] = list(recons.values())
    out["reformats"] = list(reformats.values())
    return out


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", s.replace("–", "-").replace("—", "-")).strip().lower()


def _verify(node, pages: dict[int, str]):
    """Mark every {value, page} leaf with verified=True when its text (or every number in it) is on that page."""
    if isinstance(node, dict):
        if set(node) == {"value", "page"}:
            val, pg = (node.get("value") or "").strip(), node.get("page")
            text = _norm(pages.get(pg, ""))
            ok = False
            if val and text:
                nv = _norm(val)
                nums = re.findall(r"\d+(?:\.\d+)?", nv)
                ok = nv in text or (bool(nums) and all(n in text for n in nums)) or (
                    len(nv) > 12 and all(w in text for w in re.findall(r"[a-z]{4,}", nv)[:6]))
            return {"value": val, "page": pg, "verified": ok}
        return {k: _verify(v, pages) for k, v in node.items()}
    if isinstance(node, list):
        return [_verify(x, pages) for x in node]
    return node


def protocol_by_id(pid: str) -> UwProtocol | None:
    return next((p for p in load_protocols() if p.id == pid), None)


def is_cached(pid: str) -> bool:
    return (CACHE / f"{pid}.v{VERSION}.json").exists()


def cached(pid: str) -> dict | None:
    f = CACHE / f"{pid}.v{VERSION}.json"
    try:
        return json.loads(f.read_text()) if f.exists() else None
    except ValueError:  # half-written file: extract again
        return None


def extract(pid: str, client: anthropic.Anthropic | None = None) -> dict:
    hit = cached(pid)
    if hit:
        return hit
    lock = _locks.setdefault(pid, threading.Lock())
    with lock:  # one extraction per protocol even if several requests ask at once
        hit = cached(pid)
        if hit:
            return hit
        proto = protocol_by_id(pid)
        if not proto:
            raise KeyError(pid)
        pages = {pg: page_text(pg) for pg in range(proto.first_page, proto.last_page + 1)}
        body = "\n\n".join(f'<page number="{pg}">\n{t}\n</page>' for pg, t in pages.items())
        client = client or anthropic.Anthropic()
        resp = client.messages.create(
            model=ANTHROPIC_MODEL,
            max_tokens=12000,
            output_config={"effort": "low", "format": {"type": "json_schema", "schema": SCHEMA}},
            system=SYSTEM_HEAD + FIELD_GUIDE + """
For 'group', item names the series and group, e.g. "Series 2, Group 1 - Late arterial". For 'recon', item names the recon, e.g. "Recon 1 (ST LATE ARTERIAL QC)". For 'reformat', item is the reformat name, e.g. "SA BODY".""",
            messages=[{"role": "user", "content": f"Protocol: {proto.name} (GE #{proto.ge_numbers})\n\n{body}"}],
        )
        if resp.stop_reason != "end_turn":
            raise RuntimeError(f"Scanner program extraction stopped: {resp.stop_reason}")
        raw = json.loads(next(b.text for b in resp.content if b.type == "text"))
        data = {**_structure(raw["fields"]), "notes": raw["notes"]}
        out = {
            "protocol": {"id": proto.id, "name": proto.name, "ge_numbers": proto.ge_numbers,
                         "first_page": proto.first_page, "last_page": proto.last_page},
            "pages": list(pages),
            **_verify(data, pages),
        }
        CACHE.mkdir(parents=True, exist_ok=True)
        f = CACHE / f"{pid}.v{VERSION}.json"
        tmp = f.with_suffix(".tmp")
        tmp.write_text(json.dumps(out))
        tmp.replace(f)
        return out


def prefetch(pid: str) -> None:
    """Start extraction in the background (called as soon as the recommender picks a protocol)."""
    if is_cached(pid):
        return
    threading.Thread(target=lambda: _safe(pid), daemon=True).start()


def _safe(pid: str) -> None:
    try:
        extract(pid)
    except Exception as e:  # noqa: BLE001
        print(f"scan program extraction failed for {pid}: {e}")
