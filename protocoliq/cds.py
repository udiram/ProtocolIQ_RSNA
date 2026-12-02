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

import hashlib
import ipaddress
import os
import socket
from collections.abc import Iterator
from urllib.parse import urlsplit

import httpx
from fastapi import APIRouter, HTTPException, Request
from fastapi.concurrency import run_in_threadpool

from protocoliq import config
from protocoliq.engine.contrast_rules import (
    contrast_agent_for,
    evaluate_contrast,
    exam_kind,
    exam_regions,
    is_ct,
    normalize_exam,
    order_covers,
)
from protocoliq.fhir.patient_summary import CREATININE_LOINC, EGFR_LOINC, build_patient_summary, order_from_fhir
from protocoliq.kb.acr import AcrProcedure, AcrVariant
from protocoliq.kb.search import search_acr_scored, tokenize
from protocoliq.models import ImagingOrder, PatientSummary, age_years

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


def _public_https(url: str) -> bool:
    """The hook names the EHR's FHIR server, and we call it back. Only call public http(s) hosts: never
    this machine or a private network, whatever the request says."""
    try:
        parts = urlsplit(url)
        if parts.scheme not in ("http", "https") or not parts.hostname:
            return False
        for info in socket.getaddrinfo(parts.hostname, None):
            ip = ipaddress.ip_address(info[4][0])
            if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved or ip.is_multicast:
                return False
        return True
    except (ValueError, OSError):
        return False


class HookSource:
    """read/search over the hook's prefetch, falling back to the EHR's FHIR server if given."""

    MAP = {"Patient": "patient", "Condition": "conditions", "AllergyIntolerance": "allergies",
           "MedicationRequest": "medications", "Observation": "labs"}

    def __init__(self, body: dict):
        self.prefetch = body.get("prefetch") or {}
        self.server = (body.get("fhirServer") or "").rstrip("/")
        if self.server and not _public_https(self.server):
            self.server = ""  # prefetch only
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


def _phases(exam: str) -> str:
    t = exam.lower()
    return "both" if ("without and with" in t or "with and without" in t) else "without" if "without" in t else "with"


def _sim(a: str, b: str) -> float:
    """How well an order's wording matches an ACR row. CT vs CTA vs CTU, with / without / both, and the body
    regions covered must all agree: "CT abdomen" is not the row "CT abdomen and pelvis"."""
    a, b = normalize_exam(a), normalize_exam(b)  # order shorthand ("W/ O", "CT ANGIO") -> ACR wording
    if exam_kind(a) != exam_kind(b) or _phases(a) != _phases(b) or exam_regions(a) != exam_regions(b):
        return 0.0
    ta, tb = set(tokenize(a)), set(tokenize(b))
    if not ta or not tb:
        return 0.0
    return len(ta & tb) / len(ta | tb)


NEAR_TIE = 0.8  # scenarios scoring within this share of the best match are treated as equally likely


def _ordered_row(order_text: str, variant: AcrVariant) -> AcrProcedure | None:
    ct_rows = [r for r in variant.procedures if is_ct(r.procedure)]
    row = max(ct_rows, key=lambda r: _sim(order_text, r.procedure), default=None)
    return row if row and _sim(order_text, row.procedure) >= 0.45 else None


def quick_assessment(order: ImagingOrder, patient: PatientSummary) -> dict:
    """The answer the hook gives in a fraction of a second: rating tables and contrast rules, no model.

    Keyword search cannot always tell one ACR scenario from its neighbour ("acute head trauma" versus "head
    trauma with suspected arterial injury"), and the same exam can be rated 9 in one and 5 in the other. So the
    scenarios that score close to the best one are all read: when they disagree on whether the ordered exam is
    appropriate, the card says the rating depends on the scenario and proposes nothing. It only advises a
    change when every close scenario points the same way."""
    age = age_years(patient.birth_date, config.today())
    found = search_acr_scored(f"{order.text}. {order.reason or ''}", k=6, pediatric=age is not None and age < 18)
    variant: AcrVariant | None = found[0][0] if found else None
    ordered: AcrProcedure | None = None
    best: AcrProcedure | None = None
    spread: tuple[int, int] | None = None
    if variant:
        ordered = _ordered_row(order.text, variant)
        ct_rows = [r for r in variant.procedures if is_ct(r.procedure)]
        best = max((r for r in ct_rows if r.rating is not None), key=lambda r: r.rating or 0, default=None)
        near = [v for v, score in found if score >= NEAR_TIE * found[0][1]]
        rated = [r.rating for r in (_ordered_row(order.text, v) for v in near) if r and r.rating is not None]
        top = ordered.rating if ordered and ordered.rating is not None else None
        if rated and max(rated) >= 7 and (min(rated) <= 6 or top is None):
            spread = (min(rated), max(rated))
    contrast = evaluate_contrast(patient, contrast_agent_for(order.text), priority=order.priority)
    # the better-rated exam may need IV contrast when the order did not: check the patient against that too
    contrast_best = evaluate_contrast(patient, contrast_agent_for(best.procedure), priority=order.priority) if best and not spread else None
    return {"variant": variant, "ordered": ordered, "best": best, "contrast": contrast, "contrast_best": contrast_best, "spread": spread}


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
        order = o.model_copy(update={"order_id": oid, "patient_id": ext_id, "authored": config.today()})
        if not internal:  # an external EHR's link must open a real order here
            server.upsert_order(order)
        a = quick_assessment(order, summary)
        v, ordered, best, contrast, spread = a["variant"], a["ordered"], a["best"], a["contrast"], a["spread"]

        lines, indicator = [], "info"
        covered = bool(best and order_covers(order.text, best.procedure))  # the order already includes the best-rated exam
        worth = bool(best and (best.rating or 0) >= 7)  # only an exam ACR calls "usually appropriate" is worth proposing
        if v and spread:  # close scenarios disagree: say so, advise nothing
            lo, hi = spread
            summary_line = (f"ACR rates this exam {lo}/9 to {hi}/9 depending on the exact scenario ({v.topic}). "
                            "ProtocolIQ matches the scenario when the order is signed.")
        elif v and best and not ordered and covered:
            summary_line = f"This order includes {best.procedure}, which ACR rates {best.rating}/9 for this scenario."
        elif v and ordered and best and worth and not covered and (best.rating or 0) > (ordered.rating or 0) and (ordered.rating or 0) <= 6:
            indicator = "warning"
            summary_line = f"ACR rates this {ordered.rating}/9. Consider {best.procedure} ({best.rating}/9)."
        elif v and best and worth and not ordered:
            summary_line = f"Not rated for this scenario. Consider {best.procedure} ({best.rating}/9)."
        elif v and not ordered:
            summary_line = "ACR does not rate this exam for the closest scenario. ProtocolIQ matches the scenario when the order is signed."
        elif v and ordered:
            summary_line = f"ACR rates this {ordered.rating}/9 ({ordered.category.lower()})."
        else:
            summary_line = "No matching ACR scenario; open ProtocolIQ for a protocol proposal."
        if v and spread:
            lines.append(f"**ACR topic:** {v.topic}. Several of its scenarios fit this wording, and they rate the exam differently.")
        elif v:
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
        # Suggesting a contrast exam for a patient who should not simply get contrast: say so on the card.
        suggests_change = bool(best and worth and not spread and ordered is not best and (not ordered or (best.rating or 0) > (ordered.rating or 0))
                               and not order_covers(order.text, best.procedure))
        cb = a["contrast_best"]
        if suggests_change and cb and contrast.decision == "not_needed" and cb.decision in ("high_risk", "precautions", "needs_data"):
            note = {"high_risk": "which is high risk for this patient", "precautions": "which needs precautions for this patient",
                    "needs_data": "which needs a current eGFR first"}[cb.decision]
            indicator = "critical" if cb.decision == "high_risk" else "warning"
            if cb.decision == "high_risk":  # do not say "consider" about an exam that is high risk for this patient
                base = f"ACR rates this {ordered.rating}/9" if ordered and ordered.rating is not None else "Not rated for this scenario"
                summary_line = (f"{base}. {best.procedure} is rated {best.rating}/9 but uses IV contrast, "
                                "which is high risk for this patient.")
            else:
                summary_line = f"{summary_line} It uses IV contrast, {note}."
            lines.append(f"**If changed to {best.procedure} (ACR Manual on Contrast Media):**")
            lines += [f"- {h.message}" + (f" _({h.source})_" if h.source else "") for h in cb.hits if h.severity != "info"]
        lines.append("Open ProtocolIQ for the UW/GE protocol, scan phases and settings, each with its source.")

        card = {
            "uuid": hashlib.sha1(f"{oid}|{summary_line}".encode()).hexdigest(),
            "summary": summary_line if len(summary_line) <= 140 else summary_line[:139].rsplit(" ", 1)[0] + "…",
            "extension": {"protocoliq": {"summary": summary_line}},  # `summary` is capped at 140 characters by the spec
            "detail": "\n".join(lines),
            "indicator": indicator,
            "source": {"label": "ProtocolIQ · ACR Appropriateness Criteria + ACR Manual on Contrast Media",
                       "url": "https://www.acr.org/Clinical-Resources/Clinical-Tools-and-Reference/Appropriateness-Criteria"},
            "links": [] if internal else [{"label": "Open the cited protocol in ProtocolIQ", "url": f"{base_url}/#/order/{oid}", "type": "absolute"}],
        }
        if suggests_change:
            updated = {**d, "code": {**(d.get("code") or {}), "text": best.procedure}}
            updated.pop("id", None) if not d.get("id") else None
            card["suggestions"] = [{
                "label": f"Change to {best.procedure}",
                "uuid": hashlib.sha1(f"{oid}|sugg".encode()).hexdigest(),
                # CDS Hooks 2.0: the change stays available, but it is not the recommended action when the
                # better-rated exam needs contrast that is high risk for this patient
                "isRecommended": not (cb is not None and contrast.decision == "not_needed" and cb.decision == "high_risk"),
                "actions": [{"type": "update", "description": f"Change order to {best.procedure}", "resource": updated}],
            }]
            card["selectionBehavior"] = "at-most-one"
        cards.append(card)
    return cards


@router.post("/cds-services/{service_id}")
async def invoke(service_id: str, request: Request):
    if service_id not in {s["id"] for s in SERVICES}:
        raise HTTPException(404, "Unknown service")
    try:
        body = await request.json()
    except ValueError as e:
        raise HTTPException(400, "The request body is not valid JSON") from e
    if not isinstance(body, dict):
        raise HTTPException(400, "The request body must be a JSON object")
    base = PUBLIC_URL or str(request.base_url).rstrip("/")
    cards = await run_in_threadpool(_cards, body, base)
    return {"cards": cards}
