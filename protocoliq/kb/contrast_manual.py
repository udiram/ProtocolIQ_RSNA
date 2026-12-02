"""ACR Manual on Contrast Media (2026): the passages our contrast rules cite.

Each rule's citation key maps to a verbatim span of the manual, located by its
opening and closing words on a given page. The span is the quote; a little
surrounding text forms the passage shown in the UI. If the manual's wording
changes, `load_rule_passages()` reports the missing keys instead of silently
citing nothing.

The PDF stays in corpus/ (gitignored).
"""

from __future__ import annotations

import re
from functools import lru_cache

import pymupdf

from protocoliq.config import CORPUS_DIR
from protocoliq.kb.pdf import LOCK
from protocoliq.models import Passage

PDF = CORPUS_DIR / "ACR-Manual-on-Contrast-Media.pdf"
URL = "https://edge.sitecorecloud.io/americancoldf5f-acrorgf92a-productioncb02-3650/media/ACR/Files/Clinical/Contrast-Manual/ACR-Manual-on-Contrast-Media.pdf"
DOC = "ACR Manual on Contrast Media (2026)"

# key -> (pdf page, section title, start words, end words)
ANCHORS: dict[str, tuple[int, str, str, str]] = {
    "prophylaxis_recommended": (
        37, "CI-AKI: Prevention",
        "Prophylactic measures are currently only recommended for",
        "Patients with pre-existing AKI",
    ),
    "prophylaxis_30_45": (
        37, "CI-AKI: Prevention",
        "Prophylaxis can be considered in patients with eGFR",
        "recent (now resolved) AKI.",
    ),
    "prophylaxis_not_recommended": (
        37, "CI-AKI: Prevention",
        "Prophylaxis is not recommended for:",
        "Patients on chronic dialysis without residual renal function",
    ),
    "metformin_hold": (
        53, "Metformin: Management",
        "In patients taking metformin who are known to have acute kidney injury",
        "found to be normal.",
    ),
    "metformin_continue": (
        52, "Metformin: Management",
        "Patients taking metformin are not at higher risk",
        "post-contrast acute kidney injury.",
    ),
    "premedication": (
        12, "Indications for Premedication",
        "12- or 13-hour oral premedication may be considered in the following settings",
        "to the same class of contrast medium",
    ),
    "severe_reaction": (
        12, "Indications for Premedication",
        "Regardless of patient status, history of a prior severe contrast reaction",
        "premedication should be considered, if feasible.",
    ),
    "shellfish": (
        9, "Risk Factors for Adverse Reactions",
        "Patients with shellfish or povidone-iodine",
        "neither is a significant risk factor)",
    ),
    "emergent_defer_egfr": (
        46, "CI-AKI: Renal Function Screening",
        "In the emergency department setting it may be reasonable to defer eGFR screening",
        "risk factors for acute AKI or CKD",
    ),
    "life_threatening": (
        48, "CI-AKI: Patients at Increased Risk",
        "administration of ICM for a life-threatening diagnosis should not be withheld",
        "based on renal function alone",
    ),
    "not_premedicate_other_allergies": (
        12, "Indications for Premedication",
        "Routine premedication or avoidance of contrast medium for other indications",
        "is not recommended.",
    ),
}

CONTEXT_CHARS = 260


def _norm(s: str) -> str:
    return re.sub(r"\s+", " ", s).strip()


@lru_cache(maxsize=1)
def _pages() -> list[str]:
    with LOCK:
        doc = pymupdf.open(PDF)
        return [_norm(p.get_text()) for p in doc]


def passage_id(key: str) -> str:
    return f"acrcm:{key}"


@lru_cache(maxsize=1)
def load_rule_passages() -> tuple[dict[str, Passage], dict[str, str], list[str]]:
    """-> (passages by id, verbatim quote by citation key, keys that could not be located)."""
    if not PDF.exists():
        return {}, {}, list(ANCHORS)
    pages = _pages()
    passages: dict[str, Passage] = {}
    quotes: dict[str, str] = {}
    missing: list[str] = []
    for key, (page, section, start, end) in ANCHORS.items():
        text = pages[page - 1] if page - 1 < len(pages) else ""
        i = text.find(start)
        j = text.find(end, i + len(start)) if i >= 0 else -1
        if i < 0 or j < 0:
            missing.append(key)
            continue
        quote = text[i : j + len(end)]
        lo, hi = max(0, i - CONTEXT_CHARS), min(len(text), j + len(end) + CONTEXT_CHARS)
        body = ("…" if lo else "") + text[lo:hi] + ("…" if hi < len(text) else "")
        pid = passage_id(key)
        passages[pid] = Passage(id=pid, doc=DOC, section=section, page=page, url=URL, text=body)
        quotes[f"acr_contrast:{key}"] = quote
    return passages, quotes, missing


if __name__ == "__main__":
    ps, qs, missing = load_rule_passages()
    print(f"{len(ps)} rule passages located; missing: {missing or 'none'}")
    for k, q in qs.items():
        print(f"- {k}: {q[:140]}")
