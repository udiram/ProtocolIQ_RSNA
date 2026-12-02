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
import hmac
import ipaddress
import os
import re
import socket
from collections.abc import Iterator
from functools import lru_cache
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
from protocoliq.kb.search import _acr_index, _applies, exam_words, search_acr_scored, tokenize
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
        self.missing: set[str] = set()
        pre = body.get("prefetch")
        self.prefetch = pre if isinstance(pre, dict) else {}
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
        if isinstance(pre, dict) and pre.get("resourceType") == resource:
            return pre
        return self._remote(f"{resource}/{rid}") or {"resourceType": resource, "id": rid}

    def search(self, resource: str, params: dict | None = None, max_pages: int = 1) -> Iterator[dict]:
        """Entries of the prefetched bundle, or of a search on the EHR's server. A bundle that was not sent (and
        cannot be fetched) or is not a bundle is remembered in `missing`: the card then says that part of the
        record was not received, instead of reading it as "none on record"."""
        key = self.MAP.get(resource)
        bundle = self.prefetch.get(key) if key in self.prefetch else self._remote(resource, params)
        if not isinstance(bundle, dict) or bundle.get("resourceType") != "Bundle":
            if key:  # only the parts of the record this service asks for in its prefetch
                self.missing.add(resource)
            return
        entries = bundle.get("entry")
        for e in entries if isinstance(entries, list) else []:
            res = e.get("resource") if isinstance(e, dict) else None
            if isinstance(res, dict) and res.get("resourceType") == resource:
                yield res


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
USUALLY_APPROPRIATE = 7

# Words that say nothing about which scenario an order belongs to. A scenario must share at least one word with
# the indication that is NOT one of these, so "pain" alone, or the name of the body region alone, matches nothing.
_GENERIC = frozenset("""pain suspected suspect acute chronic initial imaging patient history evaluate evaluation eval
    rule out r o possible new onset symptoms symptom unknown cause concern question please assess assessment
    followup follow up known status post exam scan contrast intravenous protocol study child adult years age older
    left right lower upper bilateral abdomen pelvis chest head neck brain spine thorax body""".split())
# What a scenario may assume about the patient, and what an order or record must say before that scenario is
# allowed. A scenario about a pregnant patient, or about an injury, is never the default reading of an order
# that mentions neither. (A scenario that says "without trauma" does not assume trauma.)
_NO_TRAUMA = re.compile(r"\b(without|no|non|not due to)[\s-]*(antecedent\s+)?traum\w*|\b(non|a)traumatic", re.I)
_CONTEXTS: list[tuple[str, re.Pattern, re.Pattern]] = [
    ("pregnancy", re.compile(r"pregnan|postpartum|gestation", re.I), re.compile(r"pregnan|postpartum|gestation|gravid", re.I)),
    ("trauma", re.compile(r"traum|penetrating|blunt|injur", re.I),
     re.compile(r"traum|injur|\bfall\b|\bfell\b|collision|crash|\bmv[ac]\b|accident|stab|gunshot|\bgsw\b|assault|struck|strike|\bhit\b", re.I)),
]


# "Not pregnant", "no history of trauma", "denies fever": what an order rules out is not part of its indication.
# The clause after a negation cue is dropped up to the next punctuation mark, as are "nontraumatic"-style words.
_NEGATED = re.compile(r"\b(?:no|not|non|without|denies|denied|negative\s+for|never|neg)\b[^.;,:()]*|\b(?:non|a)-?traumatic\b", re.I)


def affirmed(text: str | None) -> str:
    """The order's wording with everything it negates removed."""
    return re.sub(r"\s+", " ", _NEGATED.sub(" ", text or "")).strip(" .;,")


def _anatomy_fits(order_text: str, variant: AcrVariant) -> bool:
    """The scenario must rate a CT of the anatomy that was ordered: a head CT is never read against a knee scenario."""
    rows = [r for r in variant.procedures if is_ct(r.procedure)]
    regions = exam_regions(order_text)
    if regions:
        return any(exam_regions(r.procedure) & regions for r in rows)
    named = set(tokenize(variant.search_text())) | {w for r in rows for w in tokenize(normalize_exam(r.procedure))}
    return bool(exam_words(order_text) & named)


def _context_fits(variant: AcrVariant, said: str) -> bool:
    text = _NO_TRAUMA.sub(" ", variant.search_text())
    return all(not assumes.search(text) or stated.search(said) for _name, assumes, stated in _CONTEXTS)


@lru_cache(maxsize=1)
def _commonness() -> dict[str, float]:
    """For each word, the share of ACR scenarios that use it."""
    from protocoliq.kb.search import _acr_index

    vs, _ = _acr_index()
    seen: dict[str, int] = {}
    for v in vs:
        for w in set(tokenize(v.search_text())):
            seen[w] = seen.get(w, 0) + 1
    return {w: n / len(vs) for w, n in seen.items()}


def _support(reason: str, variant: AcrVariant, regions: frozenset[str]) -> float:
    """How much of the indication the scenario shares, counting only words that tell scenarios apart.

    A word that about one scenario in a hundred uses ("hematuria", "appendicitis") counts 1; a word up to one in
    twenty use ("mass", "injury") counts a half; anything more common ("after", "history") counts nothing,
    because sharing it says nothing about which scenario this is. The one exception is a broad word that is in
    the topic's own title for the ordered body region: "trauma" for a head CT does identify "Head Trauma".
    A scenario needs a total of 1."""
    share = _commonness()
    title = set(tokenize(variant.topic))
    in_region = bool(regions & exam_regions(variant.topic))
    total = 0.0
    for w in (set(tokenize(reason)) - _GENERIC) & set(tokenize(variant.search_text())):
        sh = share.get(w, 0.0)
        total += 1.0 if sh <= 0.015 or (in_region and w in title and sh <= 0.2) else 0.5 if sh <= 0.05 else 0.0
    return total


def _topic_fits(reason: str, variant: AcrVariant, regions: frozenset[str]) -> bool:
    """The indication must be about what the TOPIC is about, not only share a word with one scenario's text:
    "restaging after chemotherapy" for a lymphoma is not the liver-cancer topic because that topic also restages.
    Either a distinctive word of the topic's title is in the indication, or a broad one is and the title names
    the ordered body region ("Head Trauma" for a head CT after a fall)."""
    share = _commonness()
    shared = (set(tokenize(variant.topic)) - _GENERIC) & set(tokenize(reason))
    if any(share.get(w, 0.0) <= 0.05 for w in shared):
        return True
    return bool(regions & exam_regions(variant.topic)) and any(share.get(w, 0.0) <= 0.2 for w in shared)


def _ordered_row(order_text: str, variant: AcrVariant) -> AcrProcedure | None:
    ct_rows = [r for r in variant.procedures if is_ct(r.procedure)]
    row = max(ct_rows, key=lambda r: _sim(order_text, r.procedure), default=None)
    return row if row and _sim(order_text, row.procedure) >= 0.45 else None


def match_scenarios(order: ImagingOrder, patient: PatientSummary) -> tuple[list[tuple[AcrVariant, float]], str | None]:
    """ACR scenarios this order can honestly be read against, best first, or the reason there are none.

    The fast matcher is keyword search, so it only answers when the order leaves little to guess:
      * the indication is searched on its own (the exam's words used to drown it: every "abdomen and pelvis"
        order looked like the topic with those words in its title);
      * a scenario must rate a CT of the ordered anatomy, share an informative word with the indication, and not
        assume a context (pregnancy, trauma) the order and the record do not state;
      * the rating tables loaded here are the adult ones, so a patient under 18 gets no rating at all.
    Anything else returns no scenario and a reason, and the card advises nothing. The full proposal, where a
    model reads the scenarios, is the place for the hard cases."""
    age = age_years(patient.birth_date, config.today())
    reason = affirmed(order.reason)  # what the order says is the case, not what it rules out
    if age is not None and age < 18:
        return [], "pediatric"
    if not exam_regions(order.text) and not exam_words(order.text):
        return [], "no_region"
    if not set(tokenize(reason)) - _GENERIC:
        return [], "no_indication"
    regions = exam_regions(order.text)
    said = " ".join([reason, order.text, *(c.display for c in patient.conditions)])
    query = f"{reason}. {' '.join(sorted(exam_regions(order.text)))}"
    found = [(v, score) for v, score in search_acr_scored(query, k=40)
             if _anatomy_fits(order.text, v) and _context_fits(v, said) and _topic_fits(reason, v, regions)
             and _support(reason, v, regions) >= 1]
    return (found[:6], None) if found else ([], "no_match")


def _stem(word: str) -> str:
    """'reached' and 'reaches', 'hours' and 'hour' are the same word for this purpose."""
    for suffix in ("ing", "ed", "es", "s"):
        if word.endswith(suffix) and len(word) - len(suffix) >= 4:
            return word[: -len(suffix)]
    return word


def _content(text: str) -> set[str]:
    return {_stem(w) for w in set(tokenize(text)) - _GENERIC}


STATED = 0.5  # share of a scenario's distinguishing facts the order must state before a sibling is set aside


def scenarios_in_play(top: AcrVariant, order: ImagingOrder, patient: PatientSummary) -> list[AcrVariant]:
    """The other scenarios of the same ACR topic that this order does not let us set aside.

    A topic's scenarios differ by a qualifier: gross or microscopic hematuria, with or without fever and
    leukocytosis, high or low pretest probability. Search picks whichever shares most words with the order, and
    that scenario's qualifier is then asserted even when the order never stated it ("painless hematuria" became
    "gross hematuria"). So a sibling is set aside only when the order states at least half of what the chosen
    scenario says and that sibling does not. Otherwise both stay in play: the card names neither as "the"
    scenario, reports the rating across all of them, and offers a change only if they all agree on it."""
    reason = affirmed(order.reason)
    said = " ".join([reason, order.text, *(c.display for c in patient.conditions)])
    stated = _content(reason)
    mine = _content(top.text) - _content(top.topic)  # the topic's own words are shared by every scenario in it
    out = []
    for v in _acr_index()[0]:
        if v.topic_id != top.topic_id or v.id == top.id or not _applies(v.text, False):
            continue
        if not (_anatomy_fits(order.text, v) and _context_fits(v, said)):
            continue
        apart = mine - _content(v.text)  # what the chosen scenario asserts and this sibling does not
        if not apart or len(apart & stated) < max(1.0, STATED * len(apart)):
            out.append(v)
    return out


def quick_assessment(order: ImagingOrder, patient: PatientSummary) -> dict:
    """The answer the hook gives in a fraction of a second: rating tables and contrast rules, no model.

    Keyword search cannot always tell one ACR scenario from its neighbour ("acute head trauma" versus "head
    trauma with suspected arterial injury"), and the same exam can be rated 9 in one and 5 in the other. So the
    scenarios that score close to the best one are all read: when they disagree on whether the ordered exam is
    appropriate, the card says the rating depends on the scenario and proposes nothing. It only advises a
    change when every close scenario points the same way. With no confident scenario at all (match_scenarios)
    it gives no rating and no advice, only the contrast check."""
    found, why = match_scenarios(order, patient)
    variant: AcrVariant | None = found[0][0] if found else None
    ordered: AcrProcedure | None = None
    best: AcrProcedure | None = None
    spread: tuple[int, int] | None = None
    agree = False
    near: list[AcrVariant] = []
    if variant:
        ordered = _ordered_row(order.text, variant)
        ct_rows = [r for r in variant.procedures if is_ct(r.procedure)]
        best = max((r for r in ct_rows if r.rating is not None), key=lambda r: r.rating or 0, default=None)
        near = [v for v, score in found if score >= NEAR_TIE * found[0][1]]
        # ... and the scenarios of the same topic whose qualifier the order never stated one way or the other
        near += [v for v in scenarios_in_play(variant, order, patient) if v.id not in {x.id for x in near}]
        rated = [r.rating for r in (_ordered_row(order.text, v) for v in near) if r and r.rating is not None]
        top = ordered.rating if ordered and ordered.rating is not None else None
        # the close scenarios rate the ordered exam differently (or only some of them rate it): no single rating
        if rated and (len(set(rated)) > 1 or top is None or len(rated) < len(near)):
            spread = (min(rated), max(rated))
        # a change is only worth one click when every close scenario also calls that exam usually appropriate
        agree = bool(best) and all(
            any(r.procedure == best.procedure and (r.rating or 0) >= USUALLY_APPROPRIATE for r in v.procedures) for v in near)
    contrast = evaluate_contrast(patient, contrast_agent_for(order.text), priority=order.priority)
    # the better-rated exam may need IV contrast when the order did not: check the patient against that too
    contrast_best = evaluate_contrast(patient, contrast_agent_for(best.procedure), priority=order.priority) if best and not spread else None
    return {"variant": variant, "ordered": ordered, "best": best, "contrast": contrast, "contrast_best": contrast_best,
            "spread": spread, "agree": agree, "why": why, "near": near if variant else []}


# What the card says when it gives no rating. It never guesses, and it says what would let it answer.
NO_RATING = {
    "pediatric": "Patient is under 18: the adult ACR ratings loaded here do not apply, so no rating is shown.",
    "no_region": "The order does not name a body region, so it cannot be checked against ACR ratings. Add the region.",
    "no_indication": "The reason for exam is too general to match an ACR scenario. Add the clinical question.",
    "no_match": "No ACR scenario clearly matches this indication, so no rating is shown.",
}


# ---------------------------------------------------------------- cards


def _ext_patient_id(body: dict, patient_id: str) -> str:
    origin = (body.get("fhirServer") or "ehr").encode()
    return "ext-" + hashlib.sha1(origin + b"|" + patient_id.encode()).hexdigest()[:12]


def _cards(body: dict, base_url: str, persist: bool = False) -> list[dict]:
    """The cards for one hook call. Reading only, unless `persist`: an order from another EHR is put on the
    worklist only by a signed order from a caller that holds the ingestion token (see `invoke`)."""
    from protocoliq import server  # the app's stores; imported lazily (server imports this module)

    ctx = body.get("context") or {}
    patient_id = ctx.get("patientId") or ""
    bundle = ctx.get("draftOrders") or {}
    entries = bundle.get("entry") if isinstance(bundle, dict) else None
    drafts = [e["resource"] for e in (entries if isinstance(entries, list) else [])
              if isinstance(e, dict) and isinstance(e.get("resource"), dict) and e["resource"].get("resourceType") == "ServiceRequest"]
    drafts = [d for d in drafts if is_ct(order_from_fhir({**d, "id": d.get("id") or "draft"}).text)]
    if not drafts or not isinstance(patient_id, str) or not patient_id:
        return []

    internal = (body.get("fhirServer") or "").rstrip("/") == server.FHIR_BASE_URL.rstrip("/")
    if internal:  # our own EHR shell: the patient lives on the SIIM server we already read
        summary = server.get_patient(patient_id)
        ext_id = patient_id
    else:
        source = HookSource(body)
        summary = build_patient_summary(source, patient_id)
        ext_id = _ext_patient_id(body, patient_id)
        summary = summary.model_copy(update={"patient_id": ext_id})
        not_received = sorted(source.missing - {"ImagingStudy"})
        if persist:
            server.put_external_patient(summary)

    if internal:
        not_received = []
    cards = []
    for d in drafts:
        o = order_from_fhir({**d, "id": d.get("id") or "draft", "subject": {"reference": f"Patient/{ext_id}"}})
        oid = "ehr-" + hashlib.sha1(f"{ext_id}|{o.text}|{o.reason}".encode()).hexdigest()[:10]
        order = o.model_copy(update={"order_id": oid, "patient_id": ext_id, "authored": config.today()})
        if persist and not internal:  # the same order signed twice has the same id: it is replaced, not added again
            server.upsert_order(order)
        a = quick_assessment(order, summary)
        v, ordered, best, contrast, spread = a["variant"], a["ordered"], a["best"], a["contrast"], a["spread"]

        lines, indicator = [], "info"
        covered = bool(best and order_covers(order.text, best.procedure))  # the order already includes the best-rated exam
        # only an exam ACR calls "usually appropriate" is worth proposing, and only when every scenario that fits
        # this wording agrees on it: otherwise the card states what it knows and advises nothing
        worth = bool(best and (best.rating or 0) >= USUALLY_APPROPRIATE and a["agree"])
        several = len(a["near"]) > 1  # the wording fits more than one scenario: none of them is named as "the" one
        topics = "; ".join(dict.fromkeys(x.topic for x in a["near"]))
        if v and spread:  # close scenarios disagree: say so, advise nothing
            lo, hi = spread
            summary_line = ((f"ACR rates this exam {lo}/9 to {hi}/9" if lo != hi else f"ACR rates this exam {lo}/9 in some of the scenarios this wording fits and not in others,")
                            + f" depending on the exact scenario ({topics}). The full proposal picks the scenario.")
        elif v and best and not ordered and covered and not several:
            summary_line = f"This order includes {best.procedure}, which ACR rates {best.rating}/9 for this scenario."
        elif v and ordered and best and worth and not covered and (best.rating or 0) > (ordered.rating or 0) and (ordered.rating or 0) <= 6:
            indicator = "warning"
            summary_line = f"ACR rates this {ordered.rating}/9. Consider {best.procedure} ({best.rating}/9)."
        elif v and best and worth and not ordered:
            summary_line = f"Not rated for this scenario. Consider {best.procedure} ({best.rating}/9)."
        elif v and not ordered and several:
            summary_line = f"{len(a['near'])} ACR scenarios fit this wording ({topics}), so no rating is shown. The full proposal picks the scenario."
        elif v and not ordered:
            summary_line = "ACR does not rate this exam for the closest scenario. ProtocolIQ matches the scenario when the order is signed."
        elif v and ordered and several:  # the same rating in every scenario that fits: say that, name none of them
            summary_line = f"ACR rates this {ordered.rating}/9 ({ordered.category.lower()}) in each of the {len(a['near'])} scenarios this wording fits."
        elif v and ordered:
            summary_line = f"ACR rates this {ordered.rating}/9 ({ordered.category.lower()})."
        else:
            summary_line = NO_RATING.get(a["why"] or "no_match", NO_RATING["no_match"])
        if v and spread:
            lines.append(f"**ACR topic:** {topics}. Several scenarios fit this wording, and they rate the exam differently.")
        elif v and several:  # e.g. pulmonary embolism with no pretest probability given: do not claim "high probability"
            lines.append(f"**ACR topic:** {topics}. {len(a['near'])} scenarios fit this wording; the order does not say which applies.")
        if v and several:  # show what would settle it, as possibilities, never as findings
            lines.append("**The order does not say which of these applies:**")
            many_topics = len({x.topic for x in a["near"]}) > 1
            lines += [f"- {x.topic + ', ' if many_topics else ''}variant {x.number}: {x.text}" for x in a["near"][:4]]
            if len(a["near"]) > 4:
                lines.append(f"- and {len(a['near']) - 4} more")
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
        suggests_change = bool(best and worth and a["agree"] and not spread and ordered is not best and (not ordered or (best.rating or 0) > (ordered.rating or 0))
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
        gaps = [*not_received, *(t for t in summary.unreadable if t not in not_received)]
        if gaps:  # never read "not sent" or "unreadable" as "none on record"
            lines.append("**Not received or not readable in this request:** " + ", ".join(gaps)
                         + ". The checks above cover only the record that was sent.")
        lines.append("Open ProtocolIQ for the UW/GE protocol, scan phases and settings, each with its source." if internal or persist
                     else "This is a preview: nothing was saved. The radiologist's full, cited proposal is made in ProtocolIQ once the order is signed.")

        card = {
            "uuid": hashlib.sha1(f"{oid}|{summary_line}".encode()).hexdigest(),
            "summary": summary_line if len(summary_line) <= 140 else summary_line[:139].rsplit(" ", 1)[0] + "…",
            "extension": {"protocoliq": {"summary": summary_line}},  # `summary` is capped at 140 characters by the spec
            "detail": "\n".join(lines),
            "indicator": indicator,
            "source": {"label": "ProtocolIQ · ACR Appropriateness Criteria + ACR Manual on Contrast Media",
                       "url": "https://www.acr.org/Clinical-Resources/Clinical-Tools-and-Reference/Appropriateness-Criteria"},
            # a link to an order only when that order exists here; a preview links to the public overview instead
            "links": [] if internal else [{"label": "Open the cited protocol in ProtocolIQ", "url": f"{base_url}/#/order/{oid}", "type": "absolute"}] if persist
            else [{"label": "How ProtocolIQ works", "url": f"{base_url}/#/about", "type": "absolute"}],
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
    # order-select is a preview and never writes. order-sign may put the order on the worklist, but only for a
    # caller that presents the ingestion token: this endpoint is public, and nobody outside may add work to it.
    persist = service_id == "protocoliq-order-sign" and _trusted(request)
    try:
        cards = await run_in_threadpool(_cards, body, base, persist)
    except Exception as e:  # noqa: BLE001 - a malformed request must not become a 500, nor a card that guesses
        print(f"cds: could not read the request ({e.__class__.__name__}: {str(e)[:160]})")
        cards = [{
            "uuid": hashlib.sha1(f"unreadable|{service_id}".encode()).hexdigest(),
            "summary": "ProtocolIQ could not read the patient data sent with this order, so nothing was checked.",
            "detail": "No appropriateness rating and no contrast check were made. Review kidney function and allergies yourself.",
            "indicator": "warning",
            "source": {"label": "ProtocolIQ"},
        }]
    return {"cards": cards}


INGEST_TOKEN = os.environ.get("CDS_INGEST_TOKEN", "")


def _trusted(request: Request) -> bool:
    """True for an EHR that holds the shared ingestion token (Authorization: Bearer ...). With no token
    configured, nothing outside can add to the worklist at all."""
    sent = request.headers.get("authorization", "")
    return bool(INGEST_TOKEN) and sent.startswith("Bearer ") and hmac.compare_digest(sent[7:].strip(), INGEST_TOKEN)
