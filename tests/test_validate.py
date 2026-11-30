from protocoliq.engine.validate import check_field, unsupported_fields, validate_recommendation
from protocoliq.models import CitedField, ContrastDecision, Passage, Recommendation

PID = "acr:238:v2:ct-abdomen-with-iv-contrast-multiphase"
P = {
    PID: Passage(
        id=PID,
        doc="ACR Appropriateness Criteria: PDAC",
        text="Variant 2: Adult. Clinically suspected pancreatic ductal adenocarcinoma.\n"
        "Procedure: CT abdomen with IV contrast multiphase\nAppropriateness Category: Usually appropriate\nRating: 9",
    )
}


def test_verbatim_quote_is_supported():
    f = CitedField(value=9, citation_id=PID, quote="CT abdomen with IV   contrast multiphase")
    assert check_field(f, P).status == "supported"


def test_fabricated_quote_is_unsupported():
    f = CitedField(value=9, citation_id=PID, quote="CT abdomen without IV contrast is preferred")
    assert check_field(f, P).status == "unsupported"


def test_unknown_passage_or_missing_quote_is_unsupported():
    assert check_field(CitedField(value=9, citation_id="acr:999", quote="Rating: 9 xx"), P).status == "unsupported"
    assert check_field(CitedField(value=9, citation_id=PID, quote=None), P).status == "unsupported"
    assert check_field(CitedField(value=9, citation_id=PID, quote="Rating"), P).status == "unsupported"  # too short


def test_model_cannot_self_certify_and_settings_are_checked():
    rec = Recommendation(
        order_id="o1",
        contrast=ContrastDecision(decision="ok"),
        exam=CitedField(value={"procedure": "CT"}, citation_id=None, quote=None, status="supported"),
        ordered_rating=CitedField(value={"rating": 9}, citation_id=PID, quote="Appropriateness Category: Usually appropriate"),
        settings=[CitedField(value={"label": "x", "value": "y"}, citation_id=PID, quote="made up setting text")],
    )
    out = validate_recommendation(rec, P)
    assert out.exam.status == "unsupported"
    assert out.ordered_rating.status == "supported"
    assert out.settings[0].status == "unsupported"
    assert {"exam", "settings[0]"} <= set(unsupported_fields(out))
