"""Order + patient record -> cited Recommendation, in three parts.

  1. Right exam?          ACR Appropriateness Criteria rating tables
  2. Contrast?            ACR Manual on Contrast Media (fixed rules, engine.contrast_rules)
  3. Which protocol?      UW/GE CT protocol manual

Division of labour:
  * BM25 retrieval picks candidate ACR variants and UW protocols;
  * fixed rules decide contrast - the model only sees the result;
  * the language model *chooses* among candidate passages and copies a verbatim quote for each choice;
  * every number shown (ACR rating, GE protocol #, page) comes from the parsed sources;
  * engine.validate marks any field whose quote is not in its cited passage as unsupported.
"""

from __future__ import annotations

import datetime as dt
import hashlib
import json
import re
import time
from collections.abc import Callable
from typing import Any

from pydantic import BaseModel

from protocoliq import config, llm
from protocoliq.config import DATA_DIR
from protocoliq.engine.contrast_rules import (
    contrast_agent_for,
    evaluate_contrast,
    exam_regions,
    is_ct,
    normalize_exam,
    order_covers,
    same_exam,
)
from protocoliq.engine.validate import validate_recommendation
from protocoliq.kb.acr import AcrVariant, to_passages
from protocoliq.kb.contrast_manual import load_rule_passages
from protocoliq.kb.search import exam_words, for_weight, search_acr, search_uw, with_siblings
from protocoliq.kb.uw_manual import UwProtocol, instructions_passage, protocol_passages
from protocoliq.models import (
    AcrRow,
    CitedField,
    ImagingOrder,
    Passage,
    PatientSummary,
    Phase,
    ProtocolRef,
    Recommendation,
    age_years,
)

PROMPT_VERSION = "11-covered-orders"
N_PROTOCOLS = 3
UW_PAGES_PER_PROTOCOL = 3
EFFORT = "low"
CACHE_DIR = DATA_DIR / "rec_cache"
FALLBACK_DIR = DATA_DIR / "rec_fallback"  # one saved proposal per demo order, used only when the model cannot be reached

USUALLY_APPROPRIATE = 7  # ACR: 7-9 usually appropriate, 4-6 may be appropriate, 1-3 usually not appropriate

Emit = Callable[[str, dict], None]

SYSTEM = """You are a CT protocoling assistant. ProtocolIQ covers CT only: every exam you recommend must be a CT exam. A radiologist reviews and approves everything you propose.

You receive one CT order, a patient summary, an IV iodinated contrast decision already made by fixed rules from the ACR Manual on Contrast Media, and candidate source passages: ACR Appropriateness Criteria rating rows for CT exams and pages of the UW/GE CT protocol manual.

Choose; do not invent.
1. Right exam: pick the single ACR variant (clinical scenario) that best matches the indication and the patient. In that variant, pick the CT row that matches the exam as ordered (empty passage_id if it is not listed) and the CT row you recommend: normally the highest-rated CT exam. If the contrast decision is "high_risk", keep the best-rated CT unless a non-contrast CT is also usually appropriate; either way say that prophylaxis or a non-contrast CT must be weighed.
If no ACR variant fits the indication, leave the three ACR picks empty and say so.
2. Protocol: always pick a UW protocol - for the recommended CT exam, or for the exam as ordered when no ACR variant fits. It must fit the indication. Size versions: the UW manual makes the Dual Energy version the default for patients under 250 lbs and uses the Over 250 lbs version for heavier patients; the candidates already list the version that fits the patient's recorded weight, so keep it. Prefer a disease-specific protocol (for example pancreas, HCC, kidney tumor, urothelial, active bleeder, cancer follow-up, flank pain, CTPA, TAVR, coronary, stroke) over the routine protocol when the indication matches it.
3. From that protocol's pages, list the scan phases in order with the delay in seconds after the start of injection when the text gives one (null if not given, e.g. non-contrast or bolus-tracked without a fixed delay), and 3 to 6 key technique settings (for example oral contrast, IV contrast agent and rate, bolus tracking, scan range, slice thickness) as short label/value pairs.

Citations: every passage_id must be one of the ids given. Every quote must be copied character-for-character from that passage: one short span of 8 to 200 characters, no paraphrase, no ellipses, no joining of separate lines. The one exception: when a value is printed directly under its heading (for example "Oral Contrast" with "None" on the next line), quote the heading and the value together as they appear, never the value or the heading alone. If you cannot find a supporting span, leave passage_id and quote empty.

Rationale: 2 to 4 plain sentences a radiologist can scan."""


def _pick() -> dict:
    return {
        "type": "object",
        "properties": {"passage_id": {"type": "string"}, "quote": {"type": "string"}},
        "required": ["passage_id", "quote"],
        "additionalProperties": False,
    }


SCHEMA = {
    "type": "object",
    "properties": {
        "acr_variant_id": {"type": "string"},
        "acr_variant": _pick(),
        "ordered_exam": _pick(),
        "recommended_exam": _pick(),
        "uw_protocol_id": {"type": "string"},
        "uw_protocol": _pick(),
        "phases": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "name": {"type": "string"},
                    "delay_seconds": {"anyOf": [{"type": "number"}, {"type": "null"}]},
                    "coverage": {"type": "string"},
                },
                "required": ["name", "delay_seconds", "coverage"],
                "additionalProperties": False,
            },
        },
        "phases_source": _pick(),
        "settings": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "label": {"type": "string"},
                    "value": {"type": "string"},
                    "passage_id": {"type": "string"},
                    "quote": {"type": "string"},
                },
                "required": ["label", "value", "passage_id", "quote"],
                "additionalProperties": False,
            },
        },
        "rationale": {"type": "string"},
    },
    "required": [
        "acr_variant_id", "acr_variant", "ordered_exam", "recommended_exam", "uw_protocol_id",
        "uw_protocol", "phases", "phases_source", "settings", "rationale",
    ],
    "additionalProperties": False,
}


class Pick(BaseModel):
    passage_id: str
    quote: str


class DraftPhase(BaseModel):
    name: str
    delay_seconds: float | None
    coverage: str


class DraftSetting(BaseModel):
    label: str
    value: str
    passage_id: str
    quote: str


class LlmDraft(BaseModel):
    acr_variant_id: str
    acr_variant: Pick
    ordered_exam: Pick
    recommended_exam: Pick
    uw_protocol_id: str
    uw_protocol: Pick
    phases: list[DraftPhase]
    phases_source: Pick
    settings: list[DraftSetting]
    rationale: str


class Candidates(BaseModel):
    acr: list[dict]  # {id, topic, variant}
    uw: list[ProtocolRef]


class RecommendationResult(BaseModel):
    recommendation: Recommendation
    passages: dict[str, Passage]
    candidates: Candidates
    model: str
    usage: dict
    elapsed_ms: int
    cached: bool = False
    created_at: str
    fallback_reason: str | None = None  # set when this is a saved proposal shown because the live run failed


# ---------------------------------------------------------------- candidates


def _ref(p: UwProtocol) -> ProtocolRef:
    return ProtocolRef(id=p.id, name=p.name, ge_numbers=p.ge_numbers, first_page=p.first_page, last_page=p.last_page)


_USEFUL = ("Scan Description", "Series 2", "IV Contrast", "Oral Contrast", "SMART PREP", "Smart Prep", "seconds", "sec")


def _protocol_pages(p: UwProtocol) -> list[Passage]:
    """The protocol pages that describe contrast and scan timing (not the recon tables)."""
    pages = protocol_passages(p)
    scored = sorted(pages, key=lambda x: -sum(k in x.text for k in _USEFUL))
    keep = {x.id for x in scored[:UW_PAGES_PER_PROTOCOL] if any(k in x.text for k in _USEFUL)}
    return [x for x in pages if x.id in keep] or pages[:1]


N_HISTORY_VARIANTS = 3
_ONCOLOGIC = re.compile(r"cancer|carcinoma|neoplasm|malignan|tumou?r|lymphoma|leukemia|myeloma|melanoma|sarcoma|metasta", re.I)


def cancer_history(p: PatientSummary) -> str:
    """The patient's cancer diagnoses, newest first. Orders such as "metastatic disease evaluation" name no
    primary; the problem list does, and ACR's oncology scenarios are organised by primary."""
    conds = sorted((c for c in p.conditions if _ONCOLOGIC.search(c.display) and "benign" not in c.display.lower()),
                   key=lambda c: c.date or dt.date.min, reverse=True)
    return "; ".join(dict.fromkeys(re.sub(r"\s*\((disorder|finding|situation)\)", "", c.display) for c in conds[:3]))


def gather_candidates(order: ImagingOrder, pediatric: bool = False, weight_lb: float | None = None, history: str = ""):
    exam = normalize_exam(order.text)
    query = f"{exam}. {order.reason or ''}"
    variants = search_acr(query, pediatric=pediatric)
    if history:  # scenarios found only once the cancer history is known are added, never swapped in
        have = {v.id for v in variants}
        extra = [v for v in search_acr(f"{query} {history}", pediatric=pediatric) if v.id not in have]
        variants = variants + extra[:N_HISTORY_VARIANTS]
    variants = with_siblings(variants, pediatric=pediatric)
    protocols = for_weight(search_uw(query, k=N_PROTOCOLS, pediatric=pediatric, order_text=exam), weight_lb)
    ct_ids = {r.passage_id for v in variants for r in v.procedures if is_ct(r.procedure)}
    passages: dict[str, Passage] = {p.id: p for p in to_passages(variants) if p.id in ct_ids}
    for proto in protocols:
        ip = instructions_passage(proto)
        passages[ip.id] = ip
        for pg in _protocol_pages(proto):
            passages[pg.id] = pg
    return variants, protocols, passages


# ---------------------------------------------------------------- prompt


def _age(p: PatientSummary, today: dt.date) -> str:
    return f"{age_years(p.birth_date, today)} y" if p.birth_date else "unknown age"


def body_size(p: PatientSummary) -> str:
    if not p.weight_kg:
        return "Weight: not recorded"
    out = f"Weight: {p.weight_lb} lbs ({p.weight_kg:g} kg)"
    if p.bmi:
        out += f", BMI {p.bmi:g}"
    return out + (f" on {p.weight_date}" if p.weight_date else "")


def patient_block(p: PatientSummary, today: dt.date) -> str:
    conds = sorted(p.conditions, key=lambda c: c.date or dt.date.min, reverse=True)[:25]
    return "\n".join([
        f"Patient: {_age(p, today)}, {p.sex or 'sex unknown'}",
        body_size(p),
        f"eGFR: {p.egfr.value:.0f} on {p.egfr.date}" if p.egfr else "eGFR: none on record",
        "Allergies: " + ("; ".join(a.substance for a in p.allergies) or "none recorded"),
        "Active conditions (most recent 25): " + "; ".join(c.display for c in conds),
        "Medications: " + "; ".join(m.display for m in p.medications[:15]),
        "Prior imaging: " + ("; ".join(f"{s.date} {s.modality or ''} {s.description}" for s in p.prior_imaging[:5]) or "none"),
    ])


def _xml(p: Passage) -> str:
    return f'<passage id="{p.id}" source="{p.doc}" section="{p.section or ""}">\n{p.text.strip()}\n</passage>'


def cache_key(order: ImagingOrder, patient: PatientSummary) -> str:
    raw = json.dumps({
        "v": PROMPT_VERSION, "m": llm.MODEL, "e": EFFORT, "text": order.text, "reason": order.reason,
        "pid": patient.patient_id, "egfr": patient.egfr.model_dump(mode="json") if patient.egfr else None,
        "weight": patient.weight_kg, "priority": order.priority,
        "allergies": [a.substance for a in patient.allergies],
        # anything that changes the contrast decision the model is shown must change the key
        "kidney": [patient.on_dialysis, patient.has_acute_kidney_injury, patient.on_metformin],
    }, sort_keys=True)
    return hashlib.sha256(raw.encode()).hexdigest()[:20]


def load_cached(order: ImagingOrder, patient: PatientSummary) -> RecommendationResult | None:
    return _load(CACHE_DIR / f"{cache_key(order, patient)}.json", order, patient)


def save_fallback(order: ImagingOrder, result: RecommendationResult) -> None:
    FALLBACK_DIR.mkdir(parents=True, exist_ok=True)
    payload = {"text": order.text, "reason": order.reason, "result": json.loads(result.model_dump_json())}
    (FALLBACK_DIR / f"{order.order_id}.json").write_text(json.dumps(payload))


def load_fallback(order: ImagingOrder, patient: PatientSummary, why: str) -> RecommendationResult | None:
    """The proposal saved for this order (same exam and reason), for when the model cannot be reached.
    Contrast is still decided now, by the rules, on the current record."""
    f = FALLBACK_DIR / f"{order.order_id}.json"
    try:
        saved = json.loads(f.read_text())
    except (OSError, ValueError):
        return None
    if saved.get("text") != order.text or saved.get("reason") != order.reason:
        return None
    tmp_ok = _load_json(saved["result"], order, patient)
    return tmp_ok.model_copy(update={"fallback_reason": why}) if tmp_ok else None


def _load(f, order: ImagingOrder, patient: PatientSummary) -> RecommendationResult | None:
    if not f.exists():
        return None
    try:
        return _load_json(json.loads(f.read_text()), order, patient)
    except ValueError:  # half-written or from an older schema: run it again
        return None


def _load_json(data: dict, order: ImagingOrder, patient: PatientSummary) -> RecommendationResult | None:
    try:
        r = RecommendationResult.model_validate(data)
    except ValueError:
        return None
    rec = r.recommendation
    rec.order_id = order.order_id
    rec.settings = [x for x in rec.settings if x.citation_id]
    # Contrast is decided by fixed rules, so it is never served stale: re-run it on today's record
    # (an eGFR that was 20 days old when the proposal was saved may be past the recency limit now).
    today = config.today()
    best = rec.exam.value if isinstance(rec.exam.value, dict) else None
    ordered = rec.ordered_rating.value if isinstance(rec.ordered_rating.value, dict) else None
    rec.change_suggested = suggests_change(order.text, (ordered or {}).get("rating"), ordered is not None,
                                           (best or {}).get("procedure"), (best or {}).get("rating"))
    rec.ordered_same_exam = bool(ordered and same_exam(order.text, ordered.get("procedure")))
    rec.order_covers_pick = bool(best and order_covers(order.text, best.get("procedure")))
    exam = best["procedure"] if best and rec.change_suggested else order.text
    rec.contrast = evaluate_contrast(patient, contrast_agent_for(exam), today=today, priority=order.priority)
    rec.contrast_ordered = evaluate_contrast(patient, contrast_agent_for(order.text), today=today, priority=order.priority)
    r.recommendation = validate_recommendation(rec, r.passages)  # re-check with the current validator
    return r.model_copy(update={"cached": True})


def suggests_change(order_text: str, ordered_rating: int | None, has_ordered: bool, best_procedure: str | None, best_rating: int | None) -> bool:
    """Propose a different exam only when the best-rated CT is rated above the order (or the order is not rated
    for the scenario) and the order does not already include it. A combined order is never narrowed to one row."""
    if not best_procedure or best_procedure.lower() == order_text.lower() or order_covers(order_text, best_procedure):
        return False
    if (best_rating or 0) < USUALLY_APPROPRIATE:  # the same bar as the order-entry card (cds.py): never push a change
        return False                              # to an exam ACR only calls "may be appropriate"
    return not has_ordered or (best_rating or 0) > (ordered_rating or 0)


# ---------------------------------------------------------------- live partial results


class _LiveEmitter:
    """Parses the model's JSON as it streams and emits each decision once it is final.

    A field is final once the model has moved on to a later key (keys arrive in schema order).
    """

    ORDER = ["acr_variant_id", "acr_variant", "ordered_exam", "recommended_exam", "uw_protocol_id",
             "uw_protocol", "phases", "phases_source", "settings", "rationale"]

    def __init__(self, order, patient, variants, protocols, today, emit, on_protocol):
        self.order, self.patient, self.variants, self.protocols, self.today = order, patient, variants, protocols, today
        self.emit, self.on_protocol = emit, on_protocol
        self.buf = ""
        self.sent: set[str] = set()
        self.rationale_len = 0

    def _done(self, d: dict, key: str) -> bool:
        later = self.ORDER[self.ORDER.index(key) + 1 :]
        return any(k in d for k in later)

    def feed(self, chunk: str) -> None:
        from pydantic_core import from_json

        self.buf += chunk
        try:
            d = from_json(self.buf, allow_partial="trailing-strings")
        except ValueError:
            return
        if not isinstance(d, dict):
            return

        if "exam" not in self.sent and self._done(d, "recommended_exam"):
            self.sent.add("exam")
            v = next((x for x in self.variants if x.id == d.get("acr_variant_id")), None)
            rows = {r.passage_id: r for r in (v.procedures if v else [])}
            ordered = rows.get((d.get("ordered_exam") or {}).get("passage_id", ""))
            best = rows.get((d.get("recommended_exam") or {}).get("passage_id", ""))
            change = suggests_change(self.order.text, ordered.rating if ordered else None, ordered is not None,
                                     best.procedure if best else None, best.rating if best else None)
            # a kept order is protocoled (and contrast-checked) as it was ordered
            agent = contrast_agent_for(best.procedure if best and change else self.order.text)
            self.emit("partial", {
                "kind": "exam", "change": change,
                "ordered_same_exam": bool(ordered and same_exam(self.order.text, ordered.procedure)),
                "order_covers_pick": bool(best and order_covers(self.order.text, best.procedure)),
                "topic": v.topic if v else None,
                "variant": v.text if v else None,
                "ordered": {"procedure": ordered.procedure, "rating": ordered.rating, "category": ordered.category} if ordered else None,
                "recommended": {"procedure": best.procedure, "rating": best.rating, "category": best.category} if best else None,
                "contrast": evaluate_contrast(self.patient, agent, today=self.today, priority=self.order.priority).model_dump(),
            })

        if "protocol" not in self.sent and self._done(d, "uw_protocol"):
            self.sent.add("protocol")
            proto = next((p for p in self.protocols if p.id == d.get("uw_protocol_id")), None)
            if proto:
                self.emit("partial", {"kind": "protocol", "protocol": _ref(proto).model_dump()})
                if self.on_protocol:
                    self.on_protocol(proto)

        if "phases" not in self.sent and self._done(d, "phases"):
            self.sent.add("phases")
            self.emit("partial", {"kind": "phases", "phases": d.get("phases") or []})

        r = d.get("rationale")
        if isinstance(r, str) and len(r) - self.rationale_len >= 24:
            self.rationale_len = len(r)
            self.emit("partial", {"kind": "rationale", "text": r})


# ---------------------------------------------------------------- main entry


def recommend(
    order: ImagingOrder,
    patient: PatientSummary,
    client: llm.Client | None = None,
    today: dt.date | None = None,
    emit: Emit | None = None,
    use_cache: bool = True,
    on_protocol: Callable[[UwProtocol], None] | None = None,
) -> RecommendationResult:
    t0 = time.monotonic()
    today = today or config.today()
    emit = emit or (lambda _e, _d: None)

    if why := underspecified(order):
        return _ask_for_clarification(order, patient, why, today, t0)

    if use_cache and (hit := load_cached(order, patient)):
        emit("stage", {"step": "cache", "label": "Loaded saved proposal"})
        return hit

    client = client or llm.client()
    age = age_years(patient.birth_date, today)
    pediatric = age is not None and age < 18

    contrast_iod = evaluate_contrast(patient, "iodinated", today=today, priority=order.priority)
    emit("stage", {"step": "contrast", "label": "Applied ACR contrast rules"})

    variants, protocols, passages = gather_candidates(order, pediatric=pediatric, weight_lb=patient.weight_lb,
                                                      history=cancer_history(patient))
    emit("candidates", {
        "label": f"Matched {len(variants)} ACR scenarios and {len(protocols)} UW protocols",
        "acr": [{"id": v.id, "topic": v.topic, "variant": v.text} for v in variants],
        "uw": [_ref(p).model_dump() for p in protocols],
    })

    user = "\n\n".join([
        f'<order id="{order.order_id}">\nOrdered: {order.text}\nIndication: {order.reason or "not given"}'
        + (f"\nPriority: {order.priority}" if order.priority else "")
        + (f"\nSetting: {order.setting}" if order.setting else "")
        + (f"\nOrdered by: {order.requester}" if order.requester else "") + "\n</order>",
        f"<patient>\n{patient_block(patient, today)}\n</patient>",
        "<iv_iodinated_contrast_decision>\n" + json.dumps(
            {"decision": contrast_iod.decision, "reasons": [h.message for h in contrast_iod.hits]}, indent=1
        ) + "\n</iv_iodinated_contrast_decision>",
        "<acr_candidates>\n" + "\n".join(_xml(p) for p in passages.values() if p.id.startswith("acr:")) + "\n</acr_candidates>",
        "<uw_protocol_candidates>\n"
        + "\n".join(f"- uw_protocol_id={p.id}: {p.name} (GE #{p.ge_numbers})" for p in protocols) + "\n"
        + "\n".join(_xml(p) for p in passages.values() if p.id.startswith("uw:"))
        + "\n</uw_protocol_candidates>",
    ])

    emit("stage", {"step": "model", "label": "Choosing exam and protocol, citing sources"})
    live = _LiveEmitter(order, patient, variants, protocols, today, emit, on_protocol)
    with client.beta.messages.stream(
        model=llm.MODEL,
        max_tokens=8000,
        betas=["server-side-fallback-2026-07-01"],
        fallbacks="default",
        output_config={"effort": EFFORT, "format": {"type": "json_schema", "schema": SCHEMA}},
        # The instructions are the only part every proposal shares: the passages after them are retrieved per order
        # (about 5% repeat across the worklist), so marking them would cost a cache write that is almost never read.
        system=[{"type": "text", "text": SYSTEM, "cache_control": config.CACHE}],
        messages=[{"role": "user", "content": user}],
    ) as stream:
        for chunk in stream.text_stream:
            live.feed(chunk)
        resp = stream.get_final_message()
    config.log_usage(f"proposal {order.order_id}", resp.usage)
    if resp.stop_reason == "refusal":
        raise RuntimeError(f"The model declined: {getattr(resp.stop_details, 'explanation', None)}")
    if resp.stop_reason == "max_tokens":
        raise RuntimeError("The model's answer was cut off (max_tokens).")
    draft = LlmDraft.model_validate_json(next(b.text for b in resp.content if b.type == "text"))

    # rule passages are citable too
    rule_passages, _, _ = load_rule_passages()
    all_passages = {**passages, **rule_passages}

    rec = _assemble(order, draft, patient, variants, protocols, today)
    rec = validate_recommendation(rec, all_passages)
    emit("stage", {"step": "validate", "label": "Checked every quote against its source"})

    result = RecommendationResult(
        recommendation=rec, passages=all_passages,
        candidates=Candidates(acr=[{"id": v.id, "topic": v.topic, "variant": v.text} for v in variants],
                              uw=[_ref(p) for p in protocols]),
        model=resp.model, usage={k: v for k, v in resp.usage.model_dump().items() if isinstance(v, int)},
        elapsed_ms=int((time.monotonic() - t0) * 1000), created_at=dt.datetime.now(dt.UTC).isoformat(),
    )
    CACHE_DIR.mkdir(parents=True, exist_ok=True)
    out = CACHE_DIR / f"{cache_key(order, patient)}.json"
    tmp = out.with_suffix(".tmp")
    tmp.write_text(result.model_dump_json())
    tmp.replace(out)
    return result


def underspecified(order: ImagingOrder) -> str | None:
    """Why this order cannot be protocoled as written, or None. An exam that names no body region and no
    protocol ("CT", "CT with contrast") gives a model nothing to choose from but the reason's loosest word, and it
    will still choose: "pain" became a flank-pain protocol with every quote found on its page. So it is not asked."""
    if exam_regions(order.text) or exam_words(order.text):
        return None
    return ("The order does not name a body region or a protocol, so no exam and no protocol are proposed. "
            "Ask the ordering clinician which exam is meant, or choose a protocol yourself under Edit and say why.")


def _ask_for_clarification(order: ImagingOrder, patient: PatientSummary, why: str, today: dt.date, t0: float) -> RecommendationResult:
    """No model call. The protocols search finds are offered for a documented manual choice, none preselected."""
    age = age_years(patient.birth_date, today)
    _variants, protocols, _passages = gather_candidates(order, pediatric=age is not None and age < 18, weight_lb=patient.weight_lb)
    contrast = evaluate_contrast(patient, contrast_agent_for(order.text), today=today, priority=order.priority)
    rec = Recommendation(order_id=order.order_id, contrast=contrast, contrast_ordered=contrast, rationale=why,
                         needs_clarification=why, protocol_alternatives=[_ref(p) for p in protocols])
    result = RecommendationResult(
        recommendation=rec, passages={}, candidates=Candidates(acr=[], uw=[_ref(p) for p in protocols]),
        model="none", usage={}, elapsed_ms=int((time.monotonic() - t0) * 1000), created_at=dt.datetime.now(dt.UTC).isoformat(),
    )
    CACHE_DIR.mkdir(parents=True, exist_ok=True)  # saved like any proposal, so the approval check can read it
    out = CACHE_DIR / f"{cache_key(order, patient)}.json"
    tmp = out.with_suffix(".tmp")
    tmp.write_text(result.model_dump_json())
    tmp.replace(out)
    return result


def _assemble(order, draft: LlmDraft, patient, variants: list[AcrVariant], protocols: list[UwProtocol], today) -> Recommendation:
    variant = next((v for v in variants if v.id == draft.acr_variant_id), None)
    proto = next((p for p in protocols if p.id == draft.uw_protocol_id), None)

    def in_variant(pk: Pick) -> bool:
        return variant is not None and pk.passage_id.startswith(variant.id + ":")

    def in_proto(pid: str) -> bool:
        return proto is not None and pid.startswith(f"uw:{proto.id}:")

    def cf(value: Any, pk: Pick | None, ok: bool) -> CitedField:
        if pk is None or not ok or not pk.passage_id:
            return CitedField(value=value)
        return CitedField(value=value, citation_id=pk.passage_id, quote=pk.quote)

    table: list[AcrRow] = []
    if variant:
        for r in (x for x in variant.procedures if is_ct(x.procedure)):
            table.append(AcrRow(
                procedure=r.procedure, category=r.category, rating=r.rating, soe=r.soe, adult_rrl=r.adult_rrl,
                passage_id=r.passage_id,
                is_ordered=r.passage_id == draft.ordered_exam.passage_id,
                is_recommended=r.passage_id == draft.recommended_exam.passage_id,
            ))
    ordered = next((r for r in table if r.is_ordered), None)
    best = next((r for r in table if r.is_recommended), None)

    change = suggests_change(order.text, ordered.rating if ordered else None, ordered is not None,
                             best.procedure if best else None, best.rating if best else None)
    recommended_exam = best.procedure if best and change else order.text  # a kept order stays exactly as ordered
    out_of_scope = None
    if variant:
        best_ct = max((r.rating or 0 for r in table), default=0)
        non_ct = [r for r in variant.procedures if not is_ct(r.procedure) and (r.rating or 0) > best_ct]
        if non_ct:
            top = max(non_ct, key=lambda r: r.rating or 0)
            out_of_scope = f"ACR rates {top.procedure} {top.rating}/9 for this scenario, above any CT. ProtocolIQ covers CT only."
    contrast = evaluate_contrast(patient, contrast_agent_for(recommended_exam), today=today, priority=order.priority)
    contrast_ordered = evaluate_contrast(patient, contrast_agent_for(order.text), today=today, priority=order.priority)

    phases = [Phase(name=p.name, delay_seconds=p.delay_seconds, coverage=p.coverage or None).model_dump()
              for p in draft.phases]
    settings = [
        CitedField(value={"label": s.label, "value": s.value},
                   citation_id=s.passage_id if in_proto(s.passage_id) else None,
                   quote=s.quote if in_proto(s.passage_id) else None)
        for s in draft.settings
        if in_proto(s.passage_id)  # a setting without a quote from the chosen protocol is not shown
    ]

    return Recommendation(
        order_id=order.order_id,
        acr_topic=cf(variant.topic if variant else None, draft.acr_variant, in_variant(draft.acr_variant)),
        acr_variant=cf(f"Variant {variant.number}: {variant.text}" if variant else None, draft.acr_variant,
                       in_variant(draft.acr_variant)),
        acr_table=table,
        ordered_rating=cf(ordered.model_dump() if ordered else None, draft.ordered_exam,
                          ordered is not None and in_variant(draft.ordered_exam)),
        exam=cf(best.model_dump() if best else None, draft.recommended_exam, best is not None and in_variant(draft.recommended_exam)),
        out_of_scope_note=out_of_scope,
        change_suggested=change,
        ordered_same_exam=bool(ordered and same_exam(order.text, ordered.procedure)),
        order_covers_pick=bool(best and order_covers(order.text, best.procedure)),
        contrast_ordered=contrast_ordered,
        contrast=contrast,
        protocol=cf(_ref(proto).model_dump() if proto else None, draft.uw_protocol,
                    proto is not None and in_proto(draft.uw_protocol.passage_id)),
        phases=cf(phases, draft.phases_source, proto is not None and in_proto(draft.phases_source.passage_id)),
        settings=settings,
        protocol_alternatives=[_ref(p) for p in protocols if not proto or p.id != proto.id],
        rationale=draft.rationale,
    )
