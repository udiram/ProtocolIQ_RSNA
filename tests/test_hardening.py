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
