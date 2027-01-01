from enum import StrEnum
from typing import Literal

from citevault.domain.search import Answer, Contract


class Issue(StrEnum):
    INVALID_REFERENCE = "invalid_reference"
    QUOTE_MISMATCH = "quote_mismatch"
    TABLE_MISMATCH = "table_mismatch"
    INTERVAL_MISMATCH = "interval_mismatch"
    CATEGORY_MISMATCH = "category_mismatch"
    UNTRUSTED_CONTENT = "untrusted_content"
    UNSUPPORTED_VALUE = "unsupported_value"
    DUPLICATE = "duplicate"
    WRONG_EDITION = "wrong_edition"
    MISSING_EVIDENCE = "missing_evidence"
    INCONSISTENT_DECISION = "inconsistent_decision"
    INCOMPARABLE = "incomparable"


class Rejection(Contract):
    item: int
    reason: Issue


class CheckedClaim(Contract):
    source_slot: int
    citation: int
    quote: str
    statement: str
    support: Literal["table", "verbatim", "linked"]


class Verification(Contract):
    answer: Answer
    claims: tuple[CheckedClaim, ...]
    rejected: tuple[Rejection, ...]
    submitted: int
    valid_references: int
