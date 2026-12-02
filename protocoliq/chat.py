"""Grounded chat with Claude citations.

Two modes share one engine:
  * docs    - "Protocol library": questions about the UW/GE protocols, ACR Appropriateness Criteria
              and the ACR Manual on Contrast Media.
  * patient - questions about one patient: their FHIR record (problems, meds, allergies, kidney labs,
              imaging studies + reports, CT orders and ProtocolIQ proposals) plus the same sources.

Retrieved passages go to Claude as plain-text documents with citations enabled, so every cited
sentence comes back tied to the exact text it rests on. Events stream to the browser as they arrive.
"""

from __future__ import annotations

import re
from collections.abc import Callable
from functools import lru_cache

import anthropic
import pymupdf
from rank_bm25 import BM25Okapi

from protocoliq import config
from protocoliq.config import ANTHROPIC_MODEL
from protocoliq.kb import contrast_manual
from protocoliq.kb.acr import load_variants
from protocoliq.kb.pdf import LOCK as PDF_LOCK
from protocoliq.kb.search import size_pairs, tokenize
from protocoliq.kb.uw_manual import UW_MANUAL_NAME, UW_MANUAL_URL, load_protocols, page_text
from protocoliq.models import Passage, PatientSummary, age_years

DOCS_SYSTEM = """You are ProtocolIQ's protocol librarian for a CT department. Answer questions using only the documents provided: pages of the UW/GE CT protocol manual (Revolution Apex Elite v11), ACR Appropriateness Criteria rating tables, and the ACR Manual on Contrast Media (2026).

- Ground every factual statement in the documents and cite it. Quote numbers (delays, kV, noise index, ratings, eGFR thresholds) exactly as written.
- If the documents do not answer the question, say so plainly and say which document would; never fill gaps from memory.
- Be concise and practical: lead with the answer, then the key details. Short paragraphs or a few bullets; no headings unless the answer is long.
- When a question names a protocol loosely, say which UW protocol (and GE number) you are reading."""

PATIENT_SYSTEM = """You are ProtocolIQ, answering a radiologist's questions about one patient. You have the patient's record (sections from the FHIR server: problems, medications, allergies, kidney labs, imaging studies and reports, CT orders and ProtocolIQ's proposals) and relevant source documents (UW/GE CT protocols, ACR Appropriateness Criteria, ACR Manual on Contrast Media).

- Ground every statement in the documents and cite it: patient facts in the record sections, guidance in the source documents.
- If the record lacks something (for example no recent eGFR, no report for a study), say so explicitly rather than assume.
- Lead with the answer in one or two sentences, then the supporting details. Keep it short and clinical. This is decision support; the radiologist decides."""


# ---------------------------------------------------------------- corpus


@lru_cache(maxsize=1)
def _contrast_pages() -> list[Passage]:
    with PDF_LOCK:
        doc = pymupdf.open(contrast_manual.PDF)
        toc = [(t[2], t[1].strip()) for t in doc.get_toc() if t[0] <= 2]
        texts = [page.get_text() for page in doc]
    out = []
    for i, raw in enumerate(texts):
        text = re.sub(r"[ \t]+", " ", raw).strip()
        if len(text) < 200:
            continue
        section = next((name for p, name in reversed(toc) if p <= i + 1), "")
        out.append(Passage(id=f"acrcmp:{i + 1}", doc=contrast_manual.DOC, section=section.title(), page=i + 1,
                           url=contrast_manual.URL, text=text))
    return out


@lru_cache(maxsize=1)
def _uw_pages() -> list[Passage]:
    out = []
    for p in load_protocols():
        for pg in range(p.first_page, p.last_page + 1):
            text = re.sub(r"[ \t]+", " ", page_text(pg)).strip()
            if len(text) < 120:
                continue
            out.append(Passage(id=f"uw:{p.id}:p{pg}", doc=UW_MANUAL_NAME, section=f"{p.name} (GE #{p.ge_numbers})",
                               page=pg, url=UW_MANUAL_URL, text=f"Protocol: {p.name} (GE #{p.ge_numbers})\n{text}"))
    return out


@lru_cache(maxsize=1)
def _acr_variants() -> list[Passage]:
    out = []
    for v in load_variants():
        rows = "\n".join(f"- {r.procedure}: {r.category}, rating {r.rating if r.rating is not None else 'n/a'}" for r in v.procedures)
        out.append(Passage(id=f"acrv:{v.topic_id}:v{v.number}", doc=f"ACR Appropriateness Criteria: {v.topic}",
                           section=f"Variant {v.number}", url=v.url, text=f"Variant {v.number}: {v.text}\n{rows}"))
    return out


@lru_cache(maxsize=1)
def _indexes() -> dict[str, tuple[list[Passage], BM25Okapi]]:
    out = {}
    for key, passages in (("uw", _uw_pages()), ("acr", _acr_variants()), ("contrast", _contrast_pages())):
        # the protocol / topic name is what people ask by: weight it well above the page body
        out[key] = (passages, BM25Okapi([tokenize(f"{p.section} " * 4 + p.text) for p in passages]))
    return out


_ROUTINE_HINTS = {  # indications whose protocol is the region's routine one
    "appendicitis": "abd pelvis routine", "diverticulitis": "abd pelvis routine", "obstruction": "abd pelvis routine",
    "abscess": "abd pelvis routine", "pancreatitis": "abd pelvis routine", "headache": "brain routine",
    "hemorrhage": "brain routine head", "trauma": "trauma", "pneumonia": "chest routine", "nodule": "chest",
}


_QWORDS = set("""what which when where why how who does do did is are was were be can could should would will
use used using protocol protocols set setup up tell me about give list explain show find patient patients
there this that these those there any have has get our we you i it its of on at by as""".split())


def _qtokens(text: str) -> list[str]:
    return [t for t in tokenize(text) if t not in _QWORDS]


@lru_cache(maxsize=1)
def _protocol_index():
    ps = [p for p in load_protocols()]
    docs = [tokenize(f"{p.name} " * 4 + p.clinical_instructions) for p in ps]
    return ps, BM25Okapi(docs)


_HEAVY = re.compile(r"over\s*250|>\s*250|obes|large patient|bariatric", re.I)


def _find_protocols(query: str, peds: bool, k: int = 3):
    """Best-matching protocols. A Dual Energy / Over 250 lbs pair counts once: the Dual Energy version is
    UW's default, so it is the one read unless the question is about heavier patients."""
    ps, bm = _protocol_index()
    by_id = {p.id: p for p in ps}
    extra = " ".join(v for kw, v in _ROUTINE_HINTS.items() if kw in query.lower())
    scores = bm.get_scores(_qtokens(f"{query} {extra}"))
    ranked = sorted(range(len(ps)), key=lambda i: -scores[i])
    out, families = [], set()
    for i in ranked:
        p = ps[i]
        if scores[i] <= 0 or len(out) == k:
            break
        if not peds and re.search(r"\b(peds|child|pediatric)\b", p.name, re.I):
            continue
        pair = size_pairs().get(p.id)
        if pair:
            if pair[0] in families:
                continue
            families.add(pair[0])
            p = by_id.get(pair[1] if _HEAVY.search(query) else pair[0], p)
        out.append(p)
    return out


def retrieve(query: str, k_uw: int = 9, k_acr: int = 4, k_contrast: int = 4) -> list[Passage]:
    toks = _qtokens(query)
    peds = bool(re.search(r"\b(peds|pediatric|paediatric|child|children|infant|neonat)", query, re.I))
    out: list[Passage] = []
    # UW: find the protocols first (name weighted over indications). The best match is read nearly whole,
    # in page order: a protocol's timing, contrast and recon tables sit on different pages, and an answer
    # built from two of its six pages reports the rest as "not in the documents". The runners-up add one page each.
    protos = _find_protocols(query, peds)
    if protos:
        pages, bm = _indexes()["uw"]
        scores = bm.get_scores(toks)
        by_proto = {pr.id: sorted((i for i, pg in enumerate(pages) if pg.id.startswith(f"uw:{pr.id}:")), key=lambda i: -scores[i]) for pr in protos}
        others = [by_proto[pr.id][0] for pr in protos[1:] if by_proto[pr.id]]
        main = sorted(by_proto[protos[0].id][: max(1, k_uw - len(others))])
        out += [pages[i] for i in main + others]
    for key, k in (("acr", k_acr), ("contrast", k_contrast)):
        passages, bm = _indexes()[key]
        scores = bm.get_scores(toks)
        ranked = sorted(range(len(passages)), key=lambda i: -scores[i])
        keep = [i for i in ranked if scores[i] > 0 and (peds or not re.search(r"\b(peds|child|pediatric)\b", passages[i].section or "", re.I))]
        out += [passages[i] for i in keep[:k]]
    return out


def warm() -> None:
    _indexes()
    _protocol_index()


# ---------------------------------------------------------------- patient record as citable sections


def patient_sections(p: PatientSummary, labs: dict, imaging: dict | None, orders: list[dict]) -> list[Passage]:
    age = f"{age_years(p.birth_date, config.today())} years" if p.birth_date else "unknown age"
    clean = lambda s: re.sub(r"\s*\((disorder|finding|substance|procedure|situation)\)", "", s)  # noqa: E731
    secs: list[tuple[str, str]] = []
    probs = sorted({clean(c.display) for c in p.conditions})
    size = f"Weight {p.weight_lb} lbs ({p.weight_kg:g} kg)" + (f", BMI {p.bmi:g}" if p.bmi else "") + (f", measured {p.weight_date}" if p.weight_date else "") + "." if p.weight_kg else "Weight not recorded."
    secs.append(("Demographics and problems", f"{p.display_name or p.name}, {age}, {p.sex or 'sex unknown'}" + (f", MRN {p.mrn}" if p.mrn else "") + f".\n{size}\nActive problems: " + ("; ".join(probs[:60]) or "none recorded")))
    meds = "; ".join(m.display for m in p.medications) or "none active"
    allergies = "; ".join(
        f"{clean(a.substance)}" + (f" (reaction: {', '.join(a.reactions)}" if a.reactions else "") + (f", severity {a.reaction_severity})" if a.reaction_severity else (")" if a.reactions else ""))
        for a in p.allergies) or "none recorded"
    secs.append(("Medications and allergies", f"Active medications: {meds}.\nAllergies: {allergies}.\nOn metformin: {'yes' if p.on_metformin else 'no'}. On dialysis: {'yes' if p.on_dialysis else 'no'}. Acute kidney injury on record: {'yes' if p.has_acute_kidney_injury else 'no'}."))
    eg = labs.get("egfr") or []
    cr = labs.get("creatinine") or []
    lab_lines = ["eGFR results (mL/min/1.73m2), oldest to newest: " + (", ".join(f"{x['date']}: {x['value']}" for x in eg[-12:]) or "none on record")]
    lab_lines.append("Creatinine (mg/dL): " + (", ".join(f"{x['date']}: {x['value']}" for x in cr[-8:]) or "none on record"))
    secs.append(("Kidney labs", "\n".join(lab_lines)))
    if imaging:
        studies = "\n".join(f"- {s['date']}: {s.get('description') or '/'.join(s['modalities'])} ({', '.join(s['modalities'])}, {len(s['series'])} series)" for s in imaging.get("studies", [])[:20])
        secs.append(("Imaging studies (DICOM)", studies or "No DICOM studies on file."))
        for r in imaging.get("reports", [])[:12]:
            secs.append((f"Report {r['date']}: {r['title']}", f"{r['category']} report dated {r['date']} ({r['title']}):\n{r['text']}"))
    elif p.prior_imaging:
        secs.append(("Imaging history (FHIR)", "\n".join(f"- {s.date}: {s.modality or ''} {clean(s.description)}" for s in p.prior_imaging[:15])))
    for o in orders:
        line = f"CT order: {o['text']}. Reason: {o.get('reason') or 'not given'}. Status: {o['status']}."
        if o.get("priority") or o.get("setting"):
            line += f" Priority: {o.get('priority') or 'routine'}. Setting: {o.get('setting') or 'not given'}. Ordered by: {o.get('requester') or 'not given'}."
        if o.get("proposal"):
            line += "\n" + o["proposal"]
        secs.append((f"Order: {o['text']}", line))
    return [Passage(id=f"patient:{p.patient_id}:{i}", doc="Patient record (SIIM FHIR)", section=title, text=text)
            for i, (title, text) in enumerate(secs)]


def contrast_sections(p: PatientSummary) -> list[Passage]:
    """The fixed contrast-rule result for IV iodinated contrast, plus the Contrast Manual rule passages it rests on.

    The rule check is ProtocolIQ's own deterministic output (not the model's); the ACR passages are the
    verbatim sections each rule cites, so the chat can quote thresholds even when BM25 misses them."""
    from protocoliq.engine.contrast_rules import evaluate_contrast
    from protocoliq.kb.contrast_manual import load_rule_passages

    passages, _quotes, _missing = load_rule_passages()
    d = evaluate_contrast(p, "iodinated")
    label = {"ok": "no contrast-safety concern found", "precautions": "proceed with precautions",
             "high_risk": "high risk: discuss alternatives or premedication", "needs_data": "data missing before contrast"}
    lines = [f"Result if IV iodinated contrast is given today: {label.get(d.decision, d.decision)}."]
    lines += [f"- {h.message}" + (f" (source: {h.source})" if h.source else "") for h in d.hits] or ["- No rule fired."]
    out = [Passage(id=f"patient:{p.patient_id}:rules", doc="ProtocolIQ contrast rules (deterministic)",
                   section="Contrast rule check for this patient", text="\n".join(lines))]
    # several rules quote the same manual page: send each page's excerpts as one source, not three look-alikes
    by_page: dict[tuple[int | None, str | None], Passage] = {}
    for rp in passages.values():
        key = (rp.page, rp.section)
        by_page[key] = rp if key not in by_page else by_page[key].model_copy(update={"text": f"{by_page[key].text}\n\n{rp.text}"})
    return out + list(by_page.values())


def proposal_text(rec: dict) -> str:
    """One ProtocolIQ proposal, compact, for the patient chat."""
    parts = []
    if rec.get("exam", {}).get("value"):
        e = rec["exam"]["value"]
        parts.append(f"ProtocolIQ recommended {e['procedure']} (ACR {e['rating']}/9, {e['category']}).")
    if rec.get("acr_variant", {}).get("value"):
        parts.append(f"ACR scenario: {rec['acr_topic']['value']}, {rec['acr_variant']['value']}.")
    c = rec.get("contrast") or {}
    if c:
        parts.append(f"Contrast decision ({c.get('agent')}): {c.get('decision')}. " + " ".join(h["message"] for h in c.get("hits", [])))
    if rec.get("protocol", {}).get("value"):
        pr = rec["protocol"]["value"]
        parts.append(f"UW protocol: {pr['name']} (GE #{pr['ge_numbers']}).")
    if rec.get("phases", {}).get("value"):
        parts.append("Phases: " + "; ".join(f"{p['name']}" + (f" at {p['delay_seconds']} s" if p.get('delay_seconds') is not None else "") for p in rec["phases"]["value"]) + ".")
    if rec.get("rationale"):
        parts.append(f"Rationale: {rec['rationale']}")
    return " ".join(parts)


# ---------------------------------------------------------------- answer (streamed)

Emit = Callable[[str, dict], None]


def _doc_block(p: Passage) -> dict:
    title = f"{p.doc} · {p.section}" if p.section else p.doc
    if p.page:
        title += f" · p.{p.page}"
    return {"type": "document", "source": {"type": "text", "media_type": "text/plain", "data": p.text[:12000]},
            "title": title[:400], "citations": {"enabled": True}}


def _breakpoints(passages: list[Passage], stable: int) -> set[int]:
    """The documents that end a run likely to be sent again, unchanged, with the next question: the record and
    rule excerpts (`stable` leading passages), then the pages of the protocol being discussed. A cache write costs
    a quarter more than plain input, so what follows the question (runner-up protocols, ACR tables, Contrast
    Manual pages) is left unmarked: it rarely repeats."""
    marks = {stable - 1} if stable else set()
    uw = [i for i, p in enumerate(passages) if p.id.startswith("uw:")]
    if uw:
        main = passages[uw[0]].id.split(":")[1]
        marks.add(max(i for i in uw if passages[i].id.split(":")[1] == main))
    return marks


def answer(question: str, history: list[dict], passages: list[Passage], system: str, emit: Emit,
           client: anthropic.Anthropic | None = None, stable: int = 0) -> None:
    """`stable`: how many leading passages stay the same for the whole conversation (the patient's record)."""
    client = client or anthropic.Anthropic()
    emit("sources", {"passages": [p.model_dump() for p in passages]})
    docs = [_doc_block(p) for p in passages]
    for i in _breakpoints(passages, stable):
        docs[i]["cache_control"] = config.CACHE
    turns = [{"role": h["role"], "content": h["text"][:4000]} for h in history[-6:]  # earlier turns as plain text
             if h.get("role") in ("user", "assistant") and h.get("text")]
    # The documents lead the request, ahead of the earlier turns: the prompt cache matches from the start, so
    # a follow-up question reads the documents it shares with the last one instead of paying for them again.
    if turns and docs:
        msgs: list[dict] = [{"role": "user", "content": docs}, *turns, {"role": "user", "content": question}]
    else:
        msgs = [*turns, {"role": "user", "content": [*docs, {"type": "text", "text": question}]}]

    block = -1
    with client.messages.stream(model=ANTHROPIC_MODEL, max_tokens=2500, output_config={"effort": "low"},
                                system=system, messages=msgs) as stream:
        for ev in stream:
            if ev.type == "content_block_start" and getattr(ev.content_block, "type", "") == "text":
                block += 1
                emit("block", {"i": block})
            elif ev.type == "content_block_delta":
                d = ev.delta
                if d.type == "text_delta":
                    emit("text", {"i": block, "text": d.text})
                elif d.type == "citations_delta":
                    c = d.citation
                    emit("cite", {"i": block, "doc": c.document_index, "cited": c.cited_text})
        final = stream.get_final_message()
    if final.stop_reason == "refusal":
        emit("error", {"message": "The model declined to answer this question."})
    config.log_usage("chat", final.usage)
    emit("done", {"usage": {"input": final.usage.input_tokens, "output": final.usage.output_tokens,
                            "cache_read": final.usage.cache_read_input_tokens or 0,
                            "cache_write": final.usage.cache_creation_input_tokens or 0}})

