import pytest

from protocoliq import worklist
from protocoliq.engine.contrast_rules import contrast_agent_for, is_ct
from protocoliq.kb.search import for_weight, size_pairs
from protocoliq.kb.uw_manual import load_protocols


@pytest.mark.parametrize(
    "exam, agent",
    [
        ("CT HEAD W/ O IV CONTRAST", "none"),
        ("CT CHEST W/ O IV CONTRAST W/CAD", "none"),
        ("CT CHEST FOR LUNG CANCER SCREENING-LOW DOSE W/CAD", "none"),
        ("CT FLANK PAIN", "none"),
        ("CT ABDOMEN PELVIS W IV CONTRAST", "iodinated"),
        ("CT ABDOMEN PELVIS W & W/ O IV CONTRAST", "iodinated"),
        ("CT UROGRAPHY W & W/O IV CONTRAST", "iodinated"),
        ("CT ANGIO CHEST PE PROTOCOL", "iodinated"),
        ("STROKE CODE- CT ANGIO HEAD, NECK W PERFUSION", "iodinated"),
        ("CTA CORONARY ARTERIES W QUANTITATIVE CALCIUM", "iodinated"),
    ],
)
def test_order_shorthand(exam, agent):
    assert is_ct(exam)
    assert contrast_agent_for(exam) == agent


def test_pet_ct_still_out_of_scope():
    assert not is_ct("FDG-PET/CT skull base to mid-thigh")
    assert not is_ct("MRI brain, compare with prior CT")


@pytest.mark.corpus
def test_weight_picks_size_sibling():
    by_id = {p.id: p for p in load_protocols()}
    under = by_id["abd-pancreas-cancer-dual-energy-under-250-lbs"]
    over = by_id["abd-pancreas-cancer-neoplasm-screening-over-250-lbs"]
    assert size_pairs()[under.id] == (under.id, over.id)
    assert [p.id for p in for_weight([under], 268)] == [over.id]
    assert [p.id for p in for_weight([over], 171)] == [under.id]
    assert [p.id for p in for_weight([over], None)] == [over.id]


@pytest.mark.corpus
def test_worklist_shape():
    cases = worklist.cases()
    assert len(cases) == 20
    assert all(worklist.expected_ids(c) for c in cases)
    rs = worklist.fhir_resources(cases[17])  # E18: contrast allergy
    allergy = next(r for r in rs if r["resourceType"] == "AllergyIntolerance")
    assert allergy["code"]["coding"][0]["code"] == "426722004"


@pytest.mark.corpus
def test_expected_protocol_is_retrieved():
    from protocoliq.engine.recommend import gather_candidates

    for case, order in zip(worklist.cases(), worklist.orders(), strict=True):
        _, protos, _ = gather_candidates(order, weight_lb=case["patient"]["weight_lb"])
        assert worklist.expected_ids(case) & {p.id for p in protos}, case["id"]
