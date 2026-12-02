"""Deterministic contrast rules, cited to the ACR Manual on Contrast Media (2026).

The language model never decides contrast. Every rule hit carries the verbatim
manual sentence it rests on (kb.contrast_manual). The one exception is the eGFR
recency check, which is local policy and is labelled as such.

!! A clinician on the team should still review the wording before the demo. !!
"""

from __future__ import annotations

import datetime as dt
import re

from protocoliq import config
from protocoliq.kb.contrast_manual import DOC as MANUAL
from protocoliq.kb.contrast_manual import load_rule_passages, passage_id
from protocoliq.models import ContrastAgent, ContrastDecision, ContrastDecisionKind, PatientSummary, RuleHit

EGFR_PROPHYLAXIS = 30.0  # manual: prophylaxis recommended below 30 (not on chronic dialysis)
EGFR_CONSIDER = 45.0  # manual: 30-45 -> consider prophylaxis only in high-risk circumstances
EGFR_MAX_AGE_DAYS = 30  # local policy, not ACR

OTHER_ALLERGY_TERMS = ("shellfish", "seafood", "fish", "iodine", "povidone", "betadine")

_ORDER: list[ContrastDecisionKind] = ["not_needed", "ok", "precautions", "needs_data", "high_risk"]


CT_RE = re.compile(r"\bct[a-z]?\b", re.I)  # CT, CTA, CTU (urography), CTV, CTC - anywhere ("STROKE CODE- CT ANGIO ...")
NOT_CT_RE = re.compile(r"\b(pet|spect)\s*[/-]?\s*ct\b|^\s*(mri?|us|ultrasound|x-?ray|nm|fluoro)\b", re.I)


def is_ct(exam: str | None) -> bool:
    """ACR/order wording for a CT exam (PET/CT and SPECT/CT are not in scope)."""
    t = exam or ""
    return bool(CT_RE.search(t)) and not NOT_CT_RE.search(t)


def normalize_exam(exam: str | None) -> str:
    """Order-entry shorthand -> words: 'W/ O' -> without, 'W &' -> with and, 'CT ANGIO' -> CTA."""
    t = (exam or "").lower()
    t = re.sub(r"\bc\s*/\s*a\s*/\s*p\b", "chest abdomen pelvis", t)  # "CT C/A/P", "CT A/P"
    t = re.sub(r"\ba\s*/\s*p\b", "abdomen pelvis", t)
    t = re.sub(r"\bw\s*/\s*o\b|\bwo\b", "without", t)
    t = re.sub(r"\bw\s*/\s*(?=iv\b|contrast\b)|\bw\b(?=\s*(&|and|iv\b|contrast\b|perfusion\b|quantitative\b))", "with ", t)
    t = t.replace("&", " and ")
    t = re.sub(r"\bct\s+angio(gram|graphy)?\b", "cta", t)
    return re.sub(r"\s+", " ", t).strip()


_REGIONS = {"head": "head", "brain": "head", "neck": "neck", "chest": "chest", "thorax": "chest", "abdomen": "abdomen",
            "abd": "abdomen", "pelvis": "pelvis", "spine": "spine", "cervical": "cervical spine", "lumbar": "lumbar spine",
            "sacrum": "sacrum", "extremity": "extremity", "heart": "heart", "coronary": "heart"}


def exam_kind(exam: str | None) -> str:
    """ct / cta / ctu ..., wherever it stands in the wording ("STROKE CODE- CT ANGIO ..." is a CTA)."""
    m = CT_RE.search(normalize_exam(exam))
    return m.group(0).lower() if m else ""


def exam_regions(exam: str | None) -> frozenset[str]:
    return frozenset(_REGIONS[t] for t in re.findall(r"[a-z]+", normalize_exam(exam)) if t in _REGIONS)


def order_covers(order_text: str | None, procedure: str | None) -> bool:
    """True when the order already includes this exam: same kind of CT, same contrast, and every body region of
    the exam is in the order. "CTA head and neck with perfusion" covers "CTA head with IV contrast", and
    "CT abdomen pelvis with contrast" covers "CT abdomen with IV contrast multiphase" (the phases are the
    protocol's business). Narrowing such an order to the single rated row would drop anatomy that was asked for."""
    want = exam_regions(procedure)
    return (bool(want) and want <= exam_regions(order_text) and exam_kind(order_text) == exam_kind(procedure)
            and contrast_agent_for(order_text) == contrast_agent_for(procedure))


def same_exam(order_text: str | None, procedure: str | None) -> bool:
    """True when the order and an ACR row name the same exam for certain: same kind of CT, same contrast, the
    same body regions, and both name their regions. Anything less sure is shown as "the order as written"."""
    a, b = exam_regions(order_text), exam_regions(procedure)
    return (bool(a) and a == b and exam_kind(order_text) == exam_kind(procedure)
            and contrast_agent_for(order_text) == contrast_agent_for(procedure))


def contrast_agent_for(exam: str | None) -> ContrastAgent:
    """Whether a CT exam uses IV iodinated contrast, from its ACR/order wording."""
    t = normalize_exam(exam)
    if not is_ct(t):
        return "none"
    if "without and with" in t or "with and without" in t:
        return "iodinated"
    if "without" in t or "non-contrast" in t or "noncontrast" in t:
        return "none"
    if re.search(r"\bwith (iv )?contrast|\bcontrast\b|\bcta\b|angiograph|\bperfusion\b|\burograph", t):
        return "iodinated"
    return "none"


def is_emergent(priority: str | None) -> bool:
    """A STAT order (FHIR ServiceRequest.priority). Urgent and ASAP orders still wait for labs."""
    return (priority or "").lower() == "stat"


def evaluate_contrast(p: PatientSummary, agent: ContrastAgent = "iodinated", today: dt.date | None = None,
                      priority: str | None = None) -> ContrastDecision:
    """Rules for IV iodinated contrast (CT). agent="none" -> the exam uses no IV contrast.

    priority is the order's (routine | urgent | asap | stat). On a STAT order the manual's emergency passages
    apply: a missing or old eGFR is a precaution, not a reason to wait, and poor kidney function alone is not a
    reason to withhold contrast for a life-threatening diagnosis. Both are cited like every other rule."""
    today = today or config.today()
    emergent = is_emergent(priority)
    passages, quotes, _missing = load_rule_passages()
    hits: list[RuleHit] = []
    decision: ContrastDecisionKind = "ok"

    def hit(kind: ContrastDecisionKind, rule_id: str, msg: str, key: str, sev: str) -> None:
        nonlocal decision
        if _ORDER.index(kind) > _ORDER.index(decision):
            decision = kind
        ckey = f"acr_contrast:{key}" if not key.startswith("policy:") else key
        pid = passage_id(key) if ckey in quotes else None
        page = passages[pid].page if pid else None
        hits.append(RuleHit(
            rule_id=rule_id, message=msg, citation_key=ckey, severity=sev,  # type: ignore[arg-type]
            citation_id=pid, quote=quotes.get(ckey),
            source=f"{MANUAL}, p.{page}" if page else ("Local policy" if key.startswith("policy:") else None),
        ))

    if agent == "none":
        return ContrastDecision(agent="none", decision="not_needed", hits=[])

    egfr = p.egfr.value if p.egfr else None
    stale_days = (today - p.egfr.date).days if p.egfr and p.egfr.date else None

    # ---- allergies -----------------------------------------------------------------------
    for a in p.allergies:
        if a.is_iodinated_contrast:
            if (a.reaction_severity or "").lower() == "severe":
                hit("high_risk", "PRIOR_SEVERE_REACTION",
                    f"Prior severe reaction to {a.substance}: a relative contraindication to iodinated contrast. "
                    "Prefer a non-contrast CT; if contrast is necessary, consider premedication.", "severe_reaction", "stop")
            else:
                hit("precautions", "PRIOR_REACTION",
                    f"Prior {a.reaction_severity or 'unknown-severity'} reaction to {a.substance}: "
                    "premedication may be considered.", "premedication", "caution")
        elif a.is_gadolinium_contrast:
            hit("ok", "OTHER_CLASS_REACTION",
                f"Reaction to {a.substance} (gadolinium, another contrast class) does not call for premedication.",
                "not_premedicate_other_allergies", "info")
        elif any(t in a.substance.lower() for t in OTHER_ALLERGY_TERMS):
            hit("ok", "SHELLFISH_NOT_RISK",
                f"{a.substance} allergy is not a significant risk factor for iodinated contrast; no premedication.",
                "shellfish", "info")

    if "AllergyIntolerance" in p.unreadable:  # an allergy entry that could not be read is not "no allergies"
        hit("precautions", "ALLERGY_UNREADABLE",
            "An allergy record could not be read: confirm the contrast allergy history before giving contrast.",
            "policy:allergy_unreadable", "caution")

    # ---- iodinated: kidney function ---------------------------------------------------------
    if p.on_dialysis:
        hit("precautions", "DIALYSIS",
            "On dialysis: prophylaxis only if there is residual renal function; none for anuric patients.",
            "prophylaxis_recommended", "caution")
    elif p.has_acute_kidney_injury:
        hit("high_risk", "AKI",
            "Pre-existing AKI: prophylaxis is recommended. Consider a non-contrast CT if it answers the question.",
            "prophylaxis_recommended", "stop")
    elif egfr is None and emergent:
        hit("precautions", "EGFR_MISSING_STAT",
            "STAT exam with no eGFR on record: screening may be deferred in the emergency setting unless there are "
            "risk factors for AKI or CKD.", "emergent_defer_egfr", "caution")
    elif egfr is None:
        hit("needs_data", "EGFR_MISSING", "No eGFR on record: get renal function before IV iodinated contrast.",
            "policy:egfr_missing", "caution")
    elif egfr < EGFR_PROPHYLAXIS:
        hit("high_risk", "EGFR_LT_30",
            f"eGFR {egfr:.0f} (<30, not on dialysis): prophylaxis is recommended. "
            "Consider a non-contrast CT if it answers the question.", "prophylaxis_recommended", "stop")
    elif egfr <= EGFR_CONSIDER:
        hit("ok", "EGFR_30_45",
            f"eGFR {egfr:.0f} (30–45): prophylaxis only if high-risk circumstances (ICU, recent AKI).",
            "prophylaxis_30_45", "info")
    else:
        hit("ok", "EGFR_STABLE", f"eGFR {egfr:.0f}: no prophylaxis needed.", "prophylaxis_not_recommended", "info")

    if emergent and not p.on_dialysis and (p.has_acute_kidney_injury or (egfr is not None and egfr < EGFR_PROPHYLAXIS)):
        hit("high_risk", "LIFE_THREATENING",
            "STAT exam: contrast for a life-threatening diagnosis should not be withheld on renal function alone.",
            "life_threatening", "caution")

    stale = egfr is not None and stale_days is not None and stale_days > EGFR_MAX_AGE_DAYS
    if stale and emergent:
        hit("precautions", "EGFR_STALE_STAT",
            f"STAT exam, latest eGFR {stale_days} days old ({p.egfr.date.isoformat()}): do not wait for a new one "
            "unless there are risk factors for AKI or CKD.", "emergent_defer_egfr", "caution")
    elif stale:
        hit("needs_data", "EGFR_STALE",
            f"Latest eGFR is {stale_days} days old ({p.egfr.date.isoformat()}); "
            f"local policy wants one within {EGFR_MAX_AGE_DAYS} days (emergent exams should not wait for it).", "policy:egfr_recency", "caution")

    if p.on_metformin:
        if p.has_acute_kidney_injury or (egfr is not None and egfr < EGFR_PROPHYLAXIS):
            hit("precautions", "METFORMIN_HOLD",
                "On metformin with AKI or eGFR <30: stop metformin at the time of contrast, withhold 48 h, "
                "restart once renal function is normal.", "metformin_hold", "caution")
        elif egfr is None and not p.on_dialysis:  # unknown kidney function is not "no added risk"
            hit("precautions" if emergent else "needs_data", "METFORMIN_UNKNOWN",
                "On metformin with no eGFR on record: whether to hold it depends on kidney function (hold if eGFR <30 or AKI).",
                "metformin_hold", "caution")
        else:
            hit("ok", "METFORMIN_CONTINUE", "On metformin: no added risk; no need to stop it.", "metformin_continue", "info")

    return ContrastDecision(agent=agent, decision=decision, hits=hits, emergent=emergent)
