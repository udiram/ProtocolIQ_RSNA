"""ProtocolIQ API + web app (FastAPI).

    uv run python main.py             # serves the API and the built frontend on $PORT (default 8000)

Endpoints (all under /api need the team cookie when APP_PASSWORD is set):
    POST /api/login                               {password}
    GET  /api/session                             -> {authed, password_required}
    GET  /api/orders                              worklist with patient brief + contrast status
    POST /api/orders                              create a custom order
    GET  /api/patients?q=                         FHIR patient search
    GET  /api/patients/{id}                       PatientSummary + contrast decisions
    GET  /api/orders/{id}/recommend?fresh=0|1     Server-Sent Events: stage, candidates, result | error
    POST /api/orders/{id}/approve                 write ServiceRequest + Provenance to FHIR
    GET  /api/studies/{patient_id}                prior DICOM studies with rendered thumbnails
    GET  /api/dicom/thumb?study=&series=&instance=  proxied rendered frame (keeps the SIIM key server-side)
    /cds-services...                              CDS Hooks 2.0 (see protocoliq.cds)
"""

from __future__ import annotations

import asyncio
import datetime as dt
import hashlib
import hmac
import json
import os
import re
import threading
import time
import uuid
from functools import lru_cache
from pathlib import Path

import httpx
from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from protocoliq.config import DATA_DIR, FHIR_BASE_URL, ROOT, SIIM_API_KEY
from protocoliq.demo_orders import DEMO_ORDERS
from protocoliq import worklist
from protocoliq.engine.contrast_rules import contrast_agent_for, evaluate_contrast, is_ct
from protocoliq.fhir.client import FhirClient, FhirError
from protocoliq.fhir.patient_summary import _display_name, build_patient_summary
from protocoliq.models import ImagingOrder, PatientSummary

WEB_DIST = ROOT / "web" / "dist"
STORE = DATA_DIR / "orders.json"
APP_PASSWORD = os.environ.get("APP_PASSWORD", "")
COOKIE = "piq_session"
_SECRET = (os.environ.get("SESSION_SECRET") or APP_PASSWORD or "dev").encode()

from contextlib import asynccontextmanager


@asynccontextmanager
async def lifespan(_app):
    def warm():
        # search indexes and PDFs first: the CDS hook needs them and must answer fast
        from protocoliq.engine.recommend import gather_candidates
        from protocoliq.kb.contrast_manual import load_rule_passages
        load_rule_passages()
        gather_candidates(DEMO_ORDERS[0])
        try:  # the server wipes uploads nightly: re-add the worklist patients and the demo pathways' records
            from protocoliq.fhir.seed import seed
            print(f"seeded {len(seed(fhir))} FHIR resources")
        except Exception as e:  # noqa: BLE001 - key expired or server down: fall back to the saved snapshot
            print(f"seeding skipped: {e}")
        _load_in_background({o.patient_id for o in all_orders()})
        from protocoliq import chat
        chat.warm()
    def reseed_after_wipe():
        # SIIM wipes uploads at 3 AM ET; check every 20 minutes and put the worklist back
        from protocoliq.fhir.seed import needs_seed, seed
        while True:
            time.sleep(20 * 60)
            try:
                if needs_seed(fhir):
                    print(f"re-seeded {len(seed(fhir))} FHIR resources after wipe")
                    _patient_cache.clear()
                    _labs.cache_clear()
            except Exception as e:  # noqa: BLE001
                print(f"re-seed check failed: {e}")
    threading.Thread(target=warm, daemon=True).start()
    threading.Thread(target=reseed_after_wipe, daemon=True).start()
    yield


app = FastAPI(title="ProtocolIQ", docs_url="/api/docs", openapi_url="/api/openapi.json", lifespan=lifespan)
app.add_middleware(GZipMiddleware, minimum_size=1024)
fhir = FhirClient()


# ---------------------------------------------------------------- auth


def _token() -> str:
    return hmac.new(_SECRET, b"protocoliq-team", hashlib.sha256).hexdigest()


def _authed(request: Request) -> bool:
    return not APP_PASSWORD or hmac.compare_digest(request.cookies.get(COOKIE, ""), _token())


OPEN_PATHS = ("/api/login", "/api/session", "/api/health")


@app.middleware("http")
async def require_login(request: Request, call_next):
    p = request.url.path
    if p.startswith("/api/") and not p.startswith(OPEN_PATHS) and not _authed(request):
        return JSONResponse({"detail": "login required"}, status_code=401)
    return await call_next(request)


class Login(BaseModel):
    password: str


@app.post("/api/login")
def login(body: Login, request: Request, response: Response):
    if not APP_PASSWORD:
        return {"ok": True}
    if not hmac.compare_digest(body.password, APP_PASSWORD):
        time.sleep(0.6)  # slow down guessing
        raise HTTPException(401, "Wrong password")
    response.set_cookie(
        COOKIE, _token(), httponly=True, samesite="lax", max_age=60 * 60 * 24 * 14,
        secure=request.url.scheme == "https" or request.headers.get("x-forwarded-proto") == "https",
    )
    return {"ok": True}


@app.get("/api/session")
def session(request: Request):
    return {"authed": _authed(request), "password_required": bool(APP_PASSWORD)}


@app.get("/api/health")
def health():
    return {"ok": True}


# ---------------------------------------------------------------- order store


_lock = threading.Lock()


def _load_store() -> dict:
    if STORE.exists():
        try:
            return json.loads(STORE.read_text())
        except json.JSONDecodeError:
            pass
    return {"custom": [], "approvals": {}, "external_patients": {}}


_store = _load_store()
_store.setdefault("external_patients", {})


def _save_store() -> None:
    STORE.parent.mkdir(parents=True, exist_ok=True)
    STORE.write_text(json.dumps(_store, indent=1))


_WORKLIST = worklist.orders()  # fixed at start so "ordered N hours ago" stays put while the server runs
_PRIORITY_RANK = {"stat": 0, "asap": 1, "urgent": 1, "routine": 2}


def all_orders() -> list[ImagingOrder]:
    custom = [ImagingOrder.model_validate(o) for o in _store["custom"]]
    wl = sorted(_WORKLIST, key=lambda o: (_PRIORITY_RANK.get(o.priority or "routine", 2), o.order_id))
    return custom[::-1] + wl + DEMO_ORDERS


def upsert_order(o: ImagingOrder) -> None:
    """Insert or replace a custom order (used by the CDS Hooks service)."""
    with _lock:
        _store["custom"] = [x for x in _store["custom"] if x["order_id"] != o.order_id] + [o.model_dump(mode="json")]
        _save_store()


def put_external_patient(p: PatientSummary) -> None:
    """A patient whose record came from another EHR (CDS Hooks prefetch), not the SIIM server."""
    with _lock:
        _store["external_patients"][p.patient_id] = p.model_dump(mode="json")
        _save_store()
    _patient_cache[p.patient_id] = (time.time(), p)


def get_order(oid: str) -> ImagingOrder:
    o = next((o for o in all_orders() if o.order_id == oid), None)
    if not o:
        raise HTTPException(404, "Order not found")
    return o


# ---------------------------------------------------------------- patients


_patient_cache: dict[str, tuple[float, PatientSummary]] = {}
PATIENT_TTL = 15 * 60


def get_patient(pid: str) -> PatientSummary:
    if pid in _store["external_patients"]:
        return PatientSummary.model_validate(_store["external_patients"][pid])
    hit = _patient_cache.get(pid)
    if hit and time.time() - hit[0] < PATIENT_TTL:
        return hit[1]
    try:
        p = build_patient_summary(fhir, pid)
    except FhirError as e:
        raise HTTPException(502, f"FHIR server: {e}") from e
    _patient_cache[pid] = (time.time(), p)
    return p


def _contrast(p: PatientSummary) -> dict:
    return evaluate_contrast(p, "iodinated").model_dump()


def _brief(o: ImagingOrder) -> dict:
    ext = _store["external_patients"].get(o.patient_id)
    p = PatientSummary.model_validate(ext) if ext else _patient_cache.get(o.patient_id, (0, None))[1]
    approval = _store["approvals"].get(o.order_id)
    out = {
        "order": o.model_dump(mode="json"),
        "status": "approved" if approval else "pending",
        "approval": approval,
        "patient": None,
    }
    if p:
        agent = contrast_agent_for(o.text)
        out["patient"] = {
            "id": p.patient_id, "name": p.display_name or p.name, "sex": p.sex,
            "age": (dt.date.today() - p.birth_date).days // 365 if p.birth_date else None,
            "egfr": p.egfr.model_dump(mode="json") if p.egfr else None,
            "contrast": evaluate_contrast(p, agent).decision,
            "agent": agent,
        }
    return out


_loading: set[str] = set()
_pool = __import__("concurrent.futures").futures.ThreadPoolExecutor(max_workers=4)  # SIIM: <= 4 in flight


def _load_in_background(pids: set[str]) -> None:
    for pid in pids - _loading:
        _loading.add(pid)
        _pool.submit(lambda p=pid: (_safe_patient(p), _loading.discard(p)))


@app.get("/api/orders")
def list_orders():
    """Never waits on FHIR: rows whose patient isn't loaded yet come back with patient=null."""
    orders = all_orders()
    missing = {o.patient_id for o in orders} - set(_patient_cache) - set(_store["external_patients"])
    if missing:
        _load_in_background(missing)
    return [_brief(o) for o in orders]


def _safe_patient(pid: str) -> None:
    try:
        get_patient(pid)
    except HTTPException:
        pass


class NewOrder(BaseModel):
    patient_id: str
    text: str
    reason: str | None = None


@app.post("/api/orders")
async def create_order(body: NewOrder):
    text = body.text.strip()
    if not text or not body.patient_id:
        raise HTTPException(422, "Patient and exam are required")
    if not is_ct(text):
        raise HTTPException(422, "ProtocolIQ covers CT only. Start the exam with \"CT\" or \"CTA\".")
    await run_in_threadpool(get_patient, body.patient_id)  # validates the patient exists
    o = ImagingOrder(order_id=f"piq-{uuid.uuid4().hex[:8]}", patient_id=body.patient_id, text=text,
                     reason=(body.reason or "").strip() or None, authored=dt.date.today())
    with _lock:
        _store["custom"].append(o.model_dump(mode="json"))
        _save_store()
    fhir_ref = await run_in_threadpool(_write_draft_order, o)
    return {**_brief(o), "fhir": fhir_ref}


def _sr_id(oid: str) -> str:
    return re.sub(r"[^A-Za-z0-9\-.]", "-", f"protocoliq-{oid}")[:64]


def _write_draft_order(o: ImagingOrder) -> str | None:
    """The signed order lands in FHIR as a ServiceRequest awaiting the radiologist's protocol."""
    sr = {
        "resourceType": "ServiceRequest",
        "id": _sr_id(o.order_id),
        "status": "draft",
        "intent": "order",
        "category": [{"coding": [{"system": "http://snomed.info/sct", "code": "363679005", "display": "Imaging"}]}],
        "code": {"concept": {"text": o.text}},
        "subject": {"reference": f"Patient/{o.patient_id}"},
        "authoredOn": dt.datetime.now(dt.UTC).replace(microsecond=0).isoformat(),
        "reason": [{"concept": {"text": o.reason}}] if o.reason else [],
        "note": [{"text": "Awaiting radiologist protocol (ProtocolIQ)."}],
    }
    try:
        saved = fhir.put(sr)
        return f"ServiceRequest/{saved.get('id', sr['id'])}"
    except Exception:  # noqa: BLE001 - key expired / server down: the order still exists in the app
        return None


@app.get("/api/patients")
async def search_patients(q: str = ""):
    q = q.strip()
    if len(q) < 2:
        return []
    def run():
        out = []
        for p in fhir.search("Patient", {"name": q, "_count": 12}, max_pages=1):
            out.append({"id": p["id"], "name": _display_name(p), "birthDate": p.get("birthDate"), "sex": p.get("gender")})
        return out
    try:
        return await run_in_threadpool(run)
    except FhirError as e:
        raise HTTPException(502, str(e)) from e


@app.get("/api/patients/{pid}")
async def patient(pid: str):
    from protocoliq.kb.contrast_manual import load_rule_passages

    p = await run_in_threadpool(get_patient, pid)
    passages = {k: v.model_dump() for k, v in load_rule_passages()[0].items()}
    return {"patient": p.model_dump(mode="json"), "contrast": _contrast(p), "passages": passages}


# ---------------------------------------------------------------- EHR views


@app.get("/api/census")
def census():
    """Patients in the demo hospital: everyone with a CT order."""
    by_pid: dict[str, list[ImagingOrder]] = {}
    for o in all_orders():
        by_pid.setdefault(o.patient_id, []).append(o)
    missing = set(by_pid) - set(_patient_cache) - set(_store["external_patients"])
    if missing:
        _load_in_background(missing)
    out = []
    for pid, orders in by_pid.items():
        ext = _store["external_patients"].get(pid)
        p = PatientSummary.model_validate(ext) if ext else _patient_cache.get(pid, (0, None))[1]
        pending = sum(1 for o in orders if o.order_id not in _store["approvals"])
        out.append({
            "id": pid,
            "name": (p.display_name or p.name) if p else None,
            "sex": p.sex if p else None,
            "age": (dt.date.today() - p.birth_date).days // 365 if p and p.birth_date else None,
            "egfr": p.egfr.model_dump(mode="json") if p and p.egfr else None,
            "contrast_allergy": any(a.is_iodinated_contrast for a in p.allergies) if p else False,
            "source": "ehr" if pid.startswith("ext-") else "siim",
            "orders": len(orders),
            "pending": pending,
        })
    return out


@app.get("/api/patients/{pid}/orders")
def patient_orders(pid: str):
    return [_brief(o) for o in all_orders() if o.patient_id == pid]


@lru_cache(maxsize=128)
def _labs(pid: str) -> dict:
    from protocoliq.fhir.patient_summary import CREATININE_LOINC, EGFR_LOINC

    series: dict[str, list] = {"egfr": [], "creatinine": []}
    obs = fhir.search("Observation", {"patient": pid, "code": ",".join(sorted(EGFR_LOINC | CREATININE_LOINC)), "_count": 200}, max_pages=3)
    for o in obs:
        code = next((c.get("code") for c in o.get("code", {}).get("coding", [])), None)
        v = (o.get("valueQuantity") or {}).get("value")
        when = (o.get("effectiveDateTime") or o.get("issued") or "")[:10]
        if v is None or not when:
            continue
        series["egfr" if code in EGFR_LOINC else "creatinine"].append({"date": when, "value": round(float(v), 2)})
    for k in series:
        series[k].sort(key=lambda x: x["date"])
        series[k] = series[k][-24:]
    return series


@app.get("/api/patients/{pid}/labs")
async def patient_labs(pid: str):
    if pid in _store["external_patients"]:
        p = PatientSummary.model_validate(_store["external_patients"][pid])
        one = lambda lab: [{"date": str(lab.date), "value": lab.value}] if lab else []  # noqa: E731
        return {"egfr": one(p.egfr), "creatinine": one(p.creatinine)}
    try:
        return await run_in_threadpool(_labs, pid)
    except FhirError as e:
        raise HTTPException(502, str(e)) from e


@app.get("/api/protocols")
def protocols():
    """Every UW protocol in the manual, for the protocol library."""
    from protocoliq.engine.scan_program import cached
    from protocoliq.kb.uw_manual import load_protocols

    return [{"id": p.id, "name": p.name, "ge_numbers": p.ge_numbers, "first_page": p.first_page, "last_page": p.last_page,
             "indications": p.clinical_instructions[:400], "program_ready": cached(p.id) is not None} for p in load_protocols()]


@app.get("/api/protocols/{proto_id}/program")
async def protocol_program(proto_id: str):
    """The protocol as a scanner program (scout, groups, timing, kV/mA, recons...), each value page-cited."""
    from protocoliq.engine.scan_program import extract, protocol_by_id

    if not protocol_by_id(proto_id):
        raise HTTPException(404, "Unknown protocol")
    try:
        return await run_in_threadpool(extract, proto_id)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Could not build the scanner program: {e}") from e


# ---------------------------------------------------------------- recommendation (SSE)


def _sse(event: str, data) -> str:
    return f"event: {event}\ndata: {json.dumps(data, default=str)}\n\n"


@app.get("/api/orders/{oid}/recommendation")
async def saved_recommendation(oid: str):
    """The saved proposal for this order, if one exists. Never calls the model."""
    from protocoliq.engine.recommend import load_cached

    order = get_order(oid)
    patient = await run_in_threadpool(get_patient, order.patient_id)
    r = await run_in_threadpool(load_cached, order, patient)
    return json.loads(r.model_dump_json()) if r else None


@app.get("/api/orders/{oid}/recommend")
async def recommend_stream(oid: str, fresh: bool = False):
    from protocoliq.engine.recommend import recommend  # imports anthropic lazily

    order = get_order(oid)
    patient = await run_in_threadpool(get_patient, order.patient_id)
    loop = asyncio.get_running_loop()
    q: asyncio.Queue = asyncio.Queue()

    def emit(ev: str, data: dict) -> None:
        loop.call_soon_threadsafe(q.put_nowait, (ev, data))

    def work() -> None:
        try:
            from protocoliq.engine.scan_program import prefetch

            r = recommend(order, patient, emit=emit, use_cache=not fresh, on_protocol=lambda pr: prefetch(pr.id))
            if r.recommendation.protocol.value:
                prefetch(r.recommendation.protocol.value["id"])
            emit("result", json.loads(r.model_dump_json()))
        except Exception as e:  # noqa: BLE001 - surfaced to the UI
            emit("error", {"message": str(e) or e.__class__.__name__})
        finally:
            emit("__end__", {})

    loop.run_in_executor(None, work)

    async def gen():
        yield _sse("stage", {"step": "patient", "label": "Read patient record"})
        while True:
            try:
                ev, data = await asyncio.wait_for(q.get(), timeout=15)
            except TimeoutError:
                yield ": keep-alive\n\n"
                continue
            if ev == "__end__":
                break
            yield _sse(ev, data)

    return StreamingResponse(gen(), media_type="text/event-stream",
                             headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


# ---------------------------------------------------------------- approve -> FHIR write-back


class Approval(BaseModel):
    exam: str
    protocol: str | None = None
    ge_numbers: str | None = None
    contrast: str  # "iodinated" | "none"
    note: str | None = None
    rationale: str | None = None
    approver: str | None = None


@app.post("/api/orders/{oid}/approve")
async def approve(oid: str, body: Approval):
    order = get_order(oid)
    patient = await run_in_threadpool(get_patient, order.patient_id)
    now = dt.datetime.now(dt.UTC).replace(microsecond=0).isoformat()
    sr_id = _sr_id(oid)
    notes = [f"Protocol: {body.protocol} (GE #{body.ge_numbers})" if body.protocol else None,
             f"IV contrast: {body.contrast}", body.note, f"ProtocolIQ rationale: {body.rationale}" if body.rationale else None]
    sr = {
        "resourceType": "ServiceRequest",
        "id": sr_id,
        "status": "active",
        "intent": "order",
        "category": [{"coding": [{"system": "http://snomed.info/sct", "code": "363679005", "display": "Imaging"}]}],
        "code": {"concept": {"text": body.exam}},
        "subject": {"reference": f"Patient/{patient.patient_id}"},
        "authoredOn": now,
        "reason": [{"concept": {"text": order.reason}}] if order.reason else [],
        "note": [{"text": n} for n in notes if n],
        # R5: supportingInfo is CodeableReference
        "supportingInfo": [{"reference": {"reference": patient.egfr.resource_ref, "display": "Latest eGFR"}}]
        if patient.egfr and patient.egfr.resource_ref else [],
    }
    prov = {
        "resourceType": "Provenance",
        "target": [{"reference": f"ServiceRequest/{sr_id}"}],
        "recorded": now,
        "activity": {"text": "Protocol approved by radiologist (ProtocolIQ proposal)"},
        "agent": [{"who": {"display": body.approver or "Radiologist (ProtocolIQ demo)"}}],
    }
    fhir_result: dict = {"ok": False}
    try:
        saved = await run_in_threadpool(fhir.put, sr)
        p = await run_in_threadpool(fhir.post, prov)
        fhir_result = {"ok": True, "service_request": f"ServiceRequest/{saved.get('id', sr_id)}",
                       "version": saved.get("meta", {}).get("versionId"), "provenance": f"Provenance/{p.get('id')}",
                       "server": FHIR_BASE_URL}
    except Exception as e:  # noqa: BLE001 - keep the approval locally and say so
        fhir_result = {"ok": False, "error": str(e)[:300]}
    record = {"at": now, **body.model_dump(), "fhir": fhir_result, "resource": sr}
    with _lock:
        _store["approvals"][oid] = record
        _save_store()
    return record


@app.delete("/api/orders/{oid}/approve")
def unapprove(oid: str):
    with _lock:
        _store["approvals"].pop(oid, None)
        _save_store()
    return {"ok": True}


# ---------------------------------------------------------------- prior imaging (SIIM DICOMweb)

DICOMWEB = FHIR_BASE_URL.rsplit("/fhir", 1)[0] + "/dicomweb"
_dicom = httpx.Client(timeout=30, headers={"apikey": SIIM_API_KEY})


@lru_cache(maxsize=64)
def _studies_for(name_query: str) -> list[dict]:
    r = _dicom.get(f"{DICOMWEB}/studies", params={"00100010": name_query, "limit": 10,
                                                   "includefield": "00081030,00080061,00080020"},
                   headers={"Accept": "application/dicom+json"})
    if r.status_code >= 400:
        return []
    out = []
    for s in r.json():
        v = lambda tag: (s.get(tag, {}).get("Value") or [None])[0]  # noqa: E731
        uid = v("0020000D")
        sr = _dicom.get(f"{DICOMWEB}/studies/{uid}/series", headers={"Accept": "application/dicom+json"})
        series = []
        for se in (sr.json() if sr.status_code < 400 else [])[:6]:
            sv = lambda tag: (se.get(tag, {}).get("Value") or [None])[0]  # noqa: E731
            suid = sv("0020000E")
            ir = _dicom.get(f"{DICOMWEB}/studies/{uid}/series/{suid}/instances",
                            params={"limit": 200}, headers={"Accept": "application/dicom+json"})
            insts = ir.json() if ir.status_code < 400 else []
            mid = insts[len(insts) // 2] if insts else None
            series.append({
                "uid": suid, "modality": sv("00080060"), "description": sv("0008103E"), "count": len(insts),
                "thumb": {"study": uid, "series": suid, "instance": (mid or {}).get("00080018", {}).get("Value", [None])[0]}
                if mid else None,
            })
        out.append({"uid": uid, "date": v("00080020"), "description": v("00081030"),
                    "modalities": (s.get("00080061", {}).get("Value") or []), "series": series})
    return out


@app.get("/api/studies/{pid}")
async def studies(pid: str):
    p = await run_in_threadpool(get_patient, pid)
    family = (p.display_name or p.name).split()[-1]
    given = (p.display_name or p.name).split()[0]
    return await run_in_threadpool(_studies_for, f"{family}^{given}*")


@app.get("/api/dicom/thumb")
async def dicom_thumb(study: str, series: str, instance: str):
    if not all(re.fullmatch(r"[0-9.]+", x) for x in (study, series, instance)):
        raise HTTPException(400, "bad uid")
    url = f"{DICOMWEB}/studies/{study}/series/{series}/instances/{instance}/frames/1/rendered"
    r = await run_in_threadpool(_dicom.get, url, headers={"Accept": "image/jpeg"})
    if r.status_code >= 400:
        raise HTTPException(r.status_code, "image not available")
    return Response(r.content, media_type=r.headers.get("content-type", "image/jpeg"),
                    headers={"Cache-Control": "private, max-age=86400"})


# ---------------------------------------------------------------- image viewer

_UID = re.compile(r"[0-9.]{1,64}")


def _check_uids(*uids: str) -> None:
    if not all(_UID.fullmatch(u or "") for u in uids):
        raise HTTPException(400, "bad uid")


def _reports(pid: str) -> list[dict]:
    out = []
    try:
        for r in fhir.search("DiagnosticReport", {"patient": pid, "_count": 100}, max_pages=2):
            cats = [c.get("code") for cc in r.get("category", []) for c in cc.get("coding", [])]
            text = (r.get("conclusion") or "").strip()
            if "RAD" not in cats and not re.search(r"\b(CT|MRI?|PET|X-?ray|mammo|ultrasound|US)\b", text + str(r.get("code")), re.I):
                continue
            if not text or text.lower().startswith("to be filled out"):
                continue
            code = r.get("code", {})
            title = code.get("text") or next((c.get("display") for c in code.get("coding", []) if c.get("display")), None)
            out.append({"id": r["id"], "date": (r.get("effectiveDateTime") or r.get("issued") or "")[:10],
                        "title": title if title and title != "Unknown" else "Report", "text": text,
                        "category": "Pathology" if "SP" in cats else "Radiology"})
    except FhirError:
        pass
    return sorted(out, key=lambda x: x["date"], reverse=True)


@app.get("/api/imaging/{pid}")
async def imaging_index(pid: str):
    """All DICOM studies for a patient (SIIM DICOMweb), with the radiology report matched by date."""
    from protocoliq import imaging

    p = await run_in_threadpool(get_patient, pid)
    name = (p.display_name or p.name).split()
    studies = await run_in_threadpool(imaging.studies, f"{name[-1]}^{name[0]}*") if name else []
    reports = await run_in_threadpool(_reports, pid)
    words = lambda t: set(re.findall(r"[a-z]{3,}", (t or "").lower()))  # noqa: E731
    for st in studies:
        same_day = [r for r in reports if r["date"] == st["date"]]
        st["reports"] = sorted(same_day, key=lambda r: -len(words(r["title"]) & (words(st["description"]) | {m.lower() for m in st["modalities"]})))
    return {"studies": studies, "reports": reports}


@app.get("/api/imaging/series/{study}/{series}")
async def imaging_series(study: str, series: str):
    from protocoliq import imaging

    _check_uids(study, series)
    try:
        return await run_in_threadpool(imaging.series_meta, study, series)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Could not read this series: {e}") from e


@app.get("/api/imaging/thumb/{study}/{series}")
async def imaging_thumb(study: str, series: str):
    from protocoliq import imaging

    _check_uids(study, series)
    try:
        data = await run_in_threadpool(imaging.series_thumb, study, series)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"No thumbnail: {e}") from e
    return Response(data, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


@app.get("/api/imaging/frame/{study}/{series}/{instance}/{frame}")
async def imaging_frame(study: str, series: str, instance: str, frame: int, slope: float = 1.0, intercept: float = 0.0):
    """Grayscale pixels in real units (raw little-endian int16/uint16; value = stored*scale + offset)."""
    from protocoliq import imaging

    _check_uids(study, series, instance)
    try:
        data, info = await run_in_threadpool(imaging.gray_frame, study, series, instance, frame, slope, intercept)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Could not read this image: {e}") from e
    headers = {"Cache-Control": "private, max-age=86400", "Access-Control-Expose-Headers": "*",
               **{f"X-{k.capitalize()}": str(v) for k, v in info.items()}}
    return Response(data, media_type="application/octet-stream", headers=headers)


@app.get("/api/imaging/color/{study}/{series}/{instance}/{frame}")
async def imaging_color(study: str, series: str, instance: str, frame: int):
    from protocoliq import imaging

    _check_uids(study, series, instance)
    try:
        data = await run_in_threadpool(imaging.color_frame, study, series, instance, frame)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Could not read this image: {e}") from e
    return Response(data, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


# ---------------------------------------------------------------- grounded chat (SSE over POST)


class ChatTurn(BaseModel):
    question: str
    history: list[dict] = []


def _chat_stream(work) -> StreamingResponse:
    loop = asyncio.get_running_loop()
    q: asyncio.Queue = asyncio.Queue()

    def emit(ev: str, data: dict) -> None:
        loop.call_soon_threadsafe(q.put_nowait, (ev, data))

    def run() -> None:
        try:
            work(emit)
        except Exception as e:  # noqa: BLE001
            emit("error", {"message": str(e) or e.__class__.__name__})
        finally:
            emit("__end__", {})

    loop.run_in_executor(None, run)

    async def gen():
        while True:
            try:
                ev, data = await asyncio.wait_for(q.get(), timeout=15)
            except TimeoutError:
                yield ": keep-alive\n\n"
                continue
            if ev == "__end__":
                break
            yield _sse(ev, data)

    return StreamingResponse(gen(), media_type="text/event-stream", headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"})


@app.post("/api/chat/docs")
async def chat_docs(body: ChatTurn):
    from protocoliq import chat

    question = body.question.strip()[:2000]
    if not question:
        raise HTTPException(422, "Ask a question")

    def work(emit):
        context = " ".join(h.get("text", "") for h in body.history[-2:] if h.get("role") == "user")
        passages = chat.retrieve(f"{question} {context}")
        chat.answer(question, body.history, passages, chat.DOCS_SYSTEM, emit)

    return _chat_stream(work)


def _imaging_index_sync(pid: str, p: PatientSummary) -> dict | None:
    from protocoliq import imaging

    name = (p.display_name or p.name).split()
    if not name:
        return None
    studies = imaging.studies(f"{name[-1]}^{name[0]}*")
    reports = _reports(pid)
    if not studies and not reports:
        return None
    return {"studies": studies, "reports": reports}


@app.post("/api/chat/patient/{pid}")
async def chat_patient(pid: str, body: ChatTurn):
    from protocoliq import chat
    from protocoliq.engine.recommend import load_cached

    question = body.question.strip()[:2000]
    if not question:
        raise HTTPException(422, "Ask a question")
    patient = await run_in_threadpool(get_patient, pid)

    def work(emit):
        emit("stage", {"label": "Reading the record"})
        labs = _labs(pid) if pid not in _store["external_patients"] else {"egfr": [], "creatinine": []}
        imaging_idx = _imaging_index_sync(pid, patient) if not pid.startswith("ext-") else None
        orders = []
        for o in all_orders():
            if o.patient_id != pid:
                continue
            hit = load_cached(o, patient)
            approval = _store["approvals"].get(o.order_id)
            orders.append({"text": o.text, "reason": o.reason, "priority": o.priority, "setting": o.setting, "requester": o.requester,
                           "status": f"approved as {approval['exam']}" if approval else "awaiting protocol",
                           "proposal": chat.proposal_text(json.loads(hit.recommendation.model_dump_json())) if hit else None})
        sections = chat.patient_sections(patient, labs, imaging_idx, orders)
        sections += chat.contrast_sections(patient)
        hint = " ".join(o["text"] + " " + (o["reason"] or "") for o in orders)
        sources = chat.retrieve(f"{question} {hint}", k_uw=3, k_acr=3, k_contrast=2)
        chat.answer(question, body.history, sections + sources, chat.PATIENT_SYSTEM, emit)

    return _chat_stream(work)


# ---------------------------------------------------------------- evidence: the real PDF page, quote highlighted


def _pdf_target(pid: str) -> tuple[Path, int] | None:
    """Passage id -> (pdf path, 1-based page)."""
    from protocoliq.config import UW_MANUAL_PDF
    from protocoliq.kb import contrast_manual
    from protocoliq.kb.uw_manual import load_protocols

    if pid.startswith("acrcmp:") and pid.split(":", 1)[1].isdigit():
        return contrast_manual.PDF, int(pid.split(":", 1)[1])
    if pid.startswith("acrcm:"):
        a = contrast_manual.ANCHORS.get(pid.split(":", 1)[1])
        return (contrast_manual.PDF, a[0]) if a else None
    if pid.startswith("uw:"):
        _, proto_id, part = pid.split(":", 2)
        if part.startswith("p") and part[1:].isdigit():
            return UW_MANUAL_PDF, int(part[1:])
        proto = next((x for x in load_protocols() if x.id == proto_id), None)
        return (UW_MANUAL_PDF, proto.first_page) if proto else None
    return None


@lru_cache(maxsize=4)
def _open_pdf(path: str):
    import pymupdf

    return pymupdf.open(path)


def _find_quote(page, quote: str) -> list:
    quote = re.sub(r"\s+", " ", quote or "").strip()
    if not quote:
        return []
    hits = page.search_for(quote)
    if hits:
        return hits
    words = quote.split()
    out = []
    for i in range(0, len(words), 6):  # wrapped / hyphenated text: search in short runs
        chunk = " ".join(words[i : i + 6])
        if len(chunk) >= 8:
            out += page.search_for(chunk)
    return out


@lru_cache(maxsize=256)
def _render_evidence(pid: str, quote: str, full: bool) -> tuple[bytes, bool]:
    import pymupdf

    target = _pdf_target(pid)
    if not target:
        raise HTTPException(404, "No page for this passage")
    path, page_no = target
    src = _open_pdf(str(path))
    if not 1 <= page_no <= src.page_count:
        raise HTTPException(404, "Page out of range")
    one = pymupdf.open()
    one.insert_pdf(src, from_page=page_no - 1, to_page=page_no - 1)
    page = one[0]
    hits = _find_quote(page, quote)
    for r in hits:
        annot = page.add_highlight_annot(r)
        annot.set_colors(stroke=(0.18, 0.83, 0.75))
        annot.set_opacity(0.45)
        annot.update()
    clip = None
    if hits and not full:
        u = hits[0]
        for r in hits[1:]:
            u |= r
        pr = page.rect
        # Crop to the text column(s) holding the quote, so two-column pages zoom in.
        blocks = [pymupdf.Rect(b[:4]) for b in page.get_text("blocks")]
        cols = [b for b in blocks if any(b.intersects(h) for h in hits)]
        x0 = min([b.x0 for b in cols] + [u.x0]) - 14
        x1 = max([b.x1 for b in cols] + [u.x1]) + 14
        if x1 - x0 < 260:  # keep some context on narrow hits
            mid = (x0 + x1) / 2
            x0, x1 = mid - 130, mid + 130
        pad = 0.35 * (x1 - x0)  # vertical context scales with the crop width
        clip = pymupdf.Rect(max(pr.x0, x0), max(pr.y0, u.y0 - pad), min(pr.x1, x1), min(pr.y1, u.y1 + pad))
    pix = page.get_pixmap(dpi=200 if clip else 120, clip=clip)
    return pix.tobytes("jpeg", jpg_quality=82), bool(hits)


@app.get("/api/evidence/page.jpg")
async def evidence_page(pid: str, q: str = "", full: bool = False):
    if len(pid) > 200 or len(q) > 600:
        raise HTTPException(400, "too long")
    data, found = await run_in_threadpool(_render_evidence, pid, q, full)
    return Response(data, media_type="image/jpeg",
                    headers={"Cache-Control": "private, max-age=86400", "X-Quote-Found": "1" if found else "0"})


# ---------------------------------------------------------------- CDS Hooks + frontend

from protocoliq.cds import router as cds_router  # noqa: E402

app.include_router(cds_router)

if WEB_DIST.exists():
    app.mount("/assets", StaticFiles(directory=WEB_DIST / "assets"), name="assets")

    @app.get("/{path:path}")
    def spa(path: str):
        f = (WEB_DIST / path).resolve()
        if path and f.is_file() and WEB_DIST.resolve() in f.parents:
            return FileResponse(f)
        return FileResponse(WEB_DIST / "index.html", headers={"Cache-Control": "no-cache"})
