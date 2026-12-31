"""Public query events. Every ranking position is one-based and local to an edition search."""

from typing import Annotated, Literal

from pydantic import Field, RootModel

from citevault.domain.policy import Persona
from citevault.domain.search import Answer, Contract, PassageMatch, Version


class Candidate(Contract):
    source: PassageMatch
    fts_rank: int | None
    dense_rank: int | None
    rrf_rank: int | None
    rrf_score: float | None
    rerank_rank: int | None
    rerank_score: float | None
    selected: Literal["direct", "sibling"] | None


class EditionSearch(Contract):
    version: Version | None
    omitted: bool
    passages: tuple[Candidate, ...]


class SearchTrace(Contract):
    persona: Persona
    embedding: Literal["recorded", "unavailable"]
    limit: int
    sections_per_search: int
    ranking: tuple[EditionSearch, ...]


class Inspection(Contract):
    result: Answer
    trace: SearchTrace


class StepEvent(Contract):
    type: Literal["step"] = "step"
    node: Literal["retrieve", "rerank", "verify"]
    status: Literal["started", "completed"]
    latency_ms: float | None = None


class TraceEvent(Contract):
    type: Literal["trace"] = "trace"
    trace: SearchTrace


class VerificationEvent(Contract):
    type: Literal["verification"] = "verification"
    result: Answer


class FailureEvent(Contract):
    type: Literal["error"] = "error"
    code: Literal["PROVIDER_UNAVAILABLE", "INTERNAL_ERROR"]
    message: str


class DoneEvent(Contract):
    type: Literal["done"] = "done"


type Event = Annotated[
    StepEvent | TraceEvent | VerificationEvent | FailureEvent | DoneEvent,
    Field(discriminator="type"),
]


class StreamEvent(RootModel[Event]):
    """The JSON payload of a single SSE data frame."""
