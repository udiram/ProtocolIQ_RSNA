"""Synthetic FHIR resources that give the demo patients varied clinical pathways.

The SIIM server's Synthea patients have kidney labs but no contrast allergies, AKI, dialysis or
recent borderline eGFRs. These few resources add those situations to existing patients, the way an
EHR would record them. All data is synthetic (the server forbids real patient data).

Idempotent: fixed ids + PUT. Dates are relative to the day of seeding so "recent" stays recent.
The server wipes uploads nightly (3 AM ET), so the app re-seeds on every start.

    uv run python -m protocoliq.fhir.seed
"""

from __future__ import annotations

import datetime as dt

from protocoliq import config
from protocoliq.fhir.client import FhirClient

SNOMED = "http://snomed.info/sct"
LOINC = "http://loinc.org"

WYATT = "ceb4efbf-6006-5f31-3de3-c25e7ea1778b"  # 63 M
ULRIKE = "3d89c3ed-5653-c6e4-3101-d10a30d616df"  # 54 F, breast cancer
ZACKARY = "9545ef3d-5ccb-848d-b126-737ebf1f14c2"  # 66 M, type 2 diabetes on metformin
SHARILYN = "07a65e43-10f9-f681-5f51-6aa773ed6d4a"  # 64 F, CKD 4, awaiting kidney transplant


def _active(system: str) -> dict:
    return {"coding": [{"system": system, "code": "active", "display": "Active"}], "text": "Active"}


def _egfr(rid: str, pid: str, value: float, days_ago: int, today: dt.date) -> dict:
    return {
        "resourceType": "Observation",
        "id": rid,
        "status": "final",
        "category": [{"coding": [{"system": "http://terminology.hl7.org/CodeSystem/observation-category", "code": "laboratory"}]}],
        "code": {"coding": [{"system": LOINC, "code": "33914-3",
                             "display": "Glomerular filtration rate/1.73 sq M.predicted [Volume Rate/Area] in Serum or Plasma by Creatinine-based formula (MDRD)"}]},
        "subject": {"reference": f"Patient/{pid}"},
        "effectiveDateTime": f"{(today - dt.timedelta(days=days_ago)).isoformat()}T08:30:00Z",
        "valueQuantity": {"value": value, "unit": "mL/min/{1.73_m2}", "system": "http://unitsofmeasure.org", "code": "mL/min/{1.73_m2}"},
    }


def _creatinine(rid: str, pid: str, value: float, days_ago: int, today: dt.date) -> dict:
    """Serum creatinine drawn with the eGFR above. The value is the one the CKD-EPI 2021 equation gives for that
    eGFR at the patient's age and sex, so the two results on the chart agree with each other."""
    return {
        "resourceType": "Observation",
        "id": rid,
        "status": "final",
        "category": [{"coding": [{"system": "http://terminology.hl7.org/CodeSystem/observation-category", "code": "laboratory"}]}],
        "code": {"coding": [{"system": LOINC, "code": "2160-0", "display": "Creatinine [Mass/volume] in Serum or Plasma"}]},
        "subject": {"reference": f"Patient/{pid}"},
        "effectiveDateTime": f"{(today - dt.timedelta(days=days_ago)).isoformat()}T08:30:00Z",
        "valueQuantity": {"value": value, "unit": "mg/dL", "system": "http://unitsofmeasure.org", "code": "mg/dL"},
    }


def _condition(rid: str, pid: str, code: str, display: str, days_ago: int, today: dt.date) -> dict:
    return {
        "resourceType": "Condition",
        "id": rid,
        "clinicalStatus": _active("http://terminology.hl7.org/CodeSystem/condition-clinical"),
        "code": {"coding": [{"system": SNOMED, "code": code, "display": display}], "text": display},
        "subject": {"reference": f"Patient/{pid}"},
        "onsetDateTime": f"{(today - dt.timedelta(days=days_ago)).isoformat()}T00:00:00Z",
    }


def seed_resources(today: dt.date | None = None) -> list[dict]:
    today = today or config.today()
    return [
        # Ulrike: prior moderate (hives) reaction to iodinated contrast -> premedication pathway
        {
            "resourceType": "AllergyIntolerance",
            "id": "piq-seed-ulrike-contrast-allergy",
            "clinicalStatus": _active("http://terminology.hl7.org/CodeSystem/allergyintolerance-clinical"),
            "category": ["medication"],
            "criticality": "high",
            "code": {"coding": [{"system": SNOMED, "code": "426722004", "display": "Iodinated contrast media"}],
                     "text": "Iodinated contrast media"},
            "patient": {"reference": f"Patient/{ULRIKE}"},
            "recordedDate": f"{(today - dt.timedelta(days=540)).isoformat()}",
            "reaction": [{
                "manifestation": [{"concept": {"coding": [{"system": SNOMED, "code": "126485001", "display": "Urticaria"}],
                                               "text": "Hives"}}],
                "severity": "moderate",
                "description": "Diffuse hives 10 minutes after IV contrast for a staging CT.",
            }],
        },
        _egfr("piq-seed-ulrike-egfr", ULRIKE, 74.0, 6, today),  # recent, so her case is about the allergy
        _creatinine("piq-seed-ulrike-creat", ULRIKE, 0.9, 6, today),
        # Wyatt: recent eGFR 38 -> the 30-45 band (prophylaxis only in high-risk circumstances)
        _egfr("piq-seed-wyatt-egfr", WYATT, 38.0, 2, today),
        _creatinine("piq-seed-wyatt-creat", WYATT, 1.9, 2, today),
        # Zackary: AKI this admission + eGFR 24, on metformin -> high risk + hold metformin
        _egfr("piq-seed-zackary-egfr", ZACKARY, 24.0, 1, today),
        _creatinine("piq-seed-zackary-creat", ZACKARY, 2.8, 1, today),
        _condition("piq-seed-zackary-aki", ZACKARY, "14669001", "Acute kidney injury (disorder)", 2, today),
        # Sharilyn: on dialysis, recent eGFR 8 -> dialysis pathway
        _egfr("piq-seed-sharilyn-egfr", SHARILYN, 8.0, 3, today),
        _creatinine("piq-seed-sharilyn-creat", SHARILYN, 5.6, 3, today),
        _condition("piq-seed-sharilyn-dialysis", SHARILYN, "105502003", "Dependence on renal dialysis (finding)", 400, today),
    ]


def seed(client: FhirClient | None = None) -> list[str]:
    """PUT every seed resource, then the 20-case worklist (one transaction per patient). Returns 'Type/id' written."""
    from protocoliq import worklist

    client = client or FhirClient()
    written = []
    for r in seed_resources():
        client.put(r)
        written.append(f"{r['resourceType']}/{r['id']}")
    for case in worklist.cases():
        rs = worklist.fhir_resources(case)
        try:
            client.transaction(rs)
        except Exception:  # noqa: BLE001 - server without transaction support: one PUT at a time
            for r in rs:
                client.put(r)
        written += [f"{r['resourceType']}/{r['id']}" for r in rs]
    return written


def needs_seed(client: FhirClient) -> bool:
    """True after the nightly wipe (the first worklist patient is gone)."""
    from protocoliq import worklist

    return not client.exists("Patient", worklist.patient_id(worklist.cases()[0]))


if __name__ == "__main__":
    for ref in seed():
        print("seeded", ref)
