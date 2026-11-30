import pytest

from protocoliq.engine.contrast_rules import contrast_agent_for, is_ct


@pytest.mark.parametrize(
    "exam, ct",
    [
        ("CT abdomen with IV contrast multiphase", True),
        ("CTA pulmonary arteries with IV contrast", True),
        ("CT colonography", True),
        ("MRI abdomen without and with IV contrast", False),
        ("US abdomen transabdominal", False),
        ("FDG-PET/CT skull base to mid-thigh", False),
        ("V/Q scan lung", False),
    ],
)
def test_is_ct(exam, ct):
    assert is_ct(exam) is ct


@pytest.mark.parametrize(
    "exam, agent",
    [
        ("CT abdomen with IV contrast multiphase", "iodinated"),
        ("CT abdomen and pelvis without IV contrast", "none"),
        ("CT abdomen without and with IV contrast", "iodinated"),
        ("CTA pulmonary arteries with IV contrast", "iodinated"),
        ("MRI abdomen without and with IV contrast with MRCP", "none"),  # not CT: out of scope
    ],
)
def test_agent(exam, agent):
    assert contrast_agent_for(exam) == agent


@pytest.mark.parametrize("exam", ["CTU without and with IV contrast", "CTV head", "CTC (CT colonography)"])
def test_ct_variants_are_ct(exam):
    assert is_ct(exam)
