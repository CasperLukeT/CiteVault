"""Run one role-scoped pipeline for JSON, server events and replay export."""

import asyncio
from collections.abc import AsyncGenerator
from dataclasses import dataclass
from functools import lru_cache
from time import perf_counter

from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.llm.fixtures import FixtureProvider, MissingVector
from citevault.adapters.llm.flashrank import LocalReranker
from citevault.application.retrieval import retrieve
from citevault.domain.embedding import EmbeddingInput
from citevault.domain.events import (
    DoneEvent,
    Event,
    Inspection,
    SearchTrace,
    StepEvent,
    TraceEvent,
    VerificationEvent,
)
from citevault.domain.policy import Persona
from citevault.domain.search import Question
from citevault.rag.evidence import answer_from
from citevault.rag.fusion import CANDIDATES
from citevault.rag.inspection import rank_editions
from citevault.rag.ranking import SECTION_BUDGET, CrossEncoder


@dataclass(frozen=True)
class SearchModels:
    fixtures: FixtureProvider
    reranker: CrossEncoder


@lru_cache(maxsize=1)
def local_models() -> SearchModels:
    return SearchModels(FixtureProvider.load(), LocalReranker())


def elapsed(start: float) -> float:
    return round(1000 * (perf_counter() - start), 2)


async def events(engine: AsyncEngine, persona: Persona, request: Question) -> AsyncGenerator[Event]:
    yield StepEvent(node="retrieve", status="started")
    start = perf_counter()
    models = await asyncio.to_thread(local_models)
    try:
        vector = models.fixtures.lookup(EmbeddingInput.question(request.question))
    except MissingVector:
        vector = None
    branches = await retrieve(engine, persona, request, vector)
    yield StepEvent(node="retrieve", status="completed", latency_ms=elapsed(start))

    yield StepEvent(node="rerank", status="started")
    start = perf_counter()
    ranked = await asyncio.to_thread(rank_editions, request, branches, models.reranker)
    yield StepEvent(node="rerank", status="completed", latency_ms=elapsed(start))
    yield TraceEvent(
        trace=SearchTrace(
            persona=persona,
            embedding="recorded" if vector is not None else "unavailable",
            limit=CANDIDATES,
            sections_per_search=SECTION_BUDGET // len(branches),
            ranking=tuple(edition.trace for edition in ranked),
        )
    )

    yield StepEvent(node="verify", status="started")
    start = perf_counter()
    result = answer_from(request, [e.context for e in ranked])
    yield StepEvent(node="verify", status="completed", latency_ms=elapsed(start))
    yield VerificationEvent(result=result)
    yield DoneEvent()


async def inspect_query(engine: AsyncEngine, persona: Persona, request: Question) -> Inspection:
    trace = None
    result = None
    async for event in events(engine, persona, request):
        if isinstance(event, TraceEvent):
            trace = event.trace
        if isinstance(event, VerificationEvent):
            result = event.result
    if trace is None or result is None:
        raise ValueError("Incomplete query")
    return Inspection(result=result, trace=trace)
