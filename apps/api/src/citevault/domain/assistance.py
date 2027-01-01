from datetime import datetime
from enum import StrEnum
from typing import Literal
from uuid import UUID

from pydantic import Field

from citevault.domain.generation import Usage
from citevault.domain.search import Contract
from citevault.domain.verification import Verification


class Signal(StrEnum):
    INPUT_INSTRUCTION = "input_instruction"
    SOURCE_INSTRUCTION = "source_instruction"
    UNTRUSTED_ATTACHMENT = "untrusted_attachment"


class Gate(StrEnum):
    READY = "ready"
    PARTIAL = "partial"
    BLOCKED = "blocked"
    WEAK = "weak"
    CONFLICT = "conflict"
    TOO_LONG = "too_long"


class RunInfo(Contract):
    mode: Literal["recorded", "live"]
    model: str
    started_utc: datetime
    first_ms: float
    duration_ms: float
    usage: Usage


class EvidenceRule(StrEnum):
    LODGING = "lodging"
    ALLOWANCE_PERIOD = "allowance_period"
    UNSUPPORTED_PERIOD = "unsupported_period"
    UNMATCHED_DETAILS = "unmatched_details"
    MATCHED_DEADLINES = "matched_deadlines"


class ExtractGap(Contract):
    """A search match offered for inspection, never an answer citation."""

    passage_id: UUID
    terms: tuple[str, ...] = Field(min_length=1, max_length=3)
    split_across_sentences: bool = Field(default=False, exclude_if=lambda value: not value)


class Review(Contract):
    gate: Gate
    signals: tuple[Signal, ...]
    submitted_sources: tuple[UUID, ...]
    response: RunInfo | None
    verification: Verification | None
    answer_origin: Literal["calculation", "extraction", "model", "refusal"]
    evidence_rule: EvidenceRule | None = None
    extract_gap: ExtractGap | None = None
