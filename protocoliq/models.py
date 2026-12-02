"""Shared data models: the frozen interfaces between the FHIR, knowledge and engine tracks.

Change these only after telling the other tracks.
"""

from __future__ import annotations

import datetime as dt
from typing import Any, Literal

from pydantic import BaseModel, Field


def age_years(birth: dt.date | None, today: dt.date) -> int | None:
    """Completed years of age (birthdays, not days / 365)."""
    if not birth:
        return None
    return today.year - birth.year - ((today.month, today.day) < (birth.month, birth.day))


# ---------------------------------------------------------------- FHIR side (track B)


class CodedItem(BaseModel):
    display: str
    code: str | None = None
    system: str | None = None
    date: dt.date | None = None  # onset / authored date when present
    resource_ref: str | None = None  # e.g. "Condition/123"


class Allergy(BaseModel):
    substance: str
    code: str | None = None
    category: list[str] = Field(default_factory=list)  # food | medication | environment | biologic
    criticality: str | None = None
    reactions: list[str] = Field(default_factory=list)
    reaction_severity: str | None = None  # mild | moderate | severe (worst recorded)
    is_iodinated_contrast: bool = False
    is_gadolinium_contrast: bool = False
    resource_ref: str | None = None


class LabValue(BaseModel):
    value: float
    unit: str | None = None
    date: dt.date | None = None
    loinc: str | None = None
    resource_ref: str | None = None  # "Observation/123", used for ServiceRequest.supportingInfo
    also: list[float] = Field(default_factory=list)  # other values recorded at the very same time (a conflict in the source)


class PriorStudy(BaseModel):
    date: dt.date | None = None
    description: str
    modality: str | None = None
    resource_ref: str | None = None


class PatientSummary(BaseModel):
    patient_id: str
    name: str
    display_name: str = ""  # without Synthea's numeric suffixes
    birth_date: dt.date | None = None
    sex: str | None = None
    conditions: list[CodedItem] = Field(default_factory=list)
    allergies: list[Allergy] = Field(default_factory=list)
    egfr: LabValue | None = None
    creatinine: LabValue | None = None
    medications: list[CodedItem] = Field(default_factory=list)
    # resource types in which an entry could not be interpreted (a malformed CDS Hooks prefetch): the record is
    # incomplete there, and nothing downstream may read that as "none on record"
    unreadable: list[str] = Field(default_factory=list)
    on_metformin: bool = False
    on_dialysis: bool = False
    has_acute_kidney_injury: bool = False
    prior_imaging: list[PriorStudy] = Field(default_factory=list)
    mrn: str | None = None
    identifiers: list[str] = Field(default_factory=list)  # every Patient.identifier value; DICOM PatientID is one of them
    weight_kg: float | None = None  # latest body weight (LOINC 29463-7)
    height_cm: float | None = None  # latest body height (LOINC 8302-2)
    bmi: float | None = None  # latest BMI (LOINC 39156-5), or computed from weight and height
    weight_date: dt.date | None = None

    @property
    def weight_lb(self) -> float | None:
        return round(self.weight_kg / 0.45359237) if self.weight_kg else None


class ImagingOrder(BaseModel):
    order_id: str  # ServiceRequest id
    patient_id: str
    text: str  # what was ordered, e.g. "CT abdomen with contrast"
    reason: str | None = None  # clinical indication, e.g. "pancreatic mass on ultrasound"
    status: str | None = None
    authored: dt.date | None = None
    priority: str | None = None  # FHIR ServiceRequest.priority: routine | urgent | asap | stat
    requester: str | None = None  # ordering specialty or clinician
    setting: str | None = None  # e.g. "ED · Emergency Dept"
    raw: dict[str, Any] = Field(default_factory=dict, exclude=True)


# ---------------------------------------------------------------- knowledge side (track A)


class Passage(BaseModel):
    """One line of passages.jsonl."""

    id: str  # stable, e.g. "acr-ac-pancreas-v2-p3-01"
    doc: str  # e.g. "ACR AC: Staging of Pancreatic Ductal Adenocarcinoma"
    section: str | None = None
    page: int | None = None
    url: str | None = None
    text: str


# ---------------------------------------------------------------- engine side (track C)

SupportStatus = Literal["supported", "unsupported"]


class CitedField(BaseModel):
    value: Any = None
    citation_id: str | None = None  # Passage.id
    quote: str | None = None  # verbatim span from that passage
    status: SupportStatus = "unsupported"  # set by engine.validate, never by the LLM


ContrastDecisionKind = Literal[
    "ok",  # no special precautions
    "precautions",  # e.g. premedication, hold metformin, dialysis coordination
    "high_risk",  # eGFR < 30 / AKI / prior severe reaction: prophylaxis or an alternative exam
    "needs_data",  # no eGFR or a stale one, for an agent that needs renal screening
    "not_needed",  # the exam uses no IV contrast
]
ContrastAgent = Literal["iodinated", "none"]  # ProtocolIQ is CT-only


class RuleHit(BaseModel):
    rule_id: str
    message: str
    citation_key: str  # "acr_contrast:<key>" or "policy:<key>"
    severity: Literal["info", "caution", "stop"] = "info"
    citation_id: str | None = None  # Passage.id in the ACR Manual on Contrast Media, when cited
    quote: str | None = None  # verbatim span of that passage
    source: str | None = None  # "ACR Manual on Contrast Media (2026), p.37" or "Local policy"


class ContrastDecision(BaseModel):
    agent: ContrastAgent = "iodinated"
    decision: ContrastDecisionKind
    hits: list[RuleHit] = Field(default_factory=list)
    emergent: bool = False  # a STAT order: the manual's emergency-setting passages apply


class Phase(BaseModel):
    name: str
    delay_seconds: float | None = None  # after the start of injection, when the protocol gives one
    coverage: str | None = None


class AcrRow(BaseModel):
    procedure: str
    category: str
    rating: int | None
    soe: str | None = None
    adult_rrl: str | None = None
    passage_id: str
    is_ordered: bool = False
    is_recommended: bool = False


class ProtocolRef(BaseModel):
    id: str
    name: str
    ge_numbers: str
    first_page: int
    last_page: int


class Recommendation(BaseModel):
    order_id: str
    # Part 1 - right exam? (ACR Appropriateness Criteria)
    acr_topic: CitedField = Field(default_factory=CitedField)
    acr_variant: CitedField = Field(default_factory=CitedField)
    acr_table: list[AcrRow] = Field(default_factory=list)  # every row of the chosen variant, from ACR data
    ordered_rating: CitedField = Field(default_factory=CitedField)  # value: AcrRow dict or None
    exam: CitedField = Field(default_factory=CitedField)  # recommended exam; value: AcrRow dict
    change_suggested: bool = False
    ordered_same_exam: bool = False  # the ACR row marked as ordered names exactly the exam on the order
    order_covers_pick: bool = False  # the order is broader than the best-rated row and already includes it
    out_of_scope_note: str | None = None  # a higher-rated non-CT option exists (ProtocolIQ is CT-only)
    # Part 2 - contrast? (ACR Manual on Contrast Media)
    contrast_ordered: ContrastDecision | None = None  # for the exam as ordered
    contrast: ContrastDecision  # for the recommended exam
    # Part 3 - which protocol, what settings? (UW/GE protocols)
    protocol: CitedField = Field(default_factory=CitedField)  # value: ProtocolRef dict
    phases: CitedField = Field(default_factory=CitedField)  # value: list of Phase dicts
    settings: list[CitedField] = Field(default_factory=list)  # value: {"label", "value"}
    protocol_alternatives: list[ProtocolRef] = Field(default_factory=list)
    rationale: str = ""
    # set when the order is too unspecific to protocol ("CT" with no body region): nothing is proposed, and the
    # radiologist either asks the ordering clinician or chooses by hand and says why
    needs_clarification: str | None = None
