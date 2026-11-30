import datetime as dt

import pytest

from protocoliq.engine.contrast_rules import evaluate_contrast
from protocoliq.engine.validate import _norm
from protocoliq.kb.contrast_manual import load_rule_passages
from protocoliq.models import Allergy, LabValue, PatientSummary

TODAY = dt.date(2026, 11, 30)


def patient(egfr: float | None = 80, days_old: int = 5, **kw) -> PatientSummary:
    lab = LabValue(value=egfr, date=TODAY - dt.timedelta(days=days_old)) if egfr is not None else None
    return PatientSummary(patient_id="p", name="Test", egfr=lab, **kw)


def ids(d):
    return {h.rule_id for h in d.hits}


def test_every_rule_passage_is_found_in_the_manual():
    passages, quotes, missing = load_rule_passages()
    assert missing == []
    for pid, p in passages.items():
        key = "acr_contrast:" + pid.split(":", 1)[1]
        assert _norm(quotes[key]) in _norm(p.text)


@pytest.mark.parametrize(
    "egfr, decision, rule",
    [
        (90, "ok", "EGFR_STABLE"),
        (45.5, "ok", "EGFR_STABLE"),
        (45, "ok", "EGFR_30_45"),
        (30, "ok", "EGFR_30_45"),
        (29.9, "high_risk", "EGFR_LT_30"),
        (13.9, "high_risk", "EGFR_LT_30"),
    ],
)
def test_egfr_bands(egfr, decision, rule):
    d = evaluate_contrast(patient(egfr), today=TODAY)
    assert d.decision == decision and rule in ids(d)


def test_cited_hits_carry_manual_quotes():
    d = evaluate_contrast(patient(13.9), today=TODAY)
    h = next(h for h in d.hits if h.rule_id == "EGFR_LT_30")
    assert h.citation_id == "acrcm:prophylaxis_recommended" and "eGFR <30" in h.quote and "p.37" in h.source


def test_missing_and_stale_egfr():
    assert evaluate_contrast(patient(None), today=TODAY).decision == "needs_data"
    old = evaluate_contrast(patient(80, days_old=400), today=TODAY)
    assert old.decision == "needs_data" and next(h for h in old.hits if h.rule_id == "EGFR_STALE").source == "Local policy"
    sally = evaluate_contrast(patient(13.9, days_old=1350), today=TODAY)
    assert sally.decision == "high_risk" and {"EGFR_LT_30", "EGFR_STALE"} <= ids(sally)


def test_aki_and_dialysis():
    assert evaluate_contrast(patient(80, has_acute_kidney_injury=True), today=TODAY).decision == "high_risk"
    d = evaluate_contrast(patient(8, on_dialysis=True), today=TODAY)
    assert d.decision == "precautions" and "EGFR_LT_30" not in ids(d)


def test_metformin():
    assert "METFORMIN_HOLD" in ids(evaluate_contrast(patient(25, on_metformin=True), today=TODAY))
    d = evaluate_contrast(patient(60, on_metformin=True), today=TODAY)
    assert d.decision == "ok" and "METFORMIN_CONTINUE" in ids(d)


def test_allergies():
    mild = Allergy(substance="Iohexol", is_iodinated_contrast=True, reaction_severity="mild")
    severe = Allergy(substance="Iodinated contrast media", is_iodinated_contrast=True, reaction_severity="severe")
    assert evaluate_contrast(patient(allergies=[mild]), today=TODAY).decision == "precautions"
    assert evaluate_contrast(patient(allergies=[severe]), today=TODAY).decision == "high_risk"
    d = evaluate_contrast(patient(allergies=[Allergy(substance="Shellfish (substance)")]), today=TODAY)
    assert d.decision == "ok" and "SHELLFISH_NOT_RISK" in ids(d)






def test_gadolinium_reaction_does_not_call_for_premedication():
    d = evaluate_contrast(patient(allergies=[Allergy(substance="Gadobutrol", is_gadolinium_contrast=True)]), today=TODAY)
    assert d.decision == "ok" and "OTHER_CLASS_REACTION" in ids(d)
