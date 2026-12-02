"""BM25 retrieval over ACR variants and UW protocols (small corpus, no vector DB)."""

from __future__ import annotations

import re
from functools import lru_cache

from rank_bm25 import BM25Okapi

from protocoliq.kb.acr import AcrVariant, load_variants
from protocoliq.kb.uw_manual import UwProtocol, load_protocols

_STOP = {"the", "and", "or", "of", "with", "without", "for", "to", "in", "a", "an", "on", "is", "by", "ct", "adult"}
_SYN = {  # expand common order shorthand
    "abd": "abdomen", "abdominal": "abdomen",
    "microscopic": "microscopic microhematuria", "microhematuria": "microhematuria microscopic hematuria",
    "rlq": "right lower quadrant", "llq": "left lower quadrant", "ruq": "right upper quadrant", "luq": "left upper quadrant",
    "kub": "kidneys bladder", "cap": "chest abdomen pelvis",
    "sbo": "small bowel obstruction", "sah": "subarachnoid hemorrhage", "tia": "transient ischemic attack stroke", "w": "with", "wo": "without", "iv": "intravenous",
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
    "tonsil": "tonsil oropharynx head neck", "pharynx": "pharynx head neck", "nasopharynx": "nasopharynx head neck",
    "parotid": "parotid salivary head neck", "ams": "altered mental status", "hcc": "hepatocellular carcinoma liver",
}


def tokenize(text: str) -> list[str]:
    out: list[str] = []
    for t in re.findall(r"[a-z0-9]+", text.lower()):
        if t in _STOP:
            continue
        out.extend(_SYN.get(t, t).split())
    return out


_EXAM_NOISE = frozenset("contrast intravenous angiography protocol exam scan dose low cad quantitative perfusion "
                        "routine stat code series study phase multiphase".split())


# Words that appear in exam and protocol names without saying which exam it is.
_NOT_IDENTITY = frozenset("""area beam bilateral complete cone dynamic function high interest lower upper out post prior
    resolution retrieval rule triple doppler duplex morphology joints active acute all angled axial biphasic triphasic cine
    deluxe diagnostic disease distal dual energy expiration inspiration follow generic gsi helical hiq image lbs limited
    metal mode non only open over under peds pre quality reformations removal res rotational sizes small soft total unknown
    use wall tissue cancer carcinoma adenocarcinoma neoplasm tumor trauma bleeder bleeding pain left right adult child
    with without and for""".split())


@lru_cache(maxsize=1)
def _exam_vocabulary() -> frozenset[str]:
    """Anatomy and protocol words, taken from the sources: every CT exam ACR rates and every UW protocol name."""
    from protocoliq.engine.contrast_rules import is_ct, normalize_exam

    vs, _ = _acr_index()
    words = {w for v in vs for r in v.procedures if is_ct(r.procedure) for w in tokenize(normalize_exam(r.procedure))}
    words |= {w for p in load_protocols() for w in tokenize(p.name)}
    return frozenset(w for w in words - _EXAM_NOISE - _NOT_IDENTITY if len(w) >= 3 and not w.isdigit())


def exam_words(text: str | None) -> set[str]:
    """What an exam name says about WHICH exam it is: 'flank', 'urography', 'coronary', 'chest' ... Only words the
    ACR exam list or the UW protocol names use for anatomy or a protocol count, so "CT unspecified exam" says
    as little as "CT": an arbitrary word is not an exam."""
    from protocoliq.engine.contrast_rules import normalize_exam

    words = set(tokenize(normalize_exam(text)))
    if words & {"urography", "urogram"}:
        words.add("ctu")
    return words & (_exam_vocabulary() | {"ctu"})


def _is_pediatric(text: str) -> bool:
    return bool(re.search(r"\b(peds|pediatric|child|infant)\b", text, re.I))


def _applies(text: str, pediatric: bool) -> bool:
    """Whether a scenario is written for this age group. "Adult or child ..." is for both; only a scenario that
    names children and not adults is kept from an adult (it used to hide every "Adult or child" scenario too)."""
    return _is_pediatric(text) if pediatric else not _is_pediatric(text) or bool(re.search(r"\badults?\b", text, re.I))


@lru_cache(maxsize=1)
def _acr_index() -> tuple[list[AcrVariant], BM25Okapi]:
    from protocoliq.engine.contrast_rules import is_ct  # imported here: contrast_rules does not need search

    # ProtocolIQ answers "which CT?": a scenario ACR rates no CT for cannot be the answer, so it is not a candidate
    vs = [v for v in load_variants() if any(is_ct(r.procedure) for r in v.procedures)]
    return vs, BM25Okapi([tokenize(v.search_text()) for v in vs])


@lru_cache(maxsize=1)
def _uw_index() -> tuple[list[UwProtocol], BM25Okapi]:
    ps = [p for p in load_protocols() if p.clinical_instructions]
    return ps, BM25Okapi([tokenize(p.search_text()) for p in ps])


def search_acr(query: str, k: int = 8, pediatric: bool = False) -> list[AcrVariant]:
    return [v for v, _ in search_acr_scored(query, k, pediatric)]


def search_acr_scored(query: str, k: int = 8, pediatric: bool = False) -> list[tuple[AcrVariant, float]]:
    vs, bm = _acr_index()
    scores = bm.get_scores(tokenize(query))
    ranked = sorted(range(len(vs)), key=lambda i: -scores[i])
    out = [(vs[i], float(scores[i])) for i in ranked if scores[i] > 0 and _applies(vs[i].text, pediatric)]
    return out[:k]


def with_siblings(found: list[AcrVariant], pediatric: bool = False, topics: int = 3, cap: int = 14) -> list[AcrVariant]:
    """`found`, followed by the other scenarios of its best-matching topics.

    Search ranks scenarios one by one, and a topic's variants differ in a clause ("initial imaging" versus
    "obtunded, no injury on CT"): the wording of an order often lands on the wrong sibling. Offering the rest
    of the topic lets the model read its scenarios and pick the one that fits. The top topics take turns, so
    a long topic cannot use up the room; nothing found is dropped."""
    vs, _ = _acr_index()
    have = {v.id for v in found}
    queues = [[v for v in vs if v.topic_id == tid and v.id not in have and _applies(v.text, pediatric)]
              for tid in list(dict.fromkeys(v.topic_id for v in found))[:topics]]
    out = list(found)
    while len(out) - len(found) < cap and any(queues):
        for q in queues:
            if q and len(out) - len(found) < cap:
                out.append(q.pop(0))
    return out


# Body region of a CT order -> (protocol-name keywords for that region, routine protocol ids always offered)
REGIONS: list[tuple[str, re.Pattern, tuple[str, ...], tuple[str, ...]]] = [
    ("chest_abd_pelvis", re.compile(r"chest.{0,20}abd|c/a/p|\bcap\b", re.I),
     ("Chest/Abd/Pelvis", "C/A/P", "Trauma - Chest/Abd", "CTPA", "TAVR", "Aort", "Endoleak", "Arteriogram", "Peripheral Vasculature"),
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


_UNDER = "-dual-energy-under-250-lbs"
_OVER_EXCEPTIONS = {  # siblings whose names differ beyond the size qualifier
    "abd-pancreas-cancer": "abd-pancreas-cancer-neoplasm-screening-over-250-lbs",
    "abd-liver-hcc": "abd-liver-hepatocellular-carcinoma-hcc-over-250-lbs",
}


@lru_cache(maxsize=1)
def size_pairs() -> dict[str, tuple[str, str]]:
    """protocol id -> (Dual Energy Under 250 lbs id, Over 250 lbs / All Sizes id), for both members of each pair."""
    ids = {p.id for p in load_protocols()}
    pairs: dict[str, tuple[str, str]] = {}
    for under in (i for i in ids if i.endswith(_UNDER)):
        stem = under[: -len(_UNDER)]
        over = _OVER_EXCEPTIONS.get(stem) or next((x for x in (f"{stem}-over-250-lbs", f"{stem}-all-sizes") if x in ids), None)
        if over:
            pairs[under] = pairs[over] = (under, over)
    return pairs


def for_weight(protocols: list[UwProtocol], weight_lb: float | None) -> list[UwProtocol]:
    """UW: the Dual Energy version is the default under 250 lbs; heavier patients get the Over 250 lbs version.
    Swap each candidate for the sibling that fits the patient's weight (unchanged when weight is unknown)."""
    if not weight_lb:
        return protocols
    by_id = {p.id: p for p in load_protocols()}
    out: list[UwProtocol] = []
    for p in protocols:
        pair = size_pairs().get(p.id)
        q = by_id[pair[0] if weight_lb < 250 else pair[1]] if pair else p
        if all(x.id != q.id for x in out):
            out.append(q)
    return out


# Order wording -> the words UW protocol indications use.
_UW_HINTS: list[tuple[re.Pattern, str]] = [
    (re.compile(r"\b(monitor|surveillance|restag|progression|follow[- ]?up)", re.I), "cancer follow-up"),
    (re.compile(r"renal cell|kidney cancer|\brcc\b", re.I), "rcc hypervascular metastatic disease liver"),
    (re.compile(r"\btav[ri]\b|tavr|aortic valve repl|av replace", re.I), "tavi tavr pre scan"),
    (re.compile(r"coronar", re.I), "coronary arteries evaluation"),
    (re.compile(r"\bhcc\b|hepatocellular", re.I), "hcc hepatocellular"),
    (re.compile(r"\b(gi|gastrointestinal) bleed|active bleed|hematochezia|melena", re.I), "active bleeder"),
    (re.compile(r"lung cancer screening|low[- ]dose", re.I), "low dose screening"),
    (re.compile(r"interstitial|\bild\b|fibrosis", re.I), "high-resolution interstitial"),
]


# Indications the UW manual names explicitly -> the protocols written for them (size siblings resolved later).
_UW_PINS: list[tuple[re.Pattern, tuple[str, ...]]] = [
    (re.compile(r"renal cell|kidney cancer|\brcc\b|neuroendocrine", re.I), ("abd-liver-biphasic-dual-energy-under-250-lbs",)),
    (re.compile(r"(cancer|carcinoma|malignan|metasta).{0,80}(monitor|surveillance|restag|progression|follow)|"
                r"(monitor|surveillance|restag|progression|follow).{0,80}(cancer|carcinoma|malignan|metasta)", re.I),
     ("high-image-quality-cancer-follow-up-abd-pelvis-all-sizes",)),
    (re.compile(r"\btav[ri]\b|tavr|aortic valve repl|av replace", re.I), ("tavr",)),
    (re.compile(r"coronar", re.I), ("coronary", "calcium-score")),
    (re.compile(r"\bhcc\b|hepatocellular", re.I), ("abd-liver-hcc-dual-energy-under-250-lbs",)),
    (re.compile(r"\b(gi|gastrointestinal) bleed|active bleed|hematochezia|melena", re.I), ("cta-abd-pelvis-active-bleeder-dual-energy-under-250-lbs",)),
    (re.compile(r"pancrea", re.I), ("abd-pancreas-cancer-dual-energy-under-250-lbs",)),
    (re.compile(r"urothelial|bladder cancer|transitional cell|hematuria", re.I), ("urothelial-tumor-follow-up-dual-energy-under-250-lbs",)),
]


def uw_query(query: str) -> str:
    return " ".join([query] + [hint for pat, hint in _UW_HINTS if pat.search(query)])


def search_uw(query: str, k: int = 3, pediatric: bool = False, order_text: str = "") -> list[UwProtocol]:
    """BM25 over protocol indications, kept to the order's body region, plus that region's routine protocols."""
    ps, bm = _uw_index()
    _, kws, routine = order_region(order_text)
    in_region = (lambda p: any(kw.lower() in p.name.lower() for kw in kws)) if kws else (lambda p: True)
    scores = bm.get_scores(tokenize(uw_query(query)))
    ranked = sorted(range(len(ps)), key=lambda i: -scores[i])
    hits: list[UwProtocol] = []
    families: set[str] = set()
    for i in ranked:  # a Dual Energy / Over 250 lbs pair counts once
        p = ps[i]
        fam = size_pairs().get(p.id, (p.id,))[0]
        if scores[i] > 0 and _is_pediatric(p.name) == pediatric and in_region(p) and fam not in families:
            hits.append(p)
            families.add(fam)
        if len(hits) == k:
            break
    by_id = {p.id: p for p in load_protocols()}
    for pat, ids in _UW_PINS:
        if pat.search(query) and not pediatric:
            for rid in ids:
                fam = size_pairs().get(rid, (rid,))[0]
                if rid in by_id and in_region(by_id[rid]) and fam not in families:
                    hits.append(by_id[rid])
                    families.add(fam)
    for rid in routine:
        if rid in by_id and all(h.id != rid for h in hits):
            hits.append(by_id[rid])
    return hits
