"""ProtocolIQ API + web app (FastAPI).

    uv run python main.py             # serves the API and the built frontend on $PORT (default 8000)

Endpoints (all under /api need the team cookie when APP_PASSWORD is set):
    POST /api/login                               {password}
    GET  /api/session                             -> {authed, password_required}
    GET  /api/orders                              worklist with patient brief + contrast status
    POST /api/orders                              create a custom order
    DELETE /api/orders/{id}                       cancel an order entered here
    GET  /api/patients?q=                         FHIR patient search
    GET  /api/patients/{id}                       PatientSummary + contrast decisions
    GET  /api/orders/{id}/recommend?fresh=0|1     Server-Sent Events: stage, candidates, result | error
    POST /api/orders/{id}/approve                 write ServiceRequest + Provenance to FHIR
    GET  /api/imaging/{patient_id}                DICOM studies + matched reports (the SIIM key stays server-side)
    GET  /api/status                              is patient data live from the FHIR server or from the snapshot
    /cds-services...                              CDS Hooks 2.0 (see protocoliq.cds)
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
import json
import os
import re
import threading
import time
import uuid
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request, Response
from fastapi.concurrency import run_in_threadpool
from fastapi.middleware.gzip import GZipMiddleware
from fastapi.responses import FileResponse, JSONResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from protocoliq import config, siim, worklist
from protocoliq.config import DATA_DIR, FHIR_BASE_URL, ROOT
from protocoliq.demo_orders import DEMO_ORDERS
from protocoliq.engine.contrast_rules import contrast_agent_for, evaluate_contrast, is_ct
from protocoliq.fhir.client import FhirClient, FhirError
from protocoliq.fhir.patient_summary import _display_name, build_patient_summary
from protocoliq.kb.pdf import LOCK as PDF_LOCK
from protocoliq.models import ImagingOrder, PatientSummary, age_years

WEB_DIST = ROOT / "web" / "dist"
STORE = DATA_DIR / "orders.json"
APP_PASSWORD = os.environ.get("APP_PASSWORD", "")
COOKIE = "piq_session"
_SECRET = (os.environ.get("SESSION_SECRET") or APP_PASSWORD or "dev").encode()


@asynccontextmanager
async def lifespan(_app):
    def warm():
        # The worklist is readable at once: fill every row from the saved snapshot (no network), stamped as old
        # so the live record replaces it moments later. Without a snapshot the rows fill as the server answers.
        snapshot = FhirClient(offline=True)
        for pid in {o.patient_id for o in all_orders()} - set(_store["external_patients"]):
            try:
                _patient_cache.setdefault(pid, (0.0, build_patient_summary(snapshot, pid)))
            except Exception:  # noqa: BLE001 - not in the snapshot
                pass
        # search indexes and PDFs next: the CDS hook needs them and must answer fast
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
        if os.environ.get("RAILWAY_ENVIRONMENT"):  # deployed: complete the image snapshot on this disk while the key works
            from protocoliq.snapshot import warm_images
            try:
                warm_images()
            except Exception as e:  # noqa: BLE001
                print(f"image snapshot skipped: {e}")
    def reseed_after_wipe():
        # SIIM wipes uploads at 3 AM ET; check every 20 minutes and put the worklist back
        from protocoliq.fhir.seed import needs_seed, seed
        while True:
            time.sleep(20 * 60)
            try:
                if needs_seed(fhir):
                    print(f"re-seeded {len(seed(fhir))} FHIR resources after wipe")
                    _patient_cache.clear()
                    _labs_cache.clear()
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


# /api/about feeds the public Overview page: document counts and the last eval run, no patient data
OPEN_PATHS = ("/api/login", "/api/session", "/api/health", "/api/about")


# CDS Hooks clients are often browser apps on another origin (the public sandbox, a SMART-on-FHIR EHR shell),
# so the service must answer CORS preflights. Only /cds-services is opened: it uses no cookies. /api stays same-origin.
CDS_CORS = {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, Authorization",
    "Access-Control-Max-Age": "86400",
}


@app.middleware("http")
async def require_login(request: Request, call_next):
    p = request.url.path
    if p.startswith("/api/") and p not in OPEN_PATHS and not _authed(request):
        return JSONResponse({"detail": "login required"}, status_code=401)
    if p.startswith("/cds-services"):
        if request.method == "OPTIONS":
            return Response(status_code=204, headers=CDS_CORS)
        response = await call_next(request)
        response.headers.update(CDS_CORS)
        return response
    response = await call_next(request)
    if p.startswith("/assets/") and response.status_code == 200:
        # file names carry a content hash, so a browser never needs to ask again
        response.headers["Cache-Control"] = "public, max-age=31536000, immutable"
    return response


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


@app.get("/api/status")
def status():
    """Where patient data is coming from right now: the live SIIM server, or the saved snapshot."""
    return {"fhir": siim.status(), "server": FHIR_BASE_URL, "today": config.today().isoformat()}


@lru_cache(maxsize=1)
def _about() -> dict:
    """What the knowledge base holds and how the last answer-key run went, for the overview page."""
    from protocoliq.engine.contrast_rules import is_ct
    from protocoliq.kb.acr import load_variants
    from protocoliq.kb.contrast_manual import ANCHORS
    from protocoliq.kb.uw_manual import _doc, load_protocols

    variants = load_variants()
    ct = [v for v in variants if any(is_ct(r.procedure) for r in v.procedures)]
    out: dict = {
        "acr_topics": len({v.topic_id for v in ct}), "acr_scenarios": len(ct),
        "acr_ct_rows": sum(1 for v in ct for r in v.procedures if is_ct(r.procedure)),
        "uw_protocols": len(load_protocols()), "uw_pages": _doc().page_count, "contrast_rules": len(ANCHORS),
        "orders": len(_WORKLIST) + len(DEMO_ORDERS), "eval": None,
    }
    try:
        ev = json.loads((ROOT / "eval" / "results.json").read_text())
        rows = ev.get("rows", [])
        secs = sorted(r["seconds"] for r in rows if r.get("seconds"))
        out["eval"] = {"correct": ev["correct"], "total": ev["total"], "ran": ev.get("ran"),
                       "cited": sum(1 for r in rows if r.get("protocol_cited")),
                       "median_seconds": secs[len(secs) // 2] if secs else None}
    except (OSError, ValueError, KeyError):
        pass
    return out


@app.get("/api/about")
def about(request: Request):
    base = (os.environ.get("PUBLIC_URL") or str(request.base_url)).rstrip("/")
    return {**_about(), "cds_discovery": f"{base}/cds-services", "fhir_server": FHIR_BASE_URL}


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
    tmp = STORE.with_suffix(".tmp")
    tmp.write_text(json.dumps(_store, indent=1))
    tmp.replace(STORE)  # never leave a half-written store behind


MAX_CUSTOM_ORDERS = 300  # the CDS endpoint is open to EHRs: keep what it can add bounded
_WORKLIST = worklist.orders()  # fixed at start so "ordered N hours ago" stays put while the server runs
_PRIORITY_RANK = {"stat": 0, "asap": 1, "urgent": 1, "routine": 2}


def all_orders() -> list[ImagingOrder]:
    custom = [ImagingOrder.model_validate(o) for o in _store["custom"]]
    # one list, most urgent first: a STAT order is never below a routine one, whichever set it came from
    rank = lambda o: _PRIORITY_RANK.get(o.priority or "routine", 2)  # noqa: E731
    wl = sorted(_WORKLIST, key=lambda o: (rank(o), o.order_id))
    # Orders signed in this EHR sort with the rest (newest first within a priority). Draft orders that another
    # EHR sent through the open CDS Hooks endpoint stay reachable from their card link, but go last: nobody
    # outside can push work above a STAT order.
    own = [o for o in custom[::-1] if not o.patient_id.startswith("ext-")]
    outside = [o for o in custom[::-1] if o.patient_id.startswith("ext-")]
    return sorted(own + wl + DEMO_ORDERS, key=rank) + outside


def upsert_order(o: ImagingOrder) -> None:
    """Insert or replace a custom order (used by the CDS Hooks service)."""
    with _lock:
        kept = [x for x in _store["custom"] if x["order_id"] != o.order_id] + [o.model_dump(mode="json")]
        _store["custom"] = kept[-MAX_CUSTOM_ORDERS:]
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
        if "-> 404" in str(e) or "-> 410" in str(e):
            raise HTTPException(404, "No such patient on the FHIR server") from e
        if hit:  # the server is unreachable: an older copy beats an error page (and is not retried for a minute)
            _patient_cache[pid] = (time.time() - PATIENT_TTL + 60, hit[1])
            return hit[1]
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
        decision = evaluate_contrast(p, agent, priority=o.priority)
        out["patient"] = {
            "id": p.patient_id, "name": p.display_name or p.name, "sex": p.sex,
            "age": age_years(p.birth_date, config.today()),
            "egfr": p.egfr.model_dump(mode="json") if p.egfr else None,
            "contrast": decision.decision,
            # an eGFR of 8 marked only "Precautions" looks wrong beside 14 marked "High risk": say it is the dialysis pathway
            "contrast_note": "dialysis" if decision.decision == "precautions" and any(h.rule_id == "DIALYSIS" for h in decision.hits) else None,
            "agent": agent,
        }
    return out


_loading: set[str] = set()
_pool = __import__("concurrent.futures").futures.ThreadPoolExecutor(max_workers=4)  # SIIM: <= 4 in flight


def _load_in_background(pids: set[str]) -> None:
    for pid in pids - _loading:
        _loading.add(pid)
        _pool.submit(lambda p=pid: (_safe_patient(p), _loading.discard(p)))


def _refresh_in_background(pids: set[str]) -> None:
    """Load records that are missing, and re-read the ones older than PATIENT_TTL, so an open worklist
    picks up a new lab or allergy without anyone opening the chart."""
    now = time.time()
    due = {p for p in pids - set(_store["external_patients"])
           if p not in _patient_cache or now - _patient_cache[p][0] > PATIENT_TTL}
    if due:
        _load_in_background(due)


@app.get("/api/orders")
def list_orders():
    """Never waits on FHIR: rows whose patient isn't loaded yet come back with patient=null."""
    orders = all_orders()
    _refresh_in_background({o.patient_id for o in orders})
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
    text = re.sub(r"\s+", " ", body.text).strip()[:200]
    if not text or not body.patient_id:
        raise HTTPException(422, "Patient and exam are required")
    if not is_ct(text):
        raise HTTPException(422, "ProtocolIQ covers CT only. Start the exam with \"CT\" or \"CTA\".")
    await run_in_threadpool(get_patient, body.patient_id)  # validates the patient exists
    o = ImagingOrder(order_id=f"piq-{uuid.uuid4().hex[:8]}", patient_id=body.patient_id, text=text,
                     reason=(body.reason or "").strip()[:1000] or None, authored=config.today(), status="draft")
    upsert_order(o)
    fhir_ref = await run_in_threadpool(_write_draft_order, o)
    return {**_brief(o), "fhir": fhir_ref}


@app.delete("/api/orders/{oid}")
async def cancel_order(oid: str):
    """Cancel an order that was entered in this app. Worklist and demo orders are fixed and cannot be cancelled."""
    with _lock:
        mine = next((x for x in _store["custom"] if x["order_id"] == oid), None)
        if not mine:
            raise HTTPException(404 if all(o.order_id != oid for o in all_orders()) else 409, "Only orders entered here can be cancelled")
        _store["custom"] = [x for x in _store["custom"] if x["order_id"] != oid]
        _store["approvals"].pop(oid, None)
        _save_store()
    o = ImagingOrder.model_validate(mine)
    fhir_ref = await run_in_threadpool(_write_draft_order, o, "revoked")
    return {"ok": True, "fhir": fhir_ref}


def _sr_id(oid: str) -> str:
    return re.sub(r"[^A-Za-z0-9\-.]", "-", f"protocoliq-{oid}")[:64]


def _write_draft_order(o: ImagingOrder, status: str = "draft") -> str | None:
    """The signed order lands in FHIR as a ServiceRequest awaiting the radiologist's protocol
    (status "revoked" when the order is cancelled)."""
    sr = {
        "resourceType": "ServiceRequest",
        "id": _sr_id(o.order_id),
        "status": status,
        "intent": "order",
        "category": [{"coding": [{"system": "http://snomed.info/sct", "code": "363679005", "display": "Imaging"}]}],
        "code": {"concept": {"text": o.text}},
        "subject": {"reference": f"Patient/{o.patient_id}"},
        "authoredOn": config.now().replace(microsecond=0).isoformat(),
        "reason": [{"concept": {"text": o.reason}}] if o.reason else [],
        "note": [{"text": "Cancelled before protocoling." if status == "revoked" else "Awaiting radiologist protocol (ProtocolIQ)."}],
    }
    if o.priority:
        sr["priority"] = o.priority
    if o.requester:
        sr["requester"] = {"display": o.requester}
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
    _refresh_in_background(set(by_pid))
    out = []
    for pid, orders in by_pid.items():
        ext = _store["external_patients"].get(pid)
        p = PatientSummary.model_validate(ext) if ext else _patient_cache.get(pid, (0, None))[1]
        pending = sum(1 for o in orders if o.order_id not in _store["approvals"])
        out.append({
            "id": pid,
            "name": (p.display_name or p.name) if p else None,
            "sex": p.sex if p else None,
            "age": age_years(p.birth_date, config.today()) if p else None,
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


_labs_cache: dict[str, tuple[float, dict]] = {}


def _labs(pid: str) -> dict:
    """eGFR and creatinine history, kept as long as the patient summary (a new result shows within 15 minutes)."""
    hit = _labs_cache.get(pid)
    if hit and time.time() - hit[0] < PATIENT_TTL:
        return hit[1]
    from protocoliq.fhir.patient_summary import CREATININE_LOINC, EGFR_LOINC, lab_key

    series: dict[str, list] = {"egfr": [], "creatinine": []}
    obs = fhir.search("Observation", {"patient": pid, "code": ",".join(sorted(EGFR_LOINC | CREATININE_LOINC)), "_count": 200}, max_pages=3)
    for o in obs:
        codes = {c.get("code") for c in o.get("code", {}).get("coding", [])}
        v = (o.get("valueQuantity") or {}).get("value")
        when = o.get("effectiveDateTime") or o.get("issued") or ""
        try:
            value = round(float(v), 2)
        except (TypeError, ValueError):
            continue
        if not when:
            continue
        series["egfr" if codes & EGFR_LOINC else "creatinine"].append({"date": when[:10], "value": value, "_when": when})
    for k, worse in (("egfr", "low"), ("creatinine", "high")):
        # the same order the chart summary and the contrast rules use, so the last point here is their value too
        pts = sorted(series[k], key=lambda x: lab_key(x["_when"], x["value"], worse))
        for x in pts:  # two different values recorded for the very same time: shown as a conflict, not hidden
            x["conflict"] = any(y["_when"] == x["_when"] and y["value"] != x["value"] for y in pts)
        series[k] = [{"date": x["date"], "value": x["value"], "conflict": x["conflict"]} for x in pts[-24:]]
    _labs_cache[pid] = (time.time(), series)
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
    from protocoliq.engine.scan_program import is_cached
    from protocoliq.kb.uw_manual import load_protocols

    return [{"id": p.id, "name": p.name, "ge_numbers": p.ge_numbers, "first_page": p.first_page, "last_page": p.last_page,
             "indications": p.clinical_instructions[:400], "program_ready": is_cached(p.id)} for p in load_protocols()]


@app.get("/api/protocols/{proto_id}/program")
async def protocol_program(proto_id: str, contrast: str = ""):
    """The protocol as a scanner program (scout, groups, timing, kV/mA, recons...), each value page-cited.
    `contrast=none` gives the program for a non-contrast exam: no post-contrast series, no injector."""
    from protocoliq.engine.scan_program import extract, protocol_by_id, without_contrast

    if not protocol_by_id(proto_id):
        raise HTTPException(404, "Unknown protocol")
    try:
        prog = await run_in_threadpool(extract, proto_id)
    except Exception as e:  # noqa: BLE001
        raise HTTPException(502, f"Could not build the scanner program: {e}") from e
    return without_contrast(prog) if contrast == "none" else prog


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
    from protocoliq.engine.recommend import recommend  # imports the model client lazily

    order = get_order(oid)
    patient = await run_in_threadpool(get_patient, order.patient_id)
    loop = asyncio.get_running_loop()
    q: asyncio.Queue = asyncio.Queue()

    def emit(ev: str, data: dict) -> None:
        loop.call_soon_threadsafe(q.put_nowait, (ev, data))

    def work() -> None:
        try:
            from protocoliq.engine.scan_program import prefetch

            try:
                r = recommend(order, patient, emit=emit, use_cache=not fresh, on_protocol=lambda pr: prefetch(pr.id))
            except Exception as e:  # noqa: BLE001 - model unreachable, out of credit, cut off
                from protocoliq.engine.recommend import load_fallback

                r = load_fallback(order, patient, why=(str(e) or e.__class__.__name__)[:200])
                if r is None:
                    raise
                print(f"recommend failed for {oid}, serving the saved proposal: {e}")
                emit("stage", {"step": "fallback", "label": "Model unavailable: loaded the saved proposal"})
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
    contrast: str | None = None  # "iodinated" | "none": optional, and only ever checked against the exam, never trusted
    note: str | None = None
    rationale: str | None = None
    approver: str | None = None
    contrast_acknowledged: bool = False  # the approver confirmed having reviewed a high-risk contrast finding
    evidence_acknowledged: bool = False  # ... and having checked by hand what the proposal could not ground


APPROVER = "Dr. Demo, Radiology"  # the signed-in user of the demo EHR
PARTICIPANT = "http://terminology.hl7.org/CodeSystem/provenance-participant-type"
SOURCES = ["ACR Appropriateness Criteria", "ACR Manual on Contrast Media (2026)", "UW/GE CT Protocols, Revolution Apex Elite v11"]


def _write_approval(sr: dict, prov: dict) -> dict:
    """Write the approved order and its Provenance together, and report exactly what the server now holds.

    One transaction, so the order is never active without the record of who approved it. A server that does not
    take transactions gets the two writes one after the other; if only the first lands, the result says so
    ("partial") instead of claiming nothing was written. Both resources have fixed ids, so approving again is a
    safe retry: it updates them, it does not duplicate them."""
    refs = {"service_request": f"ServiceRequest/{sr['id']}", "provenance": f"Provenance/{prov['id']}"}
    try:
        fhir.transaction([sr, prov])
        return {"ok": True, **refs, "atomic": True, "server": FHIR_BASE_URL}
    except Exception as e:  # noqa: BLE001 - no transaction support, or the server is unreachable
        first = str(e)[:300]
    wrote: dict[str, str] = {}
    error = first
    for key, r in (("service_request", sr), ("provenance", prov)):
        try:
            fhir.put(r)
            wrote[key] = refs[key]
        except Exception as e:  # noqa: BLE001 - keep the approval in the app and say what is missing
            error = str(e)[:300]
            break
    ok = len(wrote) == 2
    return {"ok": ok, **wrote, "partial": len(wrote) == 1, "atomic": False, "server": FHIR_BASE_URL, **({} if ok else {"error": error})}


def _evidence_gaps(order: ImagingOrder, patient: PatientSummary) -> list[str]:
    """What the saved proposal for this order could not ground in its sources. Never calls the model."""
    from protocoliq.engine.recommend import load_cached

    r = load_cached(order, patient)
    if not r:
        return []
    rec = r.recommendation
    gaps = []
    if rec.needs_clarification:
        return ["The order names no body region or protocol: the exam and protocol were chosen by hand."]
    if not rec.exam.value:
        gaps.append("No ACR scenario matched this indication, so the exam was not checked against ACR ratings.")
    if not rec.protocol.value:
        gaps.append("No UW protocol matched this order.")
    cited = [f for f in (rec.acr_variant, rec.exam, rec.protocol, rec.phases, *rec.settings) if f.value]
    missing = sum(1 for f in cited if f.status != "supported")
    if missing:
        gaps.append(f"{missing} cited quote{'s were' if missing > 1 else ' was'} not found on the cited page.")
    return gaps


@app.post("/api/orders/{oid}/approve")
async def approve(oid: str, body: Approval):
    order = get_order(oid)
    patient = await run_in_threadpool(get_patient, order.patient_id)
    now = config.now().replace(microsecond=0).isoformat()
    sr_id = _sr_id(oid)
    approver = body.approver or APPROVER
    # High-risk contrast is the one hard stop. The server re-runs the rules on the exam being approved, so the
    # check cannot be skipped by a client, and what was reviewed is written to the order with the approval.
    if not is_ct(body.exam):
        raise HTTPException(422, "ProtocolIQ approves CT exams only.")
    # Whether the exam uses IV contrast is read from the exam itself, never from what the caller says: a request
    # for "CT chest with IV contrast" marked contrast "none" would otherwise walk past the stop below.
    agent = contrast_agent_for(body.exam)
    if body.contrast is not None and body.contrast != agent:
        raise HTTPException(422, f"'{body.exam}' {'uses IV contrast' if agent == 'iodinated' else 'is a non-contrast exam'}; the request said contrast '{body.contrast}'.")
    decision = evaluate_contrast(patient, agent, priority=order.priority)
    risk = [h.message for h in decision.hits if h.severity != "info"] if decision.decision == "high_risk" else []
    if risk and not body.contrast_acknowledged:
        raise HTTPException(409, "IV contrast is high risk for this patient. Confirm you have reviewed it before approving.")
    # The other stop: a proposal with a gap in its evidence (no ACR scenario matched, no protocol, a quote that
    # was not found on its page) cannot be approved as if it were grounded. A found quote shows the citation is
    # real; it does not show the choice is clinically right, and a missing one means nobody has checked it yet.
    gaps = await run_in_threadpool(_evidence_gaps, order, patient)
    if gaps and not body.evidence_acknowledged:
        raise HTTPException(409, "This proposal has gaps in its evidence. Confirm you have reviewed them before approving.")
    if gaps and gaps[0].startswith("The order names no body region") and not (body.protocol and (body.note or "").strip()):
        raise HTTPException(409, "This order names no body region. Choose the protocol yourself and add a note saying which exam is meant.")
    notes = [f"Protocol: {body.protocol} (GE #{body.ge_numbers})" if body.protocol else None,
             f"IV contrast: {agent}",
             f"Contrast high risk, reviewed by {approver}: " + " ".join(risk) if risk else None,
             f"Evidence gaps, reviewed manually by {approver}: " + " ".join(gaps) if gaps else None,
             body.note, f"ProtocolIQ rationale: {body.rationale}" if body.rationale else None]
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
        "id": f"{sr_id[:59]}-prov",  # one per order, so writing it again is an update, not a duplicate
        "target": [{"reference": f"ServiceRequest/{sr_id}"}],
        "recorded": now,
        "activity": {"text": "CT protocol approved by a radiologist; drafted by decision support"},
        # who decided and what only drafted are separate agents: the radiologist verifies, the software assembles
        "agent": [
            {"type": {"coding": [{"system": PARTICIPANT, "code": "verifier", "display": "Verifier"}]}, "who": {"display": approver}},
            {"type": {"coding": [{"system": PARTICIPANT, "code": "assembler", "display": "Assembler"}]},
             "who": {"display": "ProtocolIQ (decision support software)"}},
        ],
        "entity": [{"role": "source", "what": {"display": s}} for s in SOURCES],
    }
    fhir_result = await run_in_threadpool(_write_approval, sr, prov)
    record = {"at": now, **body.model_dump(), "contrast": agent, "approver": approver, "contrast_risk": risk, "evidence_gaps": gaps, "fhir": fhir_result, "resource": sr}
    with _lock:
        _store["approvals"][oid] = record
        _save_store()
    return record


@app.delete("/api/orders/{oid}/approve")
async def unapprove(oid: str):
    order = get_order(oid)
    with _lock:
        had = _store["approvals"].pop(oid, None)
        _save_store()
    # the approval made the FHIR order active: put it back to a draft awaiting protocol
    fhir_ref = await run_in_threadpool(_write_draft_order, order) if had else None
    return {"ok": True, "fhir": fhir_ref}


# ---------------------------------------------------------------- image viewer

_UID = re.compile(r"[0-9.]{1,64}")


def _check_uids(*uids: str) -> None:
    if not all(_UID.fullmatch(u or "") for u in uids):
        raise HTTPException(400, "bad uid")


_SSN = re.compile(r"\d{3}-\d{2}-\d{4}")


def _patient_studies(p: PatientSummary) -> list[dict]:
    """The patient's DICOM studies, found by the identifiers on their FHIR record (the MRN first).
    A patient who came from another EHR has no images on the SIIM server, whatever their name is."""
    from protocoliq import imaging

    if p.patient_id.startswith("ext-"):
        return []
    ids = [i for i in dict.fromkeys([p.mrn, *p.identifiers]) if i and not _SSN.fullmatch(i)][:3]
    seen: dict[str, dict] = {}
    for pid in ids:
        for st in imaging.studies(pid):
            seen.setdefault(st["uid"], dict(st))  # copies: the cached list is shared between requests
    return sorted(seen.values(), key=lambda s: s["date"] or "", reverse=True)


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

    p = await run_in_threadpool(get_patient, pid)
    try:
        studies = await run_in_threadpool(_patient_studies, p)
    except Exception as e:  # noqa: BLE001 - rate limit, expired key, server down
        raise HTTPException(502, f"The image server did not answer ({e.__class__.__name__})") from e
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
    try:
        studies = _patient_studies(p)
    except Exception:  # noqa: BLE001 - chat still answers from the FHIR record
        studies = []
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
        try:
            labs = _labs(pid) if pid not in _store["external_patients"] else {"egfr": [], "creatinine": []}
        except FhirError:
            labs = {"egfr": [], "creatinine": []}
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
        hint = " ".join(o["text"] + " " + (o["reason"] or "") for o in orders)
        sources = chat.retrieve(f"{question} {hint}", k_uw=5, k_acr=3, k_contrast=2)
        whole_pages = {s.page for s in sources if s.id.startswith("acrcmp:")}
        # the rule excerpts, unless the whole manual page they come from was retrieved anyway
        sections += [c for c in chat.contrast_sections(patient) if c.page not in whole_pages]
        chat.answer(question, body.history, sections + sources, chat.PATIENT_SYSTEM, emit, stable=len(sections))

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
    with PDF_LOCK:  # MuPDF is not thread-safe, and these run on the request thread pool
        src = _open_pdf(str(path))
        if not 1 <= page_no <= src.page_count:
            raise HTTPException(404, "Page out of range")
        one = pymupdf.open()
        one.insert_pdf(src, from_page=page_no - 1, to_page=page_no - 1)
        page = one[0]
        hits = _find_quote(page, quote)
        for r in hits:
            annot = page.add_highlight_annot(r)
            annot.set_colors(stroke=(0.43, 0.66, 1.0))
            annot.set_opacity(0.45)
            annot.update()
        clip = None
        if hits and not full:
            u = pymupdf.Rect(hits[0])
            for r in hits[1:]:
                u |= r
            pr = page.rect
            # Crop to the text column holding the quote, so two-column pages zoom in.
            blocks = [pymupdf.Rect(b[:4]) for b in page.get_text("blocks")]
            cols = [b for b in blocks if any(b.intersects(h) for h in hits)]
            x0 = min([b.x0 for b in cols] + [u.x0])
            x1 = max([b.x1 for b in cols] + [u.x1])
            if x1 - x0 < 260:  # keep some context on narrow hits
                mid = (x0 + x1) / 2
                x0, x1 = mid - 130, mid + 130
            pad = 0.35 * (x1 - x0)  # vertical context scales with the crop width
            y0, y1 = max(pr.y0, u.y0 - pad), min(pr.y1, u.y1 + pad)
            # Lines above and below in the same column may start further left or run further right
            # (an indented bullet under full-width text): widen to them so no line is cut mid-word.
            for b in blocks:
                overlap = min(b.x1, x1) - max(b.x0, x0)
                if b.y1 > y0 and b.y0 < y1 and overlap > 0.5 * min(b.width, x1 - x0):
                    x0, x1 = min(x0, b.x0), max(x1, b.x1)
            clip = pymupdf.Rect(max(pr.x0, x0 - 14), y0, min(pr.x1, x1 + 14), y1)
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
    # Safari probes media with HEAD and byte ranges. Serve video through the
    # static handler (GET + HEAD), rather than the GET-only SPA fallback.
    if (WEB_DIST / "demo").is_dir():
        app.mount("/demo", StaticFiles(directory=WEB_DIST / "demo"), name="demo")

    @app.get("/{path:path}")
    def spa(path: str):
        if path.startswith(("api/", "cds-services", "assets/")):  # an unknown API route is a 404, not the app shell
            raise HTTPException(404, "Not found")
        f = (WEB_DIST / path).resolve()
        if path and f.is_file() and WEB_DIST.resolve() in f.parents:
            return FileResponse(f)
        if re.search(r"\.[A-Za-z0-9]{2,5}$", path):  # a missing file (favicon.ico, robots.txt) is not a page
            raise HTTPException(404, "Not found")
        return FileResponse(WEB_DIST / "index.html", headers={"Cache-Control": "no-cache"})
