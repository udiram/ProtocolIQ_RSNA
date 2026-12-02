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


@pytest.mark.corpus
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


@pytest.mark.corpus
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


def test_a_stat_order_is_not_held_for_a_missing_or_old_egfr():
    """ACR manual, emergency setting: eGFR screening may be deferred. A routine order still waits for labs."""
    assert evaluate_contrast(patient(None), today=TODAY, priority="routine").decision == "needs_data"
    missing = evaluate_contrast(patient(None), today=TODAY, priority="stat")
    assert missing.decision == "precautions" and missing.emergent and ids(missing) == {"EGFR_MISSING_STAT"}
    old = evaluate_contrast(patient(80, days_old=126), today=TODAY, priority="stat")
    assert old.decision == "precautions" and "EGFR_STALE_STAT" in ids(old) and "EGFR_STALE" not in ids(old)
    assert evaluate_contrast(patient(80, days_old=126), today=TODAY, priority="asap").decision == "needs_data"


def test_a_stat_order_stays_high_risk_but_says_contrast_is_not_withheld_on_kidney_function_alone():
    d = evaluate_contrast(patient(28, on_metformin=True), today=TODAY, priority="stat")
    assert d.decision == "high_risk" and {"EGFR_LT_30", "LIFE_THREATENING", "METFORMIN_HOLD"} <= ids(d)
    assert "LIFE_THREATENING" not in ids(evaluate_contrast(patient(28), today=TODAY))  # routine: unchanged
    assert "LIFE_THREATENING" not in ids(evaluate_contrast(patient(8, on_dialysis=True), today=TODAY, priority="stat"))
    assert evaluate_contrast(patient(80), agent="none", today=TODAY, priority="stat").decision == "not_needed"


@pytest.mark.corpus
def test_the_emergency_rules_quote_the_manual():
    d = evaluate_contrast(patient(None), today=TODAY, priority="stat")
    h = d.hits[0]
    assert h.citation_id == "acrcm:emergent_defer_egfr" and "defer eGFR screening" in h.quote and "p.46" in h.source
    lt = next(h for h in evaluate_contrast(patient(20), today=TODAY, priority="stat").hits if h.rule_id == "LIFE_THREATENING")
    assert "should not be withheld" in lt.quote and "p.48" in lt.source


def test_metformin_with_unknown_kidney_function_is_not_called_safe():
    d = evaluate_contrast(patient(None, on_metformin=True), today=TODAY)
    assert "METFORMIN_UNKNOWN" in ids(d) and "METFORMIN_CONTINUE" not in ids(d) and d.decision == "needs_data"
    assert "METFORMIN_CONTINUE" in ids(evaluate_contrast(patient(60, on_metformin=True), today=TODAY))
