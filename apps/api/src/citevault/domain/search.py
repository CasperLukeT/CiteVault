import re
from datetime import date
from decimal import Decimal
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from citevault.domain.evidence import Bounds, PassageKind
from citevault.domain.policy import Department, DocumentStatus, Persona, SourceType

type FamilyKey = Annotated[str, Field(pattern=r"^[a-z][a-z0-9-]{1,63}$")]
type Version = Annotated[int, Field(ge=1, le=2_147_483_647)]


class Contract(BaseModel):
    model_config = ConfigDict(frozen=True, extra="forbid", str_strip_whitespace=True)


class Document(Contract):
    id: UUID
    family: FamilyKey
    code: str
    title: str
    version: Version
    effective_from: date
    status: DocumentStatus
    department: Department
    min_role: Persona
    page_count: int
    source_type: SourceType
    file_sha256: str


class PassageMatch(Contract):
    document: Document
    passage_id: UUID
    section_id: UUID
    section_path: str
    heading: str
    kind: PassageKind
    content: str
    ordinal: int
    page: int
    bounds: Bounds | None
    fts_score: float | None = None
    dense_score: float | None = None


class Current(Contract):
    mode: Literal["current"] = "current"
    family: FamilyKey | None = None


class Specific(Contract):
    mode: Literal["version"] = "version"
    family: FamilyKey
    version: Version
    effective_on: date | None = Field(default=None, exclude_if=lambda day: day is None)

    @field_validator("effective_on", mode="before")
    @classmethod
    def calendar_day(cls, value: object) -> object:
        # A timestamp cannot pick the reader's intended business day unambiguously.
        if value is None or type(value) is date:
            return value
        if isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value):
            return value
        raise ValueError("Use a calendar date in YYYY-MM-DD format")


class Compare(Contract):
    mode: Literal["compare"] = "compare"
    family: FamilyKey
    earlier: Version
    later: Version

    @model_validator(mode="after")
    def check_order(self) -> Self:
        if self.earlier >= self.later:
            raise ValueError("Choose two versions in chronological order")
        return self


class Question(Contract):
    question: str = Field(min_length=2, max_length=600, pattern=r"^[^\x00]+$")
    scope: Current | Specific | Compare = Field(default_factory=Current, discriminator="mode")
    omit_earlier_evidence: bool = False

    @model_validator(mode="after")
    def require_comparison(self) -> Self:
        if self.omit_earlier_evidence and not isinstance(self.scope, Compare):
            raise ValueError("Evidence removal applies only to comparisons")
        return self

    @property
    def versions(self) -> tuple[int | None, ...]:
        match self.scope:
            case Current():
                return (None,)
            case Specific(version=version):
                return (version,)
            case Compare(earlier=earlier, later=later):
                return (earlier, later)


class Amount(Contract):
    category: str
    value: Decimal
    currency: str
    period: str


class Evidence(Contract):
    index: int
    source: PassageMatch
    amount: Amount | None = None
    excerpt: str | None = Field(default=None, min_length=1, exclude_if=lambda value: value is None)

    @model_validator(mode="after")
    def literal_excerpt(self) -> Self:
        if self.excerpt is not None and (
            self.amount
            or self.source.kind != "paragraph"
            or self.source.content.count(self.excerpt) != 1
        ):
            raise ValueError("An excerpt must have one exact location in a cited paragraph")
        return self


class Difference(Contract):
    change: Decimal
    percent: Decimal | None


class Answer(Contract):
    status: Literal["verified", "partial", "linked", "abstained"]
    answer: str
    evidence: tuple[Evidence, ...]
    difference: Difference | None = None
