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
            "resourceType": "ServiceRequest", "id": "d1", "code": {"text": "CT abdomen without IV contrast"},
            "reasonCode": [{"text": "Pancreatic mass on ultrasound, weight loss. Suspected pancreatic cancer."}]}}]}},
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
            "resourceType": "ServiceRequest", "id": "d1", "code": {"text": "CT abdomen without IV contrast"},
            "reasonCode": [{"text": "Pancreatic mass on ultrasound, weight loss. Suspected pancreatic cancer."}]}}]}},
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
