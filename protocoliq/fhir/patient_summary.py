"""Build a PatientSummary from the FHIR server (handles R5 and R4 shapes)."""

from __future__ import annotations

import datetime as dt
from typing import Any

from protocoliq.fhir.client import FhirClient
from protocoliq.models import Allergy, CodedItem, ImagingOrder, LabValue, PatientSummary, PriorStudy

EGFR_LOINC = {"33914-3", "48642-3", "48643-1", "62238-1", "98979-8", "88293-6", "88294-4", "50044-7"}
CREATININE_LOINC = {"2160-0", "38483-4"}
WEIGHT_LOINC, HEIGHT_LOINC, BMI_LOINC = {"29463-7"}, {"8302-2"}, {"39156-5"}

IODINATED_CONTRAST_TERMS = (
    "iodinated contrast", "contrast media", "contrast medium", "radiocontrast", "iodine contrast",
    "iohexol", "iopamidol", "iodixanol", "ioversol", "iopromide", "omnipaque", "isovue", "visipaque",
)
GADOLINIUM_TERMS = (
    "gadolinium", "gadobutrol", "gadoterate", "gadoteridol", "gadobenate", "gadoxetate", "gadopiclenol",
    "gadavist", "dotarem", "clariscan", "prohance", "multihance", "eovist", "magnevist", "elucirem", "vueway",
)
DIALYSIS_TERMS = ("dialysis", "end-stage renal", "end stage renal", "esrd")
AKI_TERMS = ("acute kidney injury", "acute renal failure", "acute kidney failure")


# ---------------------------------------------------------------- small FHIR helpers


def _cc_text(cc: dict | None) -> str:
    if not cc:
        return ""
    if cc.get("text"):
        return cc["text"]
    for c in cc.get("coding", []):
        if c.get("display"):
            return c["display"]
    return ""


def _cc_first(cc: dict | None) -> tuple[str | None, str | None]:
    for c in (cc or {}).get("coding", []):
        return c.get("code"), c.get("system")
    return None, None


def _date(s: str | None) -> dt.date | None:
    if not s:
        return None
    try:
        return dt.date.fromisoformat(s[:10])
    except ValueError:
        return None


def _is_active(res: dict) -> bool:
    status = _cc_text(res.get("clinicalStatus")).lower()
    return status in ("", "active", "recurrence", "relapse")


def _display_name(p: dict) -> str:
    """'Steve819 Neal874 Denesik803' -> 'Steve Denesik' (Synthea appends digits)."""
    import re

    for n in p.get("name", []):
        given = [re.sub(r"\d+$", "", g) for g in n.get("given", [])[:1]]
        family = re.sub(r"\d+$", "", n.get("family", ""))
        return " ".join(given + [family]).strip()
    return p.get("id", "")


def _human_name(p: dict) -> str:
    for n in p.get("name", []):
        given = " ".join(n.get("given", []))
        return f"{given} {n.get('family', '')}".strip()
    return p.get("id", "")


# ---------------------------------------------------------------- builders


def _to_kg(lab: LabValue | None) -> float | None:
    if not lab:
        return None
    u = (lab.unit or "kg").lower()
    return round(lab.value * 0.45359237, 1) if u in ("[lb_av]", "lb", "lbs", "pounds") else round(lab.value, 1)


def _to_cm(lab: LabValue | None) -> float | None:
    if not lab:
        return None
    u = (lab.unit or "cm").lower()
    return round(lab.value * 2.54, 1) if u in ("[in_i]", "in", "inches") else round(lab.value, 1)


def _mrn(p: dict) -> str | None:
    for i in p.get("identifier", []):
        if any(c.get("code") == "MR" for c in (i.get("type") or {}).get("coding", [])):
            return i.get("value")
    return None



def _ref(kind: str, r: dict) -> str | None:
    """'Observation/123', or None for a resource sent without an id (a CDS Hooks prefetch may leave it out)."""
    return f"{kind}/{r['id']}" if r.get("id") else None


def _readable(kind: str, items: list, convert, unreadable: list[str]) -> list:
    """Convert each resource, keeping the usable ones. One that cannot be interpreted is not dropped in silence:
    its type is recorded, so the contrast rules and the card can say the record is incomplete instead of
    treating a missing allergy or lab as a normal one."""
    out = []
    for r in items:
        try:
            out.append(convert(r))
        except (KeyError, TypeError, ValueError, AttributeError):
            unreadable.append(kind)
    return out


def _number(v) -> float | None:
    try:
        return float(v)
    except (TypeError, ValueError):
        return None


def lab_key(when: str, value: float, worse: str | None) -> tuple[str, float]:
    """The one ordering every view of a lab uses (chart summary, results trend, contrast rules): by time, and for
    two results with the very same timestamp the one that says worse kidney function comes last and is the one
    used ("low" for eGFR, "high" for creatinine). The source results are never changed; a same-time conflict is
    shown as one."""
    return (when, value if worse == "high" else -value if worse == "low" else 0.0)


def _latest_lab(obs: list[dict], codes: set[str], worse: str | None = None) -> LabValue | None:
    best: tuple[str, dict, str] | None = None
    seen: list[tuple[str, float]] = []
    for o in obs:
        if not isinstance(o, dict) or not isinstance(o.get("code") or {}, dict):
            continue
        code = next((c["code"] for c in (o.get("code") or {}).get("coding", []) if isinstance(c, dict) and c.get("code") in codes), None)
        vq = o.get("valueQuantity")
        if not code or not isinstance(vq, dict) or _number(vq.get("value")) is None:
            continue
        when = o.get("effectiveDateTime") or o.get("issued") or ""
        value = _number(vq.get("value"))
        seen.append((when, value))
        if best is None or lab_key(when, value, worse) > lab_key(best[0], _number(best[1]["valueQuantity"]["value"]), worse):
            best = (when, o, code)
    if best is None:
        return None
    when, o, code = best
    vq = o["valueQuantity"]
    value = _number(vq["value"])
    return LabValue(
        value=value, unit=vq.get("unit"), date=_date(when), loinc=code, resource_ref=_ref("Observation", o),
        also=sorted({round(v, 2) for w, v in seen if w == when and round(v, 2) != round(value, 2)}),
    )


def _allergy(a: dict) -> Allergy:
    substance = _cc_text(a.get("code"))
    code, _ = _cc_first(a.get("code"))
    reactions, severities = [], []
    for r in a.get("reaction", []):
        for m in r.get("manifestation", []):
            reactions.append(_cc_text(m.get("concept", m)))  # R5 CodeableReference vs R4 CodeableConcept
        if r.get("severity"):
            severities.append(r["severity"])
    order = {"mild": 1, "moderate": 2, "severe": 3}
    worst = max(severities, key=lambda s: order.get(s, 0)) if severities else None
    return Allergy(
        substance=substance, code=code, category=a.get("category", []), criticality=a.get("criticality"),
        reactions=[r for r in reactions if r], reaction_severity=worst,
        is_iodinated_contrast=any(t in substance.lower() for t in IODINATED_CONTRAST_TERMS),
        is_gadolinium_contrast=any(t in substance.lower() for t in GADOLINIUM_TERMS),
        resource_ref=_ref("AllergyIntolerance", a),
    )


def _medication(m: dict) -> CodedItem:
    concept = m.get("medication", {}).get("concept") or m.get("medicationCodeableConcept")  # R5 / R4
    code, system = _cc_first(concept)
    return CodedItem(
        display=_cc_text(concept) or "unknown medication", code=code, system=system,
        date=_date(m.get("authoredOn")), resource_ref=_ref("MedicationRequest", m),
    )


def _prior_study(s: dict) -> PriorStudy:
    mods: list[str | None] = []
    for m in s.get("modality", []) + [se.get("modality") for se in s.get("series", []) if se.get("modality")]:
        mods += [c.get("code") for c in m.get("coding", [])] if "coding" in m else [m.get("code")]
    mods = list(dict.fromkeys(mods))  # dedupe, keep order
    desc = s.get("description") or ", ".join(
        filter(None, [_cc_text(p.get("concept", p)) for p in s.get("procedure", [])])
    ) or ", ".join(filter(None, [se.get("description") for se in s.get("series", [])]))
    return PriorStudy(
        date=_date(s.get("started")), description=desc or "Imaging study",
        modality="/".join(filter(None, mods)) or None, resource_ref=_ref("ImagingStudy", s),
    )


def build_patient_summary(client: FhirClient, patient_id: str) -> PatientSummary:
    patient = client.read("Patient", patient_id)
    q = {"patient": patient_id}
    conditions_raw = list(client.search("Condition", q))
    allergies_raw = list(client.search("AllergyIntolerance", q))
    meds_raw = list(client.search("MedicationRequest", {**q, "status": "active"}))
    labs_raw = list(client.search("Observation", {**q, "code": ",".join(sorted(EGFR_LOINC | CREATININE_LOINC))}))
    vitals_raw = list(client.search("Observation", {**q, "code": ",".join(sorted(WEIGHT_LOINC | HEIGHT_LOINC | BMI_LOINC))}, max_pages=2))
    studies_raw = list(client.search("ImagingStudy", q, max_pages=1))

    unreadable: list[str] = []

    def _condition(c: dict) -> CodedItem | None:
        if not (_is_active(c) and _cc_text(c.get("code"))):
            return None
        return CodedItem(
            display=_cc_text(c.get("code")), code=_cc_first(c.get("code"))[0], system=_cc_first(c.get("code"))[1],
            date=_date(c.get("onsetDateTime") or c.get("recordedDate")), resource_ref=_ref("Condition", c),
        )

    conditions = [c for c in _readable("Condition", conditions_raw, _condition, unreadable) if c]
    meds = _readable("MedicationRequest", meds_raw, _medication, unreadable)
    allergies = [a for a in _readable("AllergyIntolerance", allergies_raw, lambda a: _allergy(a) if _is_active(a) else None, unreadable) if a]
    studies = _readable("ImagingStudy", studies_raw, _prior_study, unreadable)
    cond_text = " | ".join(c.display.lower() for c in conditions)
    weight, height, bmi = (_latest_lab(vitals_raw, c) for c in (WEIGHT_LOINC, HEIGHT_LOINC, BMI_LOINC))
    weight_kg = _to_kg(weight)
    height_cm = _to_cm(height)
    bmi_v = round(bmi.value, 1) if bmi else (round(weight_kg / (height_cm / 100) ** 2, 1) if weight_kg and height_cm else None)

    return PatientSummary(
        patient_id=patient_id,
        name=_human_name(patient),
        display_name=_display_name(patient),
        birth_date=_date(patient.get("birthDate")),
        sex=patient.get("gender"),
        conditions=conditions,
        allergies=allergies,
        unreadable=sorted(set(unreadable)),
        egfr=_latest_lab(labs_raw, EGFR_LOINC, worse="low"),
        creatinine=_latest_lab(labs_raw, CREATININE_LOINC, worse="high"),
        medications=meds,
        on_metformin=any("metformin" in m.display.lower() for m in meds),
        on_dialysis=any(t in cond_text for t in DIALYSIS_TERMS),
        has_acute_kidney_injury=any(t in cond_text for t in AKI_TERMS),
        prior_imaging=sorted(studies, key=lambda s: s.date or dt.date.min, reverse=True),
        mrn=_mrn(patient),
        identifiers=list(dict.fromkeys(i["value"] for i in patient.get("identifier", []) if isinstance(i, dict) and i.get("value"))),
        weight_kg=weight_kg, height_cm=height_cm, bmi=bmi_v, weight_date=weight.date if weight else None,
    )


def order_from_fhir(sr: dict[str, Any]) -> ImagingOrder:
    """ServiceRequest -> ImagingOrder (R5 `reason` is CodeableReference; R4 uses reasonCode)."""
    reasons = [_cc_text(r.get("concept", r)) for r in sr.get("reason", [])] + [
        _cc_text(r) for r in sr.get("reasonCode", [])
    ]
    subject = sr.get("subject", {}).get("reference", "")
    return ImagingOrder(
        order_id=sr["id"],
        patient_id=subject.split("/")[-1],
        text=_cc_text(sr.get("code", {}).get("concept", sr.get("code"))),
        reason="; ".join(r for r in reasons if r) or None,
        status=sr.get("status"),
        authored=_date(sr.get("authoredOn")),
        priority=sr.get("priority"),
        raw=sr,
    )
