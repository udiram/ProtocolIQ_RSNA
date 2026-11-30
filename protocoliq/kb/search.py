"""BM25 retrieval over ACR variants and UW protocols (small corpus, no vector DB)."""

from __future__ import annotations

import re
from functools import lru_cache

from rank_bm25 import BM25Okapi

from protocoliq.kb.acr import AcrVariant, load_variants
from protocoliq.kb.uw_manual import UwProtocol, load_protocols

_STOP = {"the", "and", "or", "of", "with", "without", "for", "to", "in", "a", "an", "on", "is", "by", "ct", "adult"}
_SYN = {  # expand common order shorthand
    "abd": "abdomen", "abdominal": "abdomen", "w": "with", "wo": "without", "iv": "intravenous",
    "pe": "pulmonary embolism", "cta": "angiography", "mets": "metastatic", "ca": "cancer",
    "neoplasm": "neoplasm cancer", "cancer": "cancer adenocarcinoma carcinoma", "tumor": "tumor cancer",
    "stone": "stone urolithiasis", "stones": "stone urolithiasis", "pancreatic": "pancreas pancreatic",
    "pancreas": "pancreas pancreatic", "renal": "renal kidney", "kidney": "kidney renal",
    # clinical phrasing -> ACR topic vocabulary
    "weakness": "weakness stroke", "speech": "speech stroke", "aphasia": "aphasia stroke",
    "tongue": "tongue head neck", "larynx": "larynx head neck", "oropharynx": "oropharynx head neck",
    "rectum": "rectum lower gastrointestinal", "rectal": "rectal lower gastrointestinal",
    "hematochezia": "hematochezia lower gastrointestinal bleeding", "bleed": "bleeding", "bleeding": "bleeding",
    "cholecystitis": "cholecystitis right upper quadrant", "gallbladder": "gallbladder right upper quadrant",
    "dissection": "dissection aortic", "fall": "fall trauma head",
}


def tokenize(text: str) -> list[str]:
    out: list[str] = []
    for t in re.findall(r"[a-z0-9]+", text.lower()):
        if t in _STOP:
            continue
        out.extend(_SYN.get(t, t).split())
    return out


def _is_pediatric(text: str) -> bool:
    return bool(re.search(r"\b(peds|pediatric|child|infant)\b", text, re.I))


@lru_cache(maxsize=1)
def _acr_index() -> tuple[list[AcrVariant], BM25Okapi]:
    vs = load_variants()
    return vs, BM25Okapi([tokenize(v.search_text()) for v in vs])


@lru_cache(maxsize=1)
def _uw_index() -> tuple[list[UwProtocol], BM25Okapi]:
    ps = [p for p in load_protocols() if p.clinical_instructions]
    return ps, BM25Okapi([tokenize(p.search_text()) for p in ps])


def search_acr(query: str, k: int = 8, pediatric: bool = False) -> list[AcrVariant]:
    vs, bm = _acr_index()
    scores = bm.get_scores(tokenize(query))
    ranked = sorted(range(len(vs)), key=lambda i: -scores[i])
    out = [vs[i] for i in ranked if scores[i] > 0 and _is_pediatric(vs[i].text) == pediatric]
    return out[:k]


# Body region of a CT order -> (protocol-name keywords for that region, routine protocol ids always offered)
REGIONS: list[tuple[str, re.Pattern, tuple[str, ...], tuple[str, ...]]] = [
    ("chest_abd_pelvis", re.compile(r"chest.{0,20}abd|c/a/p|\bcap\b", re.I),
     ("Chest/Abd/Pelvis", "C/A/P", "Trauma - Chest/Abd"),
     ("chest-abd-pelvis-with-iv-contrast-all-sizes", "chest-abd-pelvis-without-iv-contrast-all-sizes")),
    ("head", re.compile(r"\b(head|brain|cranial)\b", re.I),
     ("Brain", "Head", "Stroke", "CT Venography", "Stereotactic"),
     ("brain-routine-helical-mode", "cta-head-only-stenosis-aneurysm-unknown-bleed")),
    ("neck", re.compile(r"\b(neck|cervical|thyroid|parathyroid)\b", re.I),
     ("Neck", "Cervical Spine"), ("adult-neck-routine-with-limited-gsi-series",)),
    ("chest", re.compile(r"\b(chest|thorax|thoracic|lung|pulmonary)\b", re.I),
     ("Chest", "CTPA", "Thoracic", "Aort", "TAVR", "Lung"),
     ("chest-routine-and-high-resolution-all-sizes", "chest-ctpa-for-pe-all-sizes")),
    ("abd_pelvis", re.compile(r"\b(abd|abdomen|abdominal|pelvis|pelvic|kidney|renal|liver|pancrea|urogra|colonograph|enterograph)", re.I),
     ("Abd", "Pelvis", "Kidney", "Liver", "Pancrea", "Urogra", "Renal", "Mesenteric", "Colon", "Bowel", "Adrenal", "Urothelial", "Flank", "Trauma - Abd"),
     ("abd-pelvis-over-250-lbs", "abd-pelvis-dual-energy-under-250-lbs")),
]


def order_region(order_text: str):
    for name, pat, kws, routine in REGIONS:
        if pat.search(order_text or ""):
            return name, kws, routine
    return None, (), ()


def search_uw(query: str, k: int = 3, pediatric: bool = False, order_text: str = "") -> list[UwProtocol]:
    """BM25 over protocol indications, kept to the order's body region, plus that region's routine protocols."""
    ps, bm = _uw_index()
    _, kws, routine = order_region(order_text)
    in_region = (lambda p: any(kw.lower() in p.name.lower() for kw in kws)) if kws else (lambda p: True)
    scores = bm.get_scores(tokenize(query))
    ranked = sorted(range(len(ps)), key=lambda i: -scores[i])
    hits = [ps[i] for i in ranked if scores[i] > 0 and _is_pediatric(ps[i].name) == pediatric and in_region(ps[i])][:k]
    by_id = {p.id: p for p in load_protocols()}
    for rid in routine:
        if rid in by_id and all(h.id != rid for h in hits):
            hits.append(by_id[rid])
    return hits
