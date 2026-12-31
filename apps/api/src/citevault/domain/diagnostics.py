"""A bounded summary of one query. No fields accept evidence or arbitrary client data."""

from dataclasses import dataclass, field
from time import perf_counter
from typing import Literal
from uuid import UUID, uuid4

from citevault.domain.assistance import Gate, Review, Signal
from citevault.domain.events import FailureEvent, SearchTrace
from citevault.domain.policy import Persona
from citevault.domain.search import Answer

type Outcome = Literal[
    "verified",
    "partial",
    "linked",
    "abstained",
    "rate_limited",
    "provider_unavailable",
    "internal_error",
    "interrupted",
]

_ERRORS: dict[str, Outcome] = {
    "RATE_LIMITED": "rate_limited",
    "PROVIDER_UNAVAILABLE": "provider_unavailable",
    "INTERNAL_ERROR": "internal_error",
}


@dataclass(slots=True)
class QueryTrace:
    persona: Persona
    channel: Literal["json", "stream"]
    scope: Literal["current", "version", "compare"]
    id: UUID = field(default_factory=uuid4)
    outcome: Outcome = "interrupted"
    gate: Gate | None = None
    embedding: Literal["live", "recorded", "unavailable"] | None = None
    generation: Literal["live", "recorded"] | None = None
    rewritten: bool = False
    input_flag: bool = False
    source_flag: bool = False
    candidates: int = 0
    selected: int = 0
    citations: int = 0
    rejected_claims: int = 0
    reported_live_tokens: int = 0
    elapsed_ms: int = 0
    _start: float = field(default_factory=perf_counter, repr=False)

    def retrieved(self, trace: SearchTrace) -> None:
        self.embedding = trace.embedding
        self.candidates = sum(len(b.passages) for b in trace.ranking)
        self.selected = sum(hit.selected is not None for b in trace.ranking for hit in b.passages)
        if trace.rewrite:
            self.rewritten = trace.rewrite.used
            if trace.rewrite.run.mode == "live":
                self.reported_live_tokens += trace.rewrite.run.usage.total_tokens

    def verified(self, answer: Answer, review: Review | None) -> None:
        self.outcome = answer.status
        self.citations = len(answer.evidence)
        if not review:
            return
        self.gate = review.gate
        self.input_flag = Signal.INPUT_INSTRUCTION in review.signals
        self.source_flag = any(flag != Signal.INPUT_INSTRUCTION for flag in review.signals)
        if review.verification:
            self.rejected_claims = len(review.verification.rejected)
        if review.response:
            self.generation = review.response.mode
            if review.response.mode == "live":
                self.reported_live_tokens += review.response.usage.total_tokens

    def failed(self, error: FailureEvent) -> None:
        self.outcome = _ERRORS[error.code]

    def finish(self) -> None:
        self.elapsed_ms = round((perf_counter() - self._start) * 1000)
