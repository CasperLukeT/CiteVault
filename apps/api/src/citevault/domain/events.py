"""Public query events. Every ranking position is one-based and local to an edition search."""

from typing import Annotated, Literal
from uuid import UUID

from pydantic import Field, RootModel

from citevault.domain.assistance import Review, RunInfo
from citevault.domain.policy import Persona
from citevault.domain.reranking import RankWindow
from citevault.domain.search import Answer, Contract, PassageMatch, Version


class Candidate(Contract):
    source: PassageMatch
    fts_rank: int | None
    dense_rank: int | None
    rrf_rank: int | None
    rrf_score: float | None
    rerank_rank: int | None
    rerank_score: float | None
    window: RankWindow | None = Field(default=None, exclude_if=lambda value: value is None)
    selected: Literal["direct", "sibling"] | None


class EditionSearch(Contract):
    version: Version | None
    omitted: bool
    passages: tuple[Candidate, ...]


class RewriteInfo(Contract):
    run: RunInfo
    used: bool
    search_text: str | None
    initial_scores: tuple[float, ...]


class SearchTrace(Contract):
    persona: Persona
    embedding: Literal["recorded", "unavailable", "live"]
    limit: int
    sections_per_search: int
    ranking: tuple[EditionSearch, ...]
    rewrite: RewriteInfo | None = None


class Inspection(Contract):
    result: Answer
    trace: SearchTrace
    review: Review | None = None


class StepEvent(Contract):
    type: Literal["step"] = "step"
    node: Literal["retrieve", "rerank", "verify", "generate", "rewrite"]
    status: Literal["started", "completed"]
    latency_ms: float | None = None


class TraceEvent(Contract):
    type: Literal["trace"] = "trace"
    trace_id: UUID | None = None
    trace: SearchTrace


class SourcesEvent(Contract):
    type: Literal["sources"] = "sources"
    passages: tuple[UUID, ...]


class TokenEvent(Contract):
    type: Literal["token"] = "token"
    source_slot: int
    delta: str


class VerificationEvent(Contract):
    type: Literal["verification"] = "verification"
    result: Answer
    review: Review | None = None


class FailureEvent(Contract):
    type: Literal["error"] = "error"
    code: Literal["PROVIDER_UNAVAILABLE", "RATE_LIMITED", "INTERNAL_ERROR"]
    message: str


class DoneEvent(Contract):
    type: Literal["done"] = "done"


type Event = Annotated[
    StepEvent
    | TraceEvent
    | SourcesEvent
    | TokenEvent
    | VerificationEvent
    | FailureEvent
    | DoneEvent,
    Field(discriminator="type"),
]


class StreamEvent(RootModel[Event]):
    """The JSON payload of a single SSE data frame."""
