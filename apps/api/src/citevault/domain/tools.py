"""Data contracts for the local policy reader. The caller cannot supply a persona."""

from datetime import date
from typing import Literal
from uuid import UUID

from pydantic import Field, StrictBool

from citevault.domain.evidence import Bounds, PassageKind
from citevault.domain.policy import SourceType
from citevault.domain.search import Contract, PassageMatch


class SearchPolicies(Contract):
    query: str = Field(min_length=2, max_length=600, pattern=r"^[^\x00-\x1f\x7f]+$")
    include_superseded: StrictBool = False


class GetSection(Contract):
    document_id: UUID
    section_query: str = Field(min_length=1, max_length=240, pattern=r"^[^\x00-\x1f\x7f]+$")


class Reference(Contract):
    document_id: UUID
    title: str
    code: str
    family: str
    version: int
    status: Literal["active", "superseded"]
    effective_from: date
    source_type: SourceType
    file_sha256: str
    section_path: str
    heading: str

    @classmethod
    def from_match(cls, row: PassageMatch) -> "Reference":
        doc = row.document
        return cls.model_validate(
            {
                **doc.model_dump(exclude={"id", "page_count", "min_role", "department"}),
                "document_id": doc.id,
                "section_path": row.section_path,
                "heading": row.heading,
            }
        )


class Excerpt(Contract):
    passage_id: UUID
    page: int
    kind: PassageKind
    text: str
    bounds: Bounds | None

    @classmethod
    def from_match(cls, row: PassageMatch) -> "Excerpt":
        return cls(
            passage_id=row.passage_id,
            page=row.page,
            kind=row.kind,
            text=row.content,
            bounds=row.bounds,
        )


class SearchHit(Contract):
    source: Reference
    match: Excerpt
    rerank_score: float = Field(
        ge=0, le=1, description="Relevance only. This score does not verify a claim."
    )


class SearchResults(Contract):
    retrieval: Literal["keyword", "hybrid"]
    include_superseded: bool
    hits: tuple[SearchHit, ...]


class PolicySection(Contract):
    source: Reference
    passages: tuple[Excerpt, ...]
