"""Citation check: a field is "supported" only if it cites a passage we actually
retrieved AND its quote appears verbatim (whitespace/case/dash-insensitive) in that passage.

The model never sets `status`; this module does.
"""

from __future__ import annotations

import re

from protocoliq.models import CitedField, Passage, Recommendation

MIN_QUOTE_CHARS = 7  # short numeric settings like "5mL/sec" are real evidence


def _norm(s: str) -> str:
    s = s.replace("‐", "-").replace("‑", "-").replace("–", "-").replace("—", "-")
    s = s.replace("’", "'").replace("“", '"').replace("”", '"')
    return re.sub(r"\s+", " ", s).strip().lower()


def check_field(field: CitedField, passages: dict[str, Passage]) -> CitedField:
    ok = (
        field.citation_id is not None
        and field.citation_id in passages
        and field.quote is not None
        and len(field.quote.strip()) >= MIN_QUOTE_CHARS
        and _norm(field.quote) in _norm(passages[field.citation_id].text)
    )
    return field.model_copy(update={"status": "supported" if ok else "unsupported"})


CITED_FIELDS = ("acr_topic", "acr_variant", "ordered_rating", "exam", "protocol", "phases")


def validate_recommendation(rec: Recommendation, passages: dict[str, Passage]) -> Recommendation:
    updates: dict = {n: check_field(getattr(rec, n), passages) for n in CITED_FIELDS}
    updates["settings"] = [check_field(s, passages) for s in rec.settings]
    return rec.model_copy(update=updates)


def unsupported_fields(rec: Recommendation) -> list[str]:
    bad = [n for n in CITED_FIELDS if getattr(rec, n).status != "supported" and getattr(rec, n).value is not None]
    bad += [f"settings[{i}]" for i, s in enumerate(rec.settings) if s.status != "supported"]
    return bad
