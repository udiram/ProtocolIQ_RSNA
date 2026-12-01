"""The 20-case CT worklist (worklist_20.json) and its answer key.

Every case is synthetic: exam names and reason-for-exam wording are real (shared by >= 20 orders from
>= 10 patients); names, MRNs, demographics, labs, allergies, problems and medications are invented.
Each case becomes a full patient on the SIIM FHIR server (Patient, eGFR / creatinine / weight /
height / BMI Observations, Conditions, MedicationRequests, AllergyIntolerances and a draft
ServiceRequest) so the app reads it exactly like any other FHIR patient. `expected` is the answer key
used by eval/run_eval.py; the app never shows it to the model.

Ids are fixed (piq-wl-e01 ...) and written with PUT, so seeding is idempotent.
"""

from __future__ import annotations

import datetime as dt
import difflib
import json
import re
from functools import lru_cache
from pathlib import Path

from protocoliq.models import ImagingOrder

PATH = Path(__file__).with_name("worklist_20.json")
SNOMED = "http://snomed.info/sct"
LOINC = "http://loinc.org"
UCUM = "http://unitsofmeasure.org"

PRIORITY = {"stat": "stat", "asap": "asap", "urgent": "urgent", "routine": "routine"}


@lru_cache(maxsize=1)
def cases() -> list[dict]:
    return json.loads(PATH.read_text())["cases"]


def patient_id(case: dict) -> str:
    return f"piq-wl-{case['id'].lower()}"


def order_id(case: dict) -> str:
    return f"wl-{case['id'].lower()}"


def _reason(o: dict) -> str:
    reason, ind = o["reason_for_exam"].strip(), o.get("indication", "").strip()
    words = lambda s: set(re.findall(r"[a-z0-9]+", s.lower()))  # noqa: E731
    if not ind or words(ind) <= words(reason) | {"pain", "eval", "evaluate"}:
        return reason
    return f"{reason}. History: {ind}"


def _authored(case: dict, now: dt.datetime) -> dt.datetime:
    return (now - dt.timedelta(hours=case["order"].get("ordered_hours_ago", 0))).replace(microsecond=0)


def orders(now: dt.datetime | None = None) -> list[ImagingOrder]:
    now = now or dt.datetime.now().astimezone()
    out = []
    for c in cases():
        o, e = c["order"], c["encounter"]
        out.append(ImagingOrder(
            order_id=order_id(c), patient_id=patient_id(c), text=o["exam"], reason=_reason(o),
            status="draft", authored=_authored(c, now).date(),
            priority=PRIORITY.get(o.get("priority", "").lower(), "routine"),
            requester=o.get("ordering_specialty"), setting=f"{e['patient_class']} · {e['location']}",
        ))
    return out


# ---------------------------------------------------------------- FHIR resources


def _cc(text: str, code: str | None = None, system: str | None = None, display: str | None = None) -> dict:
    cc: dict = {"text": text}
    if code:
        cc["coding"] = [{"system": system, "code": code, "display": display or text}]
    return cc


def _active(system: str) -> dict:
    return {"coding": [{"system": system, "code": "active", "display": "Active"}], "text": "Active"}


def _obs(rid: str, pid: str, loinc: str, display: str, value: float, unit: str, when: dt.datetime, category: str) -> dict:
    return {
        "resourceType": "Observation", "id": rid, "status": "final",
        "category": [{"coding": [{"system": "http://terminology.hl7.org/CodeSystem/observation-category", "code": category}]}],
        "code": {"coding": [{"system": LOINC, "code": loinc, "display": display}], "text": display},
        "subject": {"reference": f"Patient/{pid}"},
        "effectiveDateTime": when.isoformat().replace("+00:00", "Z"),
        "valueQuantity": {"value": value, "unit": unit, "system": UCUM, "code": unit},
    }


_CONTRAST_WORDS = ("iodinated contrast", "contrast media", "contrast dye", "iv contrast")
_HIVES = ("hives", "urticaria")


def _allergy(rid: str, pid: str, text: str, today: dt.date) -> dict:
    substance, _, reaction = (x.strip() for x in text.partition(":"))
    is_contrast = any(w in substance.lower() for w in _CONTRAST_WORDS)
    code = _cc("Iodinated contrast media", "426722004", SNOMED) if is_contrast else _cc(substance)
    manifestation = (_cc("Hives", "126485001", SNOMED, "Urticaria") if any(h in reaction.lower() for h in _HIVES)
                     else _cc(reaction.split(" after ")[0] or "Reaction"))
    return {
        "resourceType": "AllergyIntolerance", "id": rid,
        "clinicalStatus": _active("http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical"),
        "category": ["medication"], "criticality": "high" if is_contrast else "low",
        "code": code, "patient": {"reference": f"Patient/{pid}"},
        "recordedDate": (today - dt.timedelta(days=5 * 365 if is_contrast else 900)).isoformat(),
        "reaction": [{"manifestation": [{"concept": manifestation}],
                      "severity": "moderate" if is_contrast else "mild",
                      **({"description": reaction} if reaction else {})}],
    }


def fhir_resources(case: dict, now: dt.datetime | None = None) -> list[dict]:
    now = now or dt.datetime.now().astimezone()
    today = now.date()
    pid, p, o, e, labs = patient_id(case), case["patient"], case["order"], case["encounter"], case["labs"]
    given, family = p["name"].rsplit(" ", 1)
    lab_when = (now - dt.timedelta(days=labs.get("resulted_days_ago", 0))).replace(hour=8, minute=30, second=0, microsecond=0)
    vit_when = (now - dt.timedelta(days=max(labs.get("resulted_days_ago", 0), 1))).replace(hour=9, minute=0, second=0, microsecond=0)
    res: list[dict] = [{
        "resourceType": "Patient", "id": pid, "active": True,
        "identifier": [{"type": {"coding": [{"system": "http://terminology.hl7.org/CodeSystem/v2-0203", "code": "MR"}], "text": "MRN"},
                        "system": "urn:protocoliq:mrn", "value": p["mrn"]}],
        "name": [{"use": "official", "family": family, "given": given.split()}],
        "gender": p["sex"], "birthDate": p["date_of_birth"],
        "meta": {"tag": [{"system": "urn:protocoliq", "code": "synthetic-worklist"}]},
    }]
    if labs.get("egfr") is not None:
        res.append(_obs(f"{pid}-egfr", pid, "33914-3", "eGFR (MDRD)", labs["egfr"], "mL/min/{1.73_m2}", lab_when, "laboratory"))
    if labs.get("creatinine_mg_dl") is not None:
        res.append(_obs(f"{pid}-creat", pid, "2160-0", "Creatinine [Mass/volume] in Serum or Plasma", labs["creatinine_mg_dl"], "mg/dL", lab_when, "laboratory"))
    if p.get("weight_lb"):
        res.append(_obs(f"{pid}-weight", pid, "29463-7", "Body weight", round(p["weight_lb"] * 0.45359237, 1), "kg", vit_when, "vital-signs"))
    if p.get("height_in"):
        res.append(_obs(f"{pid}-height", pid, "8302-2", "Body height", round(p["height_in"] * 2.54, 1), "cm", vit_when, "vital-signs"))
    if p.get("bmi"):
        res.append(_obs(f"{pid}-bmi", pid, "39156-5", "Body mass index (BMI) [Ratio]", p["bmi"], "kg/m2", vit_when, "vital-signs"))
    for i, prob in enumerate(case.get("problems", []), 1):
        res.append({
            "resourceType": "Condition", "id": f"{pid}-cond-{i}",
            "clinicalStatus": _active("http://terminology.hl7.org/CodeSystem/condition-clinical"),
            "code": _cc(prob), "subject": {"reference": f"Patient/{pid}"},
            "onsetDateTime": f"{(today - dt.timedelta(days=200 * i)).isoformat()}T00:00:00Z",
        })
    for i, med in enumerate(case.get("medications", []), 1):
        res.append({
            "resourceType": "MedicationRequest", "id": f"{pid}-med-{i}", "status": "active", "intent": "order",
            "medication": {"concept": _cc(med)}, "subject": {"reference": f"Patient/{pid}"},
            "authoredOn": (today - dt.timedelta(days=120 * i)).isoformat(),
        })
    for i, a in enumerate(case.get("allergies", []), 1):
        res.append(_allergy(f"{pid}-allergy-{i}", pid, a, today))
    res.append({
        "resourceType": "ServiceRequest", "id": f"protocoliq-{order_id(case)}", "status": "draft", "intent": "order",
        "priority": PRIORITY.get(o.get("priority", "").lower(), "routine"),
        "category": [{"coding": [{"system": SNOMED, "code": "363679005", "display": "Imaging"}]}],
        "code": {"concept": {"text": o["exam"]}},
        "subject": {"reference": f"Patient/{pid}"},
        "authoredOn": _authored(case, now).isoformat().replace("+00:00", "Z"),
        "requester": {"display": o.get("ordering_specialty", "")},
        "reason": [{"concept": {"text": _reason(o)}}],
        "note": [{"text": f"{e['patient_class']} · {e['location']}. Awaiting radiologist protocol (ProtocolIQ)."}],
    })
    return res


def all_resources(now: dt.datetime | None = None) -> list[dict]:
    return [r for c in cases() for r in fhir_resources(c, now)]


# ---------------------------------------------------------------- answer key


def _norm(name: str) -> str:
    n = name.lower().replace("(all sizes)", "")
    return re.sub(r"[^a-z0-9]", "", n)


def expected_ids(case: dict) -> set[str]:
    """UW protocol ids that match the case's expected protocol (same GE number, closest name)."""
    from protocoliq.kb.uw_manual import load_protocols

    exp = case["expected"]
    ge = exp["ge_number"].replace(" ", "")
    pool = [p for p in load_protocols() if p.ge_numbers.replace(" ", "").startswith(ge)] or load_protocols()
    score = {p.id: difflib.SequenceMatcher(None, _norm(p.name), _norm(exp["protocol"])).ratio() for p in pool}
    best = max(score.values())
    names = {p.name for p in pool if score[p.id] == best}
    return {p.id for p in load_protocols() if p.name in names}
