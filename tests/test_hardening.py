"""Behaviour found wrong on the live site and fixed: rate limits, clock, CDS contrast warning, stale contrast."""

import datetime as dt

import httpx
import pytest

from protocoliq import siim
from protocoliq.models import ImagingOrder, LabValue, PatientSummary, age_years


@pytest.fixture(autouse=True)
def _fast(monkeypatch):
    monkeypatch.setattr(siim.time, "sleep", lambda _s: None)
    monkeypatch.setattr(siim, "_down_until", 0.0)
    monkeypatch.setattr(siim, "_denied_until", 0.0)


def _client(statuses: list[int]) -> tuple[httpx.Client, list[int]]:
    seen: list[int] = []

    def handler(_req: httpx.Request) -> httpx.Response:
        code = statuses[min(len(seen), len(statuses) - 1)]
        seen.append(code)
        return httpx.Response(code, headers={"Retry-After": "0"} if code == 429 else {}, json={})

    return httpx.Client(transport=httpx.MockTransport(handler)), seen


def test_rate_limited_request_is_retried_until_it_succeeds():
    client, seen = _client([429, 429, 200])
    r = siim.send(client, "GET", "https://example.org/x")
    assert r.status_code == 200 and seen == [429, 429, 200]


def test_gateway_errors_retry_but_a_plain_500_does_not_when_asked():
    client, seen = _client([503, 200])
    assert siim.send(client, "GET", "https://example.org/x", retry_500=False).status_code == 200
    client, seen = _client([500, 200])
    assert siim.send(client, "GET", "https://example.org/x", retry_500=False).status_code == 500
    assert seen == [500]  # "not implemented" on the image server: asking again cannot help


def test_expired_key_is_not_retried_and_marks_the_snapshot():
    client, seen = _client([401])
    assert siim.send(client, "GET", "https://example.org/x").status_code == 401
    assert seen == [401] and siim.status() == "snapshot"


def test_age_counts_birthdays_not_days():
    assert age_years(dt.date(1962, 12, 1), dt.date(2026, 11, 30)) == 63
    assert age_years(dt.date(1962, 11, 30), dt.date(2026, 11, 30)) == 64
    assert age_years(dt.date(2008, 12, 1), dt.date(2026, 11, 30)) == 17  # days // 365 said 18
    assert age_years(None, dt.date(2026, 11, 30)) is None


def test_hospital_clock_is_not_utc():
    from protocoliq import config

    assert config.now().tzinfo is not None
    assert str(config.APP_TZ) != "UTC"


def _aki_patient() -> PatientSummary:
    return PatientSummary(patient_id="p1", name="Test Patient", egfr=LabValue(value=24, date=dt.date.today()),
                          has_acute_kidney_injury=True, on_metformin=True)


@pytest.mark.corpus
def test_cds_card_warns_when_the_better_exam_needs_contrast_the_patient_should_not_simply_get(monkeypatch):
    from protocoliq import cds, server

    monkeypatch.setattr(server, "get_patient", lambda _pid: _aki_patient())
    body = {
        "fhirServer": server.FHIR_BASE_URL,
        "context": {"patientId": "p1", "draftOrders": {"entry": [{"resource": {
            "resourceType": "ServiceRequest", "id": "d1", "code": {"text": "CT abdomen and pelvis without IV contrast"},
            "reasonCode": [{"text": "Right lower quadrant pain, fever, leukocytosis. Suspected appendicitis."}]}}]}},
    }
    (card,) = cds._cards(body, "https://piq.example")
    full = card["extension"]["protocoliq"]["summary"]
    assert "with IV contrast" in full and "high risk" in full
    assert card["indicator"] == "critical"
    assert len(card["summary"]) <= 140
    assert "If changed to" in card["detail"]


def test_hook_never_calls_back_into_private_networks():
    from protocoliq.cds import HookSource, _public_https

    assert not _public_https("http://127.0.0.1:8000/fhir")
    assert not _public_https("http://169.254.169.254/latest/meta-data")
    assert not _public_https("file:///etc/passwd")
    assert HookSource({"fhirServer": "http://localhost:9999/fhir"}).server == ""


def test_saved_proposal_gets_today_s_contrast_decision(tmp_path, monkeypatch):
    """A cached proposal must not keep yesterday's contrast answer when the record has changed."""
    from protocoliq.engine import recommend as rec
    from protocoliq.engine.contrast_rules import evaluate_contrast
    from protocoliq.models import Recommendation

    monkeypatch.setattr(rec, "CACHE_DIR", tmp_path)
    order = ImagingOrder(order_id="o1", patient_id="p1", text="CT abdomen and pelvis with IV contrast", reason="pain")
    healthy = PatientSummary(patient_id="p1", name="T", egfr=LabValue(value=80, date=dt.date.today()))
    saved = rec.RecommendationResult(
        recommendation=Recommendation(order_id="o1", contrast=evaluate_contrast(healthy, "iodinated")),
        passages={}, candidates=rec.Candidates(acr=[], uw=[]), model="m", usage={}, elapsed_ms=1, created_at="now")
    assert saved.recommendation.contrast.decision == "ok"
    # same cache key (eGFR unchanged), but the lab is now 40 days old
    stale = healthy.model_copy(update={"egfr": LabValue(value=80, date=dt.date.today() - dt.timedelta(days=40))})
    (tmp_path / f"{rec.cache_key(order, stale)}.json").write_text(saved.model_dump_json())
    hit = rec.load_cached(order, stale)
    assert hit is not None and hit.cached
    assert hit.recommendation.contrast.decision == "needs_data"


def test_corrupt_cache_file_is_ignored(tmp_path, monkeypatch):
    from protocoliq.engine import recommend as rec

    monkeypatch.setattr(rec, "CACHE_DIR", tmp_path)
    order = ImagingOrder(order_id="o1", patient_id="p1", text="CT head without IV contrast")
    p = PatientSummary(patient_id="p1", name="T")
    (tmp_path / f"{rec.cache_key(order, p)}.json").write_text('{"recommendation": ')
    assert rec.load_cached(order, p) is None


def test_pdf_report_is_found_inside_a_dicom_object(monkeypatch):
    from protocoliq import imaging

    pdf = b"%PDF-1.4\n1 0 obj\n<<>>\nendobj\ntrailer\n<<>>\n%%EOF"
    body = b"--b\r\nContent-Type: application/dicom\r\n\r\nDICM....." + pdf + b"\x00\x00\r\n--b--"
    resp = httpx.Response(200, headers={"content-type": 'multipart/related; type="application/dicom"; boundary=b'}, content=body,
                          request=httpx.Request("GET", "https://example.org"))
    monkeypatch.setattr(imaging, "_get", lambda *_a, **_k: resp)
    imaging._pdf_bytes.cache_clear()
    assert imaging._pdf_bytes("1.2", "3.4", "5.6") == pdf
    imaging._pdf_bytes.cache_clear()


def test_unknown_api_route_is_a_404_not_the_app_shell():
    from fastapi.testclient import TestClient

    from protocoliq import server

    if not server.WEB_DIST.exists():
        pytest.skip("frontend not built")
    client = TestClient(server.app)  # not used as a context manager: that would start the warm-up and seeding threads
    client.cookies.set(server.COOKIE, server._token())
    assert client.get("/api/does-not-exist").status_code == 404
    assert client.get("/assets/gone-after-a-deploy.js").status_code == 404
    assert client.get("/api/status").json()["fhir"] in ("live", "snapshot", "unknown")


@pytest.mark.corpus
def test_library_chat_reads_the_matching_protocol_whole():
    """The timing, contrast and recon tables of one protocol sit on different pages: all of them are retrieved."""
    from protocoliq import chat
    from protocoliq.kb.uw_manual import load_protocols

    ids = [p.id for p in chat.retrieve("What are the scan phases and delays for the UW pancreas protocol?") if p.id.startswith("uw:")]
    proto = next(p for p in load_protocols() if p.id == "abd-pancreas-cancer-dual-energy-under-250-lbs")
    for pg in range(proto.first_page, proto.last_page + 1):
        assert f"uw:{proto.id}:p{pg}" in ids
    heavy = [p.id for p in chat.retrieve("pancreas protocol for a patient over 250 lbs") if p.id.startswith("uw:")]
    assert heavy[0].startswith("uw:abd-pancreas-cancer-neoplasm-screening-over-250-lbs:")


def test_short_value_is_verified_only_under_its_heading():
    from protocoliq.engine.validate import check_field
    from protocoliq.models import CitedField, Passage

    page = {"p": Passage(id="p", doc="UW", text="IV Contrast\nIohexol 350\nOral Contrast\nNone\nPre-Scan Instructions\nNone")}
    f = CitedField(value={"label": "Oral contrast", "value": "None"}, citation_id="p", quote="None")
    assert check_field(f, page).status == "unsupported"  # "None" alone proves nothing
    assert check_field(f, page, label="Oral contrast").status == "supported"
    assert check_field(f, page, label="Bolus tracking").status == "unsupported"
    whole = f.model_copy(update={"quote": "Oral Contrast\nNone"})
    assert check_field(whole, page).status == "supported"


def test_cds_matching_respects_body_region_and_order_shorthand():
    from protocoliq.cds import _sim

    assert _sim("CT abdomen with IV contrast", "CT abdomen and pelvis with IV contrast") == 0
    assert _sim("CT ABDOMEN PELVIS W IV CONTRAST", "CT abdomen and pelvis with IV contrast") > 0.7
    assert _sim("CT HEAD W/ O IV CONTRAST", "CT head without IV contrast") == 1
    assert _sim("STROKE CODE- CT ANGIO HEAD, NECK W PERFUSION", "CT head without IV contrast") == 0  # a CTA is not a CT


def test_cds_endpoints_answer_cors_preflight_and_reject_bad_json():
    from fastapi.testclient import TestClient

    from protocoliq import server

    c = TestClient(server.app)
    pre = c.options("/cds-services/protocoliq-order-select", headers={"Origin": "https://sandbox.cds-hooks.org", "Access-Control-Request-Method": "POST"})
    assert pre.status_code == 204 and pre.headers["access-control-allow-origin"] == "*"
    assert c.get("/cds-services", headers={"Origin": "https://ehr.example"}).headers["access-control-allow-origin"] == "*"
    assert c.post("/cds-services/protocoliq-order-select", content="{nope", headers={"Content-Type": "application/json"}).status_code == 400
    assert "access-control-allow-origin" not in c.get("/api/health").headers  # the app's own API stays same-origin


@pytest.mark.corpus
def test_cancer_history_finds_the_oncology_scenario_without_displacing_the_rest():
    from protocoliq.engine.recommend import cancer_history, gather_candidates
    from protocoliq.models import CodedItem

    p = PatientSummary(patient_id="p", name="T", conditions=[
        CodedItem(display="Squamous cell carcinoma of the tonsil, treated"), CodedItem(display="Benign neoplasm of skin"), CodedItem(display="Hypertension")])
    assert cancer_history(p) == "Squamous cell carcinoma of the tonsil, treated"
    order = ImagingOrder(order_id="o", patient_id="p", text="CT NECK W IV CONTRAST", reason="Metastatic disease evaluation")
    base, _, _ = gather_candidates(order)
    with_history, _, _ = gather_candidates(order, history=cancer_history(p))
    assert [v.id for v in with_history[:8]] == [v.id for v in base[:8]]  # what search found first stays first
    assert not any("Head and Neck Cancer" in v.topic for v in base)
    assert any("Head and Neck Cancer" in v.topic for v in with_history)


def test_images_are_never_looked_up_for_a_patient_from_another_ehr(monkeypatch):
    from protocoliq import imaging, server

    monkeypatch.setattr(imaging, "studies", lambda _pid: (_ for _ in ()).throw(AssertionError("must not query")))
    ext = PatientSummary(patient_id="ext-abc", name="Joe SIIM", identifiers=["TCGA-17-Z058"])
    assert server._patient_studies(ext) == []


def test_saved_proposal_is_served_only_for_the_same_order_and_is_labelled(tmp_path, monkeypatch):
    from protocoliq.engine import recommend as rec
    from protocoliq.engine.contrast_rules import evaluate_contrast
    from protocoliq.models import Recommendation

    monkeypatch.setattr(rec, "FALLBACK_DIR", tmp_path)
    order = ImagingOrder(order_id="o1", patient_id="p1", text="CT abdomen and pelvis with IV contrast", reason="pain")
    p = PatientSummary(patient_id="p1", name="T", egfr=LabValue(value=80, date=dt.date.today()))
    saved = rec.RecommendationResult(
        recommendation=Recommendation(order_id="o1", contrast=evaluate_contrast(p, "iodinated")),
        passages={}, candidates=rec.Candidates(acr=[], uw=[]), model="m", usage={}, elapsed_ms=1, created_at="2026-12-01T00:00:00")
    rec.save_fallback(order, saved)
    aki = p.model_copy(update={"has_acute_kidney_injury": True})
    hit = rec.load_fallback(order, aki, why="credit balance too low")
    assert hit and hit.fallback_reason == "credit balance too low"
    assert hit.recommendation.contrast.decision == "high_risk"  # rules re-run on the record as it is now
    edited = order.model_copy(update={"reason": "something else entirely"})
    assert rec.load_fallback(edited, p, why="x") is None


def test_an_order_that_already_includes_the_rated_exam_is_kept_not_narrowed():
    from protocoliq.engine.contrast_rules import order_covers
    from protocoliq.engine.recommend import suggests_change

    assert order_covers("STROKE CODE- CT ANGIO HEAD, NECK W PERFUSION", "CTA head with IV contrast")
    assert order_covers("CT ABDOMEN PELVIS W IV CONTRAST", "CT abdomen with IV contrast multiphase")
    assert not order_covers("CT abdomen without IV contrast", "CT abdomen with IV contrast multiphase")  # contrast differs
    assert not order_covers("CT chest with IV contrast", "CTA pulmonary arteries with IV contrast")  # a CTA is another exam
    assert not order_covers("CT abdomen with IV contrast", "CT abdomen and pelvis with IV contrast")  # the order lacks the pelvis
    # unrated combined order whose parts are rated: keep it
    assert not suggests_change("STROKE CODE- CT ANGIO HEAD, NECK W PERFUSION", None, False, "CTA head with IV contrast", 9)
    # rated low, better exam of another kind: change
    assert suggests_change("CT chest with IV contrast", 2, True, "CTA pulmonary arteries with IV contrast", 9)
    assert suggests_change("CT abdomen and pelvis with IV contrast", 2, True, "CT abdomen and pelvis without IV contrast", 9)
    assert not suggests_change("CT head without IV contrast", 9, True, "CT head without IV contrast", 9)


@pytest.mark.corpus
def test_sibling_scenarios_take_turns_between_topics():
    from protocoliq.engine.recommend import gather_candidates

    order = ImagingOrder(order_id="o", patient_id="p", text="CTA head and neck with IV contrast",
                         reason="Sudden left-sided weakness and slurred speech. Last known well 1 hour ago.")
    variants, _, _ = gather_candidates(order)
    assert any(v.topic.startswith("Cerebrovascular Diseases-Stroke") and "suspected acute" in v.text.lower() for v in variants)


@pytest.mark.corpus
def test_cds_card_admits_when_the_rating_depends_on_the_scenario(monkeypatch):
    """Head strike on anticoagulation: keyword search ties the plain trauma scenarios (CT head rated 9) with the
    vascular-injury ones (rated 5). The card must not tell the clinician to switch to a CTA."""
    from protocoliq import cds, server

    monkeypatch.setattr(server, "get_patient", lambda _pid: PatientSummary(patient_id="p1", name="T", birth_date=dt.date(1960, 1, 1)))
    body = {"fhirServer": server.FHIR_BASE_URL, "context": {"patientId": "p1", "draftOrders": {"entry": [{"resource": {
        "resourceType": "ServiceRequest", "id": "d1", "code": {"text": "CT head without IV contrast"},
        "reasonCode": [{"text": "Fall at home with head strike, on anticoagulation. Check for intracranial hemorrhage."}]}}]}}}
    (card,) = cds._cards(body, "https://piq.example")
    assert "depending on the exact scenario" in card["extension"]["protocoliq"]["summary"]
    assert "suggestions" not in card and card["indicator"] == "info"
    # an unambiguous case still gets its advice
    body["context"]["draftOrders"]["entry"][0]["resource"].update(
        code={"text": "CT chest with IV contrast"},
        reasonCode=[{"text": "Acute shortness of breath, tachycardia. Suspected pulmonary embolism, high pretest probability."}])
    (card,) = cds._cards(body, "https://piq.example")
    assert card["suggestions"][0]["label"] == "Change to CTA pulmonary arteries with IV contrast"


def _approval_client(tmp_path, monkeypatch, patient, order, written, *, transaction=True, fail=()):
    """The approve endpoint with the FHIR server and the saved proposal replaced by fakes."""
    from fastapi.testclient import TestClient

    from protocoliq import server
    from protocoliq.fhir.client import FhirError

    def put(r):
        if r["resourceType"] in fail:
            raise FhirError(f"PUT {r['resourceType']} -> 500")
        written.append(r)
        return {"id": r["id"]}

    def tx(rs):
        if not transaction:
            raise FhirError("POST  -> 400 transactions not supported")
        written.extend(rs)
        return {}

    monkeypatch.setattr(server, "get_order", lambda _oid: order)
    monkeypatch.setattr(server, "get_patient", lambda _pid: patient)
    monkeypatch.setattr(server.fhir, "put", put)
    monkeypatch.setattr(server.fhir, "transaction", tx)
    monkeypatch.setattr(server, "_evidence_gaps", lambda _o, _p: [])
    monkeypatch.setattr(server, "STORE", tmp_path / "orders.json")
    monkeypatch.setitem(server._store, "approvals", {})
    client = TestClient(server.app)
    client.cookies.set(server.COOKIE, server._token())
    return client, server


CT_AP = ImagingOrder(order_id="t-ack", patient_id="p1", text="CT abdomen and pelvis with IV contrast", priority="routine")


def test_high_risk_contrast_cannot_be_approved_without_the_radiologist_s_acknowledgment(tmp_path, monkeypatch):
    """The one hard stop. The server re-runs the rules, so a client cannot skip it; what was reviewed is written
    to the order, and the Provenance names the radiologist and the software as separate agents."""
    written: list[dict] = []
    client, server = _approval_client(tmp_path, monkeypatch, _aki_patient(), CT_AP, written)
    body = {"exam": CT_AP.text, "protocol": "Abd/Pelvis", "ge_numbers": "6.1"}

    assert client.post("/api/orders/t-ack/approve", json=body).status_code == 409
    assert written == [] and "t-ack" not in server._store["approvals"]

    r = client.post("/api/orders/t-ack/approve", json={**body, "contrast_acknowledged": True})
    assert r.status_code == 200 and r.json()["contrast_risk"] and r.json()["contrast"] == "iodinated"
    assert r.json()["fhir"]["ok"] and r.json()["fhir"]["atomic"]
    sr, prov = written
    assert any("Contrast high risk, reviewed by" in n["text"] for n in sr["note"])
    assert [a["type"]["coding"][0]["code"] for a in prov["agent"]] == ["verifier", "assembler"]
    assert prov["target"][0]["reference"] == f"ServiceRequest/{sr['id']}" and prov["id"]

    # the same patient, approved for a non-contrast exam: nothing to acknowledge
    written.clear()
    ok = client.post("/api/orders/t-ack/approve", json={**body, "exam": "CT abdomen and pelvis without IV contrast"})
    assert ok.status_code == 200 and ok.json()["contrast_risk"] == [] and ok.json()["contrast"] == "none"


def test_contrast_is_read_from_the_exam_not_from_what_the_caller_claims(tmp_path, monkeypatch):
    """A contrast exam labelled contrast "none" must not walk past the high-risk stop."""
    written: list[dict] = []
    client, server = _approval_client(tmp_path, monkeypatch, _aki_patient(), CT_AP, written)
    lie = {"exam": "CT chest WITH IV contrast", "contrast": "none", "contrast_acknowledged": False}
    assert client.post("/api/orders/t-ack/approve", json=lie).status_code == 422
    assert client.post("/api/orders/t-ack/approve", json={"exam": "CT chest WITH IV contrast"}).status_code == 409
    assert client.post("/api/orders/t-ack/approve", json={"exam": "CTA chest", "contrast": "none"}).status_code == 422
    assert client.post("/api/orders/t-ack/approve", json={"exam": "MRI abdomen", "contrast": "none"}).status_code == 422
    assert written == [] and server._store["approvals"] == {}
    honest = client.post("/api/orders/t-ack/approve", json={"exam": "CT chest WITH IV contrast", "contrast": "iodinated", "contrast_acknowledged": True})
    assert honest.status_code == 200 and honest.json()["contrast"] == "iodinated"


def test_a_proposal_with_evidence_gaps_needs_a_manual_review_to_approve(tmp_path, monkeypatch):
    written: list[dict] = []
    healthy = PatientSummary(patient_id="p1", name="T", egfr=LabValue(value=90, date=dt.date.today()))
    order = ImagingOrder(order_id="t-gap", patient_id="p1", text="CT head without IV contrast")
    client, server = _approval_client(tmp_path, monkeypatch, healthy, order, written)
    monkeypatch.setattr(server, "_evidence_gaps", lambda _o, _p: ["No ACR scenario matched this indication, so the exam was not checked against ACR ratings."])
    assert client.post("/api/orders/t-gap/approve", json={"exam": order.text}).status_code == 409
    r = client.post("/api/orders/t-gap/approve", json={"exam": order.text, "evidence_acknowledged": True})
    assert r.status_code == 200 and r.json()["evidence_gaps"]
    assert any("Evidence gaps, reviewed manually by" in n["text"] for n in written[0]["note"])


def test_a_half_written_approval_says_exactly_what_the_fhir_server_holds(tmp_path, monkeypatch):
    """No transaction support and the Provenance write fails: the order IS active on the server, so the result
    must not read as "nothing was written". Both ids are fixed, so approving again is a safe retry."""
    written: list[dict] = []
    healthy = PatientSummary(patient_id="p1", name="T", egfr=LabValue(value=90, date=dt.date.today()))
    client, _server = _approval_client(tmp_path, monkeypatch, healthy, CT_AP, written, transaction=False, fail=("Provenance",))
    f = client.post("/api/orders/t-ack/approve", json={"exam": CT_AP.text}).json()["fhir"]
    assert f["ok"] is False and f["partial"] is True and f["service_request"].startswith("ServiceRequest/") and "provenance" not in f
    assert [r["resourceType"] for r in written] == ["ServiceRequest"]

    written.clear()
    client, _server = _approval_client(tmp_path, monkeypatch, healthy, CT_AP, written, transaction=False)
    again = client.post("/api/orders/t-ack/approve", json={"exam": CT_AP.text}).json()["fhir"]
    assert again["ok"] and not again["partial"] and [r["id"] for r in written] == [again["service_request"].split("/")[1], again["provenance"].split("/")[1]]

    written.clear()
    client, _server = _approval_client(tmp_path, monkeypatch, healthy, CT_AP, written, transaction=False, fail=("ServiceRequest", "Provenance"))
    none = client.post("/api/orders/t-ack/approve", json={"exam": CT_AP.text}).json()["fhir"]
    assert none["ok"] is False and none["partial"] is False and written == []


@pytest.mark.corpus
def test_cds_card_offers_but_does_not_recommend_a_change_to_a_high_risk_contrast_exam(monkeypatch):
    from protocoliq import cds, server

    monkeypatch.setattr(server, "get_patient", lambda _pid: _aki_patient())
    body = {
        "fhirServer": server.FHIR_BASE_URL,
        "context": {"patientId": "p1", "draftOrders": {"entry": [{"resource": {
            "resourceType": "ServiceRequest", "id": "d1", "code": {"text": "CT abdomen and pelvis without IV contrast"},
            "reasonCode": [{"text": "Right lower quadrant pain, fever, leukocytosis. Suspected appendicitis."}]}}]}},
    }
    (card,) = cds._cards(body, "https://piq.example")
    assert card["suggestions"][0]["isRecommended"] is False
    assert "Consider" not in card["extension"]["protocoliq"]["summary"]


def test_a_change_is_only_proposed_to_an_exam_acr_calls_usually_appropriate():
    """Major trauma: "CT whole body" is rated 6 (may be appropriate). The order is kept, as the order-entry card does."""
    from protocoliq.engine.recommend import suggests_change

    assert not suggests_change("CT chest abdomen and pelvis with IV contrast", None, False, "CT whole body with IV contrast", 6)
    assert suggests_change("CT chest with IV contrast", 1, True, "CT chest without IV contrast screening", 9)
    assert suggests_change("CT abdomen with IV contrast", None, False, "CT abdomen and pelvis with IV contrast", 7)


# ---------------------------------------------------------------- the public CDS Hooks endpoint


def _hook(text: str, reason: str | None, *, age: int = 46, patient_id: str = "ext1", prefetch: dict | None = None, **order) -> dict:
    born = (dt.date.today() - dt.timedelta(days=age * 365 + 200)).isoformat()
    sr = {"resourceType": "ServiceRequest", "code": {"text": text}, **({"reasonCode": [{"text": reason}]} if reason else {}), **order}
    return {
        "hook": "order-select", "fhirServer": "https://ehr.example.org/fhir",
        "context": {"patientId": patient_id, "draftOrders": {"resourceType": "Bundle", "entry": [{"resource": sr}]}},
        "prefetch": prefetch if prefetch is not None else {
            "patient": {"resourceType": "Patient", "id": patient_id, "birthDate": born, "gender": "female"},
            "conditions": {"resourceType": "Bundle", "entry": []}, "allergies": {"resourceType": "Bundle", "entry": []},
            "medications": {"resourceType": "Bundle", "entry": []}, "labs": {"resourceType": "Bundle", "entry": []}},
    }


@pytest.fixture
def cds_app(tmp_path, monkeypatch):
    """The app with empty stores and no way out to another EHR's FHIR server."""
    from fastapi.testclient import TestClient

    from protocoliq import cds, server

    monkeypatch.setattr(cds, "_public_https", lambda _url: False)  # prefetch only
    monkeypatch.setattr(server, "STORE", tmp_path / "orders.json")
    monkeypatch.setitem(server._store, "custom", [])
    monkeypatch.setitem(server._store, "external_patients", {})
    return TestClient(server.app), cds, server


@pytest.mark.corpus
def test_a_cds_preview_writes_nothing_and_only_a_trusted_signed_order_joins_the_worklist(cds_app, monkeypatch):
    client, cds, server = cds_app
    body = _hook("CT abdomen and pelvis with IV contrast", "Right lower quadrant pain and fever. Suspected appendicitis. marker-7c1e")
    before = (len(server.all_orders()), dict(server._store["external_patients"]), set(server._patient_cache))

    for service in ("protocoliq-order-select", "protocoliq-order-sign"):  # public callers: a preview either way
        r = client.post(f"/cds-services/{service}", json=body)
        (card,) = r.json()["cards"]
        assert r.status_code == 200 and "8/9" in card["summary"]
        assert all("/#/order/" not in link["url"] for link in card["links"]) and "nothing was saved" in card["detail"]
    assert (len(server.all_orders()), server._store["external_patients"], set(server._patient_cache)) == before
    assert not (server.STORE).exists()

    # the ingestion token is not configured: even a caller that sends one adds nothing
    client.post("/cds-services/protocoliq-order-sign", json=body, headers={"Authorization": "Bearer guess"})
    assert len(server.all_orders()) == before[0]

    monkeypatch.setattr(cds, "INGEST_TOKEN", "s3cret-for-this-test")
    client.post("/cds-services/protocoliq-order-select", json=body, headers={"Authorization": "Bearer s3cret-for-this-test"})
    assert len(server.all_orders()) == before[0]  # order-select never writes, whoever calls
    client.post("/cds-services/protocoliq-order-sign", json=body, headers={"Authorization": "Bearer wrong"})
    assert len(server.all_orders()) == before[0]
    for _ in range(3):  # the EHR retries a signed order: one order, not three
        r = client.post("/cds-services/protocoliq-order-sign", json=body, headers={"Authorization": "Bearer s3cret-for-this-test"})
    (card,) = r.json()["cards"]
    assert len(server.all_orders()) == before[0] + 1 and len(server._store["external_patients"]) == 1
    assert "/#/order/ehr-" in card["links"][0]["url"]
    assert server.all_orders()[-1].order_id.startswith("ehr-")  # and it sorts below the hospital's own worklist


@pytest.mark.corpus
@pytest.mark.parametrize(
    "age, exam, reason, topic, why",
    [
        # the five wrong matches reported from the live endpoint, and paraphrases next to them
        (46, "CT abdomen and pelvis with IV contrast", "RLQ pain, suspected appendicitis", "Right Lower Quadrant Pain", None),
        (46, "CT abdomen and pelvis with IV contrast", "Fever and pain in the right lower quadrant, concern for appendicitis", "Right Lower Quadrant Pain", None),
        (8, "CT abdomen and pelvis with IV contrast", "RLQ pain, suspected appendicitis", None, "pediatric"),
        (5, "CT head without contrast", "Minor head trauma, GCS 15", None, "pediatric"),
        (56, "CT head without contrast", "Minor head trauma, GCS 15", "Head Trauma", None),
        (46, "CT chest with IV contrast", "Suspected pulmonary embolism", "Suspected Pulmonary Embolism", None),
        (46, "CT", "pain", None, "no_region"),
        (46, "CT with contrast", "Left flank pain, suspected kidney stone", None, "no_region"),
        (46, "CT abdomen and pelvis with IV contrast", "pain", None, "no_indication"),
        (46, "CT abdomen and pelvis with IV contrast", "Abdominal pain", None, "no_indication"),
        (46, "CT abdomen and pelvis with IV contrast", None, None, "no_indication"),
        (46, "CT knee without IV contrast", "Fall, twisting injury to the knee, cannot bear weight", "Acute Trauma to the Knee", None),
    ],
)
def test_the_fast_matcher_abstains_instead_of_guessing(age, exam, reason, topic, why):
    from protocoliq import cds

    born = dt.date.today() - dt.timedelta(days=age * 365 + 200)
    patient = PatientSummary(patient_id="p", name="T", birth_date=born, egfr=LabValue(value=90, date=dt.date.today()))
    a = cds.quick_assessment(ImagingOrder(order_id="o", patient_id="p", text=exam, reason=reason), patient)
    assert a["why"] == why and (a["variant"].topic if a["variant"] else None) == topic
    if why:  # no scenario: no rating, no better exam, nothing to click
        assert a["ordered"] is None and a["best"] is None and not a["agree"]
    for v, _score in cds.match_scenarios(ImagingOrder(order_id="o", patient_id="p", text=exam, reason=reason), patient)[0]:
        said = f"{reason} {exam}".lower()
        assert "pregnan" not in v.search_text().lower() or "pregnan" in said
        assert not cds.re.search(r"penetrating|blunt", v.search_text(), cds.re.I) or cds.re.search(r"traum|injur|fall|collision", said)


@pytest.mark.corpus
def test_a_pregnancy_scenario_needs_the_order_to_say_so_and_uncertain_matches_offer_no_change(cds_app):
    client, cds, _server = cds_app
    patient = PatientSummary(patient_id="p", name="T", birth_date=dt.date(1990, 1, 1), egfr=LabValue(value=90, date=dt.date.today()))
    plain = cds.quick_assessment(ImagingOrder(order_id="o", patient_id="p", text="CT chest with IV contrast", reason="Suspected pulmonary embolism"), patient)
    assert "Pregnant" not in plain["variant"].text and not plain["agree"]  # the PE scenarios disagree on CTA: no one-click change
    preg = cds.quick_assessment(ImagingOrder(order_id="o", patient_id="p", text="CT chest with IV contrast", reason="Suspected pulmonary embolism, 24 weeks pregnant"), patient)
    assert "Pregnant" in preg["variant"].text

    (card,) = client.post("/cds-services/protocoliq-order-select", json=_hook("CT chest with IV contrast", "Suspected pulmonary embolism")).json()["cards"]
    assert "suggestions" not in card and "Consider" not in card["summary"]
    (card,) = client.post("/cds-services/protocoliq-order-select", json=_hook("CT", "pain")).json()["cards"]
    assert "does not name a body region" in card["summary"] and "suggestions" not in card
    (card,) = client.post("/cds-services/protocoliq-order-select", json=_hook("CT head without contrast", "Minor head trauma, GCS 15", age=5)).json()["cards"]
    assert "under 18" in card["summary"] and "/9" not in card["summary"] and "suggestions" not in card


@pytest.mark.corpus
def test_incomplete_prefetch_never_crashes_the_hook_or_reads_as_a_normal_record(cds_app):
    client, _cds, _server = cds_app
    post = lambda body: client.post("/cds-services/protocoliq-order-select", json=body)  # noqa: E731
    exam, reason = "CT abdomen and pelvis with IV contrast", "Right lower quadrant pain and fever. Suspected appendicitis."
    pt = {"resourceType": "Patient", "id": "ext1", "birthDate": "1975-03-02"}

    # resources without ids (the reported crash), still usable: metformin is read, eGFR 22 is high risk
    pre = {"patient": pt,
           "medications": {"resourceType": "Bundle", "entry": [{"resource": {"resourceType": "MedicationRequest", "medicationCodeableConcept": {"text": "Metformin 500 mg"}}}]},
           "allergies": {"resourceType": "Bundle", "entry": [{"resource": {"resourceType": "AllergyIntolerance", "code": {"text": "Iodinated contrast media"}, "reaction": [{"severity": "severe"}]}}]},
           "conditions": {"resourceType": "Bundle", "entry": [{"resource": {"resourceType": "Condition", "code": {"text": "Chronic kidney disease stage 4"}}}]},
           "labs": {"resourceType": "Bundle", "entry": [{"resource": {"resourceType": "Observation", "code": {"coding": [{"system": "http://loinc.org", "code": "33914-3"}]},
                                                                      "valueQuantity": {"value": 22}, "effectiveDateTime": dt.date.today().isoformat()}}]}}
    r = post(_hook(exam, reason, prefetch=pre))
    (card,) = r.json()["cards"]
    assert r.status_code == 200 and card["indicator"] == "critical" and "metformin" in card["detail"].lower() and "severe reaction" in card["detail"]

    # nothing but the patient was sent: not "no allergies, normal kidneys" but "needs an eGFR", and the card says what is missing
    r = post(_hook(exam, reason, prefetch={"patient": pt}))
    (card,) = r.json()["cards"]
    assert r.status_code == 200 and "Needs a current eGFR" in card["summary"]
    assert "Not received or not readable" in card["detail"] and "AllergyIntolerance" in card["detail"] and "Observation" in card["detail"]

    # an allergy entry that cannot be interpreted is flagged, not dropped
    bad = {**pre, "allergies": {"resourceType": "Bundle", "entry": [{"resource": {"resourceType": "AllergyIntolerance", "code": "iodine", "reaction": "hives"}}]}}
    r = post(_hook(exam, reason, prefetch=bad))
    (card,) = r.json()["cards"]
    assert r.status_code == 200 and "allergy record could not be read" in card["detail"] and "AllergyIntolerance" in card["detail"]

    # junk in every slot: a controlled answer, never a 500 and never a reassuring card
    for junk in ({"patient": "x", "labs": [], "allergies": 7, "medications": {"entry": "no"}, "conditions": None}, "nonsense", []):
        r = post(_hook(exam, reason, prefetch=junk))  # type: ignore[arg-type]
        assert r.status_code == 200 and all("normal" not in c["summary"].lower() for c in r.json()["cards"])
    for body in ({"context": {"patientId": 5, "draftOrders": "x"}}, {"context": []}, {"context": {"patientId": "p", "draftOrders": {"entry": [None, 3, {"resource": None}]}}}):
        assert post(body).status_code == 200


def test_resources_without_ids_build_a_summary_and_unreadable_ones_are_recorded():
    from protocoliq.engine.contrast_rules import evaluate_contrast
    from protocoliq.fhir.patient_summary import build_patient_summary

    class Source:
        data = {
            "Condition": [{"code": {"text": "Acute kidney injury"}}],
            "AllergyIntolerance": [{"code": {"text": "Shellfish"}}, {"code": 12, "reaction": "x"}],
            "MedicationRequest": [{"medicationCodeableConcept": {"text": "Metformin"}}],
            "Observation": [{"code": {"coding": [{"code": "33914-3"}]}, "valueQuantity": {"value": "not a number"}}, "junk"],
            "ImagingStudy": [{"started": "2024-01-01"}],
        }

        def read(self, _kind, rid):
            return {"resourceType": "Patient", "id": rid}

        def search(self, kind, _params=None, max_pages=1):
            return iter(self.data.get(kind, []))

    p = build_patient_summary(Source(), "p1")
    assert p.on_metformin and p.has_acute_kidney_injury and p.egfr is None and p.unreadable == ["AllergyIntolerance"]
    assert all(x.resource_ref is None for x in [*p.conditions, *p.medications, *p.allergies, *p.prior_imaging])
    d = evaluate_contrast(p, "iodinated")
    assert "ALLERGY_UNREADABLE" in {h.rule_id for h in d.hits} and d.decision == "high_risk"


# ---------------------------------------------------------------- an order too vague to protocol


@pytest.mark.corpus
def test_an_order_with_no_body_region_is_not_given_to_the_model():
    """Only anatomy and protocol words the ACR exam list or the UW protocol names use make an exam specific:
    an arbitrary word ("unspecified", "please", "pain") is not an exam."""
    from protocoliq.engine.recommend import underspecified

    def o(text):
        return ImagingOrder(order_id="o", patient_id="p", text=text, reason="pain")

    vague = ("CT", "CT with contrast", "CTA", "CT scan W IV CONTRAST", "CT unspecified exam", "CT please", "CT pain", "CT cancer follow-up", "CT trauma")
    named = ("CT FLANK PAIN", "CT head", "CT urography", "CT ABDOMEN PELVIS W IV CONTRAST", "CT C/A/P", "CT stone protocol", "CT PE protocol",
             "STROKE CODE- CT ANGIO HEAD, NECK W PERFUSION", "CTA coronary arteries", "CT enterography", "CT TAVR")
    assert [t for t in vague if not underspecified(o(t))] == []
    assert [t for t in named if underspecified(o(t))] == []
    from protocoliq import worklist
    from protocoliq.demo_orders import DEMO_ORDERS

    assert [x.text for x in worklist.orders() + DEMO_ORDERS if underspecified(x)] == []  # no real order is caught


@pytest.mark.corpus
def test_ct_pain_gets_a_request_to_clarify_not_a_flank_pain_protocol(tmp_path, monkeypatch):
    from protocoliq.engine import recommend as rec

    class NoModel:
        def __getattr__(self, name):
            raise AssertionError("the model must not be called for an order that names no body region")

    monkeypatch.setattr(rec, "CACHE_DIR", tmp_path)
    patient = PatientSummary(patient_id="p", name="T", birth_date=dt.date(1980, 1, 1), egfr=LabValue(value=90, date=dt.date.today()))
    order = ImagingOrder(order_id="o1", patient_id="p", text="CT", reason="pain")
    r = rec.recommend(order, patient, client=NoModel()).recommendation
    assert r.needs_clarification and r.protocol.value is None and r.exam.value is None and not r.settings
    assert rec.load_cached(order, patient).recommendation.needs_clarification  # the approval check can read it

    # a properly specified flank-pain order is still protocoled the usual way (the model is reached)
    with pytest.raises(AssertionError, match="must not be called"):
        rec.recommend(ImagingOrder(order_id="o2", patient_id="p", text="CT FLANK PAIN", reason="Left flank pain, stone suspected"), patient, client=NoModel())


def test_an_unclear_order_is_approved_only_with_a_chosen_protocol_a_note_and_the_review(tmp_path, monkeypatch):
    written: list[dict] = []
    healthy = PatientSummary(patient_id="p1", name="T", egfr=LabValue(value=90, date=dt.date.today()))
    order = ImagingOrder(order_id="t-ct", patient_id="p1", text="CT", reason="pain")
    client, server = _approval_client(tmp_path, monkeypatch, healthy, order, written)
    monkeypatch.setattr(server, "_evidence_gaps", lambda _o, _p: ["The order names no body region or protocol: the exam and protocol were chosen by hand."])
    url = "/api/orders/t-ct/approve"
    assert client.post(url, json={"exam": "CT"}).status_code == 409  # one click does nothing
    assert client.post(url, json={"exam": "CT", "evidence_acknowledged": True}).status_code == 409  # a tick alone is not a selection
    assert client.post(url, json={"exam": "CT", "evidence_acknowledged": True, "protocol": "Abd/Pelvis - Flank Pain", "note": "  "}).status_code == 409
    assert written == []
    ok = client.post(url, json={"exam": "CT", "evidence_acknowledged": True, "protocol": "Abd/Pelvis - Flank Pain", "ge_numbers": "6.10",
                                "note": "Spoke to Dr. A: left flank pain, stone protocol intended."})
    assert ok.status_code == 200 and any("chosen by hand" in n["text"] for n in written[0]["note"])


@pytest.mark.corpus
@pytest.mark.parametrize(
    "exam, reason, topic, never",
    [
        # what an order rules out is not its indication ...
        ("CT chest with IV contrast", "Suspected pulmonary embolism. Not pregnant.", "Suspected Pulmonary Embolism", "pregnan"),
        ("CT chest with IV contrast", "Suspected pulmonary embolism, chest pain for 2 weeks", "Suspected Pulmonary Embolism", "pregnan"),
        ("CT abdomen pelvis with IV contrast", "Painless hematuria. No history of trauma.", "Hematuria", "trauma"),
        ("CT head without contrast", "Sudden severe headache, worst of life, nontraumatic", "Headache", "trauma"),
        # ... and the positive counterparts still find their scenario
        ("CT chest with IV contrast", "Suspected pulmonary embolism, pregnant 24 weeks", "Suspected Pulmonary Embolism", None),
        ("CT abdomen pelvis with IV contrast", "Hematuria after a stab wound to the flank, penetrating trauma", "Penetrating Trauma-Abdomen and Pelvis", None),
        ("CT head without contrast", "Fall with head strike, no loss of consciousness", "Head Trauma", None),
        # sharing a word with one scenario's text is not being about its topic
        ("CT C/A/P with contrast", "Lymphoma, restaging after chemotherapy", None, "liver"),
    ],
)
def test_negated_context_is_not_context_and_a_scenario_must_be_about_the_indication(exam, reason, topic, never):
    from protocoliq import cds

    patient = PatientSummary(patient_id="p", name="T", birth_date=dt.date(1980, 1, 1), egfr=LabValue(value=90, date=dt.date.today()))
    a = cds.quick_assessment(ImagingOrder(order_id="o", patient_id="p", text=exam, reason=reason), patient)
    assert (a["variant"].topic if a["variant"] else None) == topic
    if never:
        assert all(never not in v.search_text().lower().replace("nontraumatic", "") for v in a["near"])
    if "pregnant 24" in reason:
        assert "Pregnant" in a["variant"].text


@pytest.mark.corpus
def test_the_card_does_not_name_one_scenario_when_the_order_fits_several(cds_app):
    """ "Suspected pulmonary embolism" does not say the pretest probability: the card must not say "high"."""
    client, _cds, _server = cds_app
    (card,) = client.post("/cds-services/protocoliq-order-select", json=_hook("CT chest with IV contrast", "Suspected pulmonary embolism. Not pregnant.")).json()["cards"]
    summary, detail = card["extension"]["protocoliq"]["summary"], card["detail"]
    assert "High pretest" not in summary and "Pregnant" not in summary + detail and "Likely ACR scenario" not in detail and "suggestions" not in card
    assert "depending on the exact scenario" in summary and "Suspected Pulmonary Embolism" in summary
    # the scenarios are listed as possibilities, under a line that says the order does not settle it
    stated, _, possible = detail.partition("**The order does not say which of these applies:**")
    assert "High pretest" not in stated and "High pretest" in possible and "Low or intermediate pretest" in possible
    (card,) = client.post("/cds-services/protocoliq-order-select", json=_hook("CT chest with IV contrast", "Suspected pulmonary embolism, high pretest probability")).json()["cards"]
    assert "High pretest probability" in card["detail"] and card["suggestions"][0]["label"] == "Change to CTA pulmonary arteries with IV contrast"
    (card,) = client.post("/cds-services/protocoliq-order-select", json=_hook("CT unspecified exam", "pain")).json()["cards"]
    assert "does not name a body region" in card["summary"]


def test_one_lab_selector_for_summary_trend_and_rules_and_same_time_conflicts_are_shown(monkeypatch):
    """Two creatinine results stamped with the very same time (as on a demo patient): every view picks the same
    one, the one indicating worse kidney function, and says there is a conflict. The source is not rewritten."""
    from protocoliq import server
    from protocoliq.fhir.patient_summary import _latest_lab

    def obs(code, value, when):
        return {"resourceType": "Observation", "id": f"{code}-{value}", "code": {"coding": [{"code": code}]},
                "valueQuantity": {"value": value, "unit": "x"}, "effectiveDateTime": when}

    labs = [obs("2160-0", 2.0373, "2026-11-11T08:00:00Z"), obs("2160-0", 3.5, "2026-11-11T08:00:00Z"), obs("2160-0", 5.65, "2026-10-14T08:00:00Z"),
            obs("33914-3", 56.4, "2026-11-11T08:00:00Z"), obs("33914-3", 28.0, "2026-11-11T08:00:00Z"), obs("33914-3", 20.0, "2026-11-11T07:00:00Z")]
    for order in (labs, labs[::-1]):  # whatever order the server returns them in
        cr = _latest_lab(order, {"2160-0"}, worse="high")
        eg = _latest_lab(order, {"33914-3"}, worse="low")
        assert (cr.value, cr.also) == (3.5, [2.04]) and (eg.value, eg.also) == (28.0, [56.4])

        monkeypatch.setattr(server.fhir, "search", lambda *_a, _o=order, **_k: iter(_o))
        monkeypatch.setattr(server, "_labs_cache", {})
        series = server._labs("p-conflict")
        assert series["creatinine"][-1] == {"date": "2026-11-11", "value": 3.5, "conflict": True}  # the trend's last point is the summary's value
        assert series["egfr"][-1] == {"date": "2026-11-11", "value": 28.0, "conflict": True}
        assert [p["value"] for p in series["creatinine"]] == [5.65, 2.04, 3.5] and series["creatinine"][0]["conflict"] is False


@pytest.mark.corpus
@pytest.mark.parametrize(
    "exam, reason, pinned, change",
    [
        # hematuria: gross or microscopic decides the rating (CTU 8/9 against 2/9), so it must be stated
        ("CT abdomen pelvis with IV contrast", "Painless hematuria. No history of trauma.", None, None),
        ("CT abdomen pelvis with IV contrast", "Hematuria, smoker", None, None),
        ("CT abdomen pelvis with IV contrast", "Microscopic hematuria on urinalysis", None, None),  # risk factors unknown
        ("CT abdomen pelvis with IV contrast", "Painless gross hematuria. Smoker.", "Gross hematuria", "CTU without and with IV contrast"),
        ("CT urography", "Gross hematuria, clots in the urine", "Gross hematuria", "CTU without and with IV contrast"),
        # appendicitis: fever and leukocytosis are part of the scenario, not implied by the word "appendicitis"
        ("CT abdomen and pelvis without IV contrast", "RLQ pain, suspected appendicitis", None, None),
        ("CT abdomen and pelvis without IV contrast", "Right lower quadrant pain, fever, leukocytosis. Suspected appendicitis.",
         "fever, leukocytosis", "CT abdomen and pelvis with IV contrast"),
        # pulmonary embolism: the pretest probability
        ("CT chest with IV contrast", "Suspected pulmonary embolism", None, None),
        ("CT chest with IV contrast", "Suspected pulmonary embolism, high pretest probability", "High pretest probability", "CTA pulmonary arteries with IV contrast"),
        # headache: a thunderclap description pins its scenario; "severe headache" alone does not
        ("CT head without IV contrast", "Severe headache for three days", None, None),
        ("CT head without IV contrast", "Sudden severe headache, worst of life, reached maximum within a minute. Onset 2 hours ago.", "Sudden onset severe headache", None),
    ],
)
def test_a_scenario_s_qualifier_is_never_asserted_unless_the_order_states_it(cds_app, exam, reason, pinned, change):
    """Unknown gross/micro, fever/leukocytosis or pretest probability: no scenario is named as the likely one and
    no exam change is offered. Stated: the scenario is named, and a change is offered when ACR supports one."""
    client, cds, _server = cds_app
    patient = PatientSummary(patient_id="p", name="T", birth_date=dt.date(1962, 1, 1), egfr=LabValue(value=90, date=dt.date.today()))
    a = cds.quick_assessment(ImagingOrder(order_id="o", patient_id="p", text=exam, reason=reason), patient)
    (card,) = client.post("/cds-services/protocoliq-order-select", json=_hook(exam, reason, age=60)).json()["cards"]
    stated, _, _possible = card["detail"].partition("**The order does not say which of these applies:**")
    offered = [s["label"] for s in card.get("suggestions", [])]
    if pinned is None:
        assert len(a["near"]) > 1 and "Likely ACR scenario" not in card["detail"] and offered == []
        assert "Consider" not in card["extension"]["protocoliq"]["summary"]
        for qualifier in ("Gross hematuria", "fever, leukocytosis", "High pretest", "Sudden onset severe"):
            assert qualifier not in stated and qualifier not in card["extension"]["protocoliq"]["summary"]
    else:
        assert len(a["near"]) == 1 and f"**Likely ACR scenario:** {a['variant'].topic}" in card["detail"] and pinned in card["detail"]
        assert offered == ([f"Change to {change}"] if change else [])


@pytest.mark.corpus
def test_uncertainty_is_stated_with_the_rating_when_every_scenario_in_play_agrees(cds_app):
    """A penetrating injury with hematuria fits two scenarios that rate the ordered exam the same: the card says
    the rating and that two scenarios fit, and names neither."""
    client, _cds, _server = cds_app
    (card,) = client.post("/cds-services/protocoliq-order-select",
                          json=_hook("CT abdomen pelvis with IV contrast", "Hematuria after a stab wound to the flank, penetrating trauma")).json()["cards"]
    summary = card["extension"]["protocoliq"]["summary"]
    assert "7/9 (usually appropriate) in each of the 2 scenarios this wording fits" in summary
    assert "Penetrating Trauma-Abdomen and Pelvis" in card["detail"] and "Likely ACR scenario" not in card["detail"] and "suggestions" not in card
