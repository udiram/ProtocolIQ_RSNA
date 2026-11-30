"""CDS Hooks 2.0 service, so an EHR (e.g. WintEHR) can call ProtocolIQ while a clinician
is ordering imaging.

    GET  /cds-services                          discovery
    POST /cds-services/protocoliq-order-select  fires when a draft order is picked
    POST /cds-services/protocoliq-order-sign    fires when orders are signed

It answers in about a second with deterministic results only (ACR rating table lookup
+ contrast rules from the ACR Manual on Contrast Media), and links to the full, cited
protocol proposal in the ProtocolIQ web app. No language model runs inside the hook.

Register in WintEHR: CDS -> External services -> add `<PUBLIC_URL>/cds-services`.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import os
import re
from typing import Iterator

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from protocoliq.engine.contrast_rules import contrast_agent_for, evaluate_contrast, is_ct
from protocoliq.fhir.patient_summary import CREATININE_LOINC, EGFR_LOINC, build_patient_summary, order_from_fhir
from protocoliq.kb.acr import AcrProcedure, AcrVariant
from protocoliq.kb.search import search_acr, tokenize
from protocoliq.models import ImagingOrder, PatientSummary

router = APIRouter()
PUBLIC_URL = os.environ.get("PUBLIC_URL", "").rstrip("/")

_LAB_CODES = ",".join(f"http://loinc.org|{c}" for c in sorted(EGFR_LOINC | CREATININE_LOINC))
PREFETCH = {
    "patient": "Patient/{{context.patientId}}",
    "conditions": "Condition?patient={{context.patientId}}",
    "allergies": "AllergyIntolerance?patient={{context.patientId}}",
    "medications": "MedicationRequest?patient={{context.patientId}}&status=active",
    "labs": "Observation?patient={{context.patientId}}&code=" + _LAB_CODES + "&_sort=-date&_count=50",
}
SERVICES = [
    {
        "hook": hook,
        "id": f"protocoliq-{hook}",
        "title": "ProtocolIQ: CT appropriateness, contrast safety and CT protocol",
        "description": "Checks a draft CT order against the ACR Appropriateness Criteria and the "
                       "ACR Manual on Contrast Media, and links to a cited UW/GE CT protocol proposal.",
        "prefetch": PREFETCH,
        "usageRequirements": "CT and CTA ServiceRequests.",
    }
    for hook in ("order-select", "order-sign")
]


@router.get("/cds-services")
def discovery():
    return {"services": SERVICES}


# ---------------------------------------------------------------- FHIR data from the hook request


class HookSource:
    """read/search over the hook's prefetch, falling back to the EHR's FHIR server if given."""

    MAP = {"Patient": "patient", "Condition": "conditions", "AllergyIntolerance": "allergies",
           "MedicationRequest": "medications", "Observation": "labs"}

    def __init__(self, body: dict):
        self.prefetch = body.get("prefetch") or {}
        self.server = (body.get("fhirServer") or "").rstrip("/")
        token = (body.get("fhirAuthorization") or {}).get("access_token")
        self.http = httpx.Client(timeout=8, headers={"Accept": "application/fhir+json",
                                                     **({"Authorization": f"Bearer {token}"} if token else {})})

    def _remote(self, path: str, params: dict | None = None) -> dict:
        if not self.server:
            return {}
        try:
            r = self.http.get(f"{self.server}/{path}", params=params)
            return r.json() if r.status_code < 400 else {}
        except httpx.HTTPError:
            return {}

    def read(self, resource: str, rid: str) -> dict:
        pre = self.prefetch.get(self.MAP.get(resource, ""))
        if pre and pre.get("resourceType") == resource:
            return pre
        return self._remote(f"{resource}/{rid}") or {"resourceType": resource, "id": rid}

    def search(self, resource: str, params: dict | None = None, max_pages: int = 1) -> Iterator[dict]:
        key = self.MAP.get(resource)
        bundle = self.prefetch.get(key) if key in self.prefetch else self._remote(resource, params)
        for e in (bundle or {}).get("entry", []):
            if e.get("resource", {}).get("resourceType") == resource:
                yield e["resource"]


# ---------------------------------------------------------------- deterministic assessment


def _kind(exam: str) -> str:
    m = re.match(r"\s*(ct[a-z]?)\b", exam, re.I)
    return m.group(1).lower() if m else ""


def _phases(exam: str) -> str:
    t = exam.lower()
    return "both" if ("without and with" in t or "with and without" in t) else "without" if "without" in t else "with"


def _sim(a: str, b: str) -> float:
    """How well an order's wording matches an ACR row. CT vs CTA vs CTU, and with / without / both, must agree."""
    if _kind(a) != _kind(b) or _phases(a) != _phases(b):
        return 0.0
    ta, tb = set(tokenize(a)), set(tokenize(b))
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


def quick_assessment(order: ImagingOrder, patient: PatientSummary) -> dict:
    variants = search_acr(f"{order.text}. {order.reason or ''}", k=1)
    variant: AcrVariant | None = variants[0] if variants else None
    ordered: AcrProcedure | None = None
    best: AcrProcedure | None = None
    if variant:
        ct_rows = [r for r in variant.procedures if is_ct(r.procedure)]
        scored = sorted(ct_rows, key=lambda r: -_sim(order.text, r.procedure))
        if scored and _sim(order.text, scored[0].procedure) >= 0.45:
            ordered = scored[0]
        best = max((r for r in ct_rows if r.rating is not None), key=lambda r: r.rating or 0, default=None)
    contrast = evaluate_contrast(patient, contrast_agent_for(order.text))
    return {"variant": variant, "ordered": ordered, "best": best, "contrast": contrast}


# ---------------------------------------------------------------- cards


def _ext_patient_id(body: dict, patient_id: str) -> str:
    origin = (body.get("fhirServer") or "ehr").encode()
    return "ext-" + hashlib.sha1(origin + b"|" + patient_id.encode()).hexdigest()[:12]


def _cards(body: dict, base_url: str) -> list[dict]:
    from protocoliq import server  # the app's stores; imported lazily (server imports this module)

    ctx = body.get("context") or {}
    patient_id = ctx.get("patientId") or ""
    bundle = ctx.get("draftOrders") or {}
    drafts = [e["resource"] for e in bundle.get("entry", []) if e.get("resource", {}).get("resourceType") == "ServiceRequest"]
    drafts = [d for d in drafts if is_ct(order_from_fhir({**d, "id": d.get("id", "draft")}).text)]
    if not drafts or not patient_id:
        return []

    internal = (body.get("fhirServer") or "").rstrip("/") == server.FHIR_BASE_URL.rstrip("/")
    if internal:  # our own EHR shell: the patient lives on the SIIM server we already read
        summary = server.get_patient(patient_id)
        ext_id = patient_id
    else:
        summary = build_patient_summary(HookSource(body), patient_id)
        ext_id = _ext_patient_id(body, patient_id)
        summary = summary.model_copy(update={"patient_id": ext_id})
        server.put_external_patient(summary)

    cards = []
    for d in drafts:
        o = order_from_fhir({**d, "id": d.get("id", "draft"), "subject": {"reference": f"Patient/{ext_id}"}})
        oid = "ehr-" + hashlib.sha1(f"{ext_id}|{o.text}|{o.reason}".encode()).hexdigest()[:10]
        order = o.model_copy(update={"order_id": oid, "patient_id": ext_id, "authored": dt.date.today()})
        if not internal:  # an external EHR's link must open a real order here
            server.upsert_order(order)
        a = quick_assessment(order, summary)
        v, ordered, best, contrast = a["variant"], a["ordered"], a["best"], a["contrast"]

        lines, indicator = [], "info"
        if v and ordered and best and (best.rating or 0) > (ordered.rating or 0) and (ordered.rating or 0) <= 6:
            indicator = "warning"
            summary_line = f"ACR rates this {ordered.rating}/9. Consider {best.procedure} ({best.rating}/9)."
        elif v and best and not ordered:
            summary_line = f"Not rated for this scenario. Consider {best.procedure} ({best.rating}/9)."
        elif v and ordered:
            summary_line = f"ACR rates this {ordered.rating}/9 ({ordered.category.lower()})."
        else:
            summary_line = "No matching ACR scenario; open ProtocolIQ for a protocol proposal."
        if v:
            lines.append(f"**Likely ACR scenario:** {v.topic}, variant {v.number}: {v.text}")
        if contrast.decision == "high_risk":
            indicator = "critical"
            summary_line = "IV contrast high risk. " + summary_line
        elif contrast.decision == "needs_data":
            indicator = "warning" if indicator == "info" else indicator
            summary_line = summary_line + " Needs a current eGFR."
        elif contrast.decision == "precautions":
            indicator = "warning" if indicator == "info" else indicator
            summary_line = summary_line + " Contrast: precautions."
        if contrast.hits:
            lines.append("**Contrast (ACR Manual on Contrast Media):**")
            lines += [f"- {h.message}" + (f" _({h.source})_" if h.source else "") for h in contrast.hits]
        lines.append("Open ProtocolIQ for the UW/GE protocol, scan phases and settings, each with its source.")

        card = {
            "uuid": hashlib.sha1(f"{oid}|{summary_line}".encode()).hexdigest(),
            "summary": summary_line if len(summary_line) <= 140 else summary_line[:139].rsplit(" ", 1)[0] + "…",
            "detail": "\n".join(lines),
            "indicator": indicator,
            "source": {"label": "ProtocolIQ · ACR Appropriateness Criteria + ACR Manual on Contrast Media",
                       "url": "https://www.acr.org/Clinical-Resources/Clinical-Tools-and-Reference/Appropriateness-Criteria"},
            "links": [] if internal else [{"label": "Open the cited protocol in ProtocolIQ", "url": f"{base_url}/#/order/{oid}", "type": "absolute"}],
        }
        if best and ordered is not best and (not ordered or (best.rating or 0) > (ordered.rating or 0)):
            updated = {**d, "code": {**(d.get("code") or {}), "text": best.procedure}}
            updated.pop("id", None) if not d.get("id") else None
            card["suggestions"] = [{
                "label": f"Change to {best.procedure}",
                "uuid": hashlib.sha1(f"{oid}|sugg".encode()).hexdigest(),
                "actions": [{"type": "update", "description": f"Change order to {best.procedure}", "resource": updated}],
            }]
            card["selectionBehavior"] = "at-most-one"
        cards.append(card)
    return cards


@router.post("/cds-services/{service_id}")
async def invoke(service_id: str, request: Request):
    if service_id not in {s["id"] for s in SERVICES}:
        raise HTTPException(404, "Unknown service")
    body = await request.json()
    base = PUBLIC_URL or str(request.base_url).rstrip("/")
    cards = await run_in_threadpool(_cards, body, base)
    return {"cards": cards}
