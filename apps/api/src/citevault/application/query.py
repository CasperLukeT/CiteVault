"""Run one role-scoped pipeline for JSON, server events and replay export."""

import asyncio
from collections.abc import AsyncGenerator
from contextlib import aclosing
from dataclasses import dataclass
from functools import lru_cache
from time import perf_counter
from typing import Protocol

from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.llm.fixtures import FixtureProvider, MissingVector
from citevault.adapters.llm.flashrank import LocalReranker
from citevault.adapters.llm.recordings import Recordings
from citevault.adapters.llm.windows import WindowReranker
from citevault.application.assistance import assistance
from citevault.application.edition_check import catalog_conflict
from citevault.application.generation import IncompleteGeneration, complete
from citevault.application.retrieval import retrieve
from citevault.domain.assistance import Gate, Review
from citevault.domain.embedding import Embedder, EmbeddingInput
from citevault.domain.events import (
    DoneEvent,
    EditionSearch,
    Event,
    Inspection,
    RewriteInfo,
    SearchTrace,
    StepEvent,
    TraceEvent,
    VerificationEvent,
)
from citevault.domain.generation import Generator
from citevault.domain.policy import Persona
from citevault.domain.search import Answer, Question
from citevault.rag.edition_scope import scope_conflict
from citevault.rag.evidence import answer_from
from citevault.rag.fusion import CANDIDATES
from citevault.rag.guardrails import mentions_instructions
from citevault.rag.inspection import rank_editions
from citevault.rag.policy_evidence import resolve
from citevault.rag.prompts import replay_key, rewrite_prompt
from citevault.rag.ranking import SECTION_BUDGET
from citevault.rag.rewrite import audit, eligible


@dataclass(frozen=True)
class SearchModels:
    fixtures: FixtureProvider
    reranker: WindowReranker


@lru_cache(maxsize=1)
def local_models() -> SearchModels:
    return SearchModels(FixtureProvider.load(), WindowReranker(LocalReranker()))


def elapsed(start: float) -> float:
    return round(1000 * (perf_counter() - start), 2)


class LiveProvider(Embedder, Generator, Protocol):
    pass


@dataclass(frozen=True)
class RewriteFixtures:
    records: Recordings
    vectors: FixtureProvider
    historical_baseline: bool = False


def empty_trace(
    persona: Persona,
    request: Question,
    *,
    embedded_live: bool = False,
    rewrite: RewriteInfo | None = None,
) -> SearchTrace:
    return SearchTrace(
        persona=persona,
        embedding="live" if embedded_live else "unavailable",
        limit=CANDIDATES,
        sections_per_search=SECTION_BUDGET // len(request.versions),
        ranking=tuple(
            EditionSearch(version=v, omitted=i == 0 and request.omit_earlier_evidence, passages=())
            for i, v in enumerate(request.versions)
        ),
        rewrite=rewrite,
    )


def stopped(gate: Gate, message: str) -> VerificationEvent:
    return VerificationEvent(
        result=Answer(status="abstained", answer=message, evidence=()),
        review=Review(
            gate=gate,
            signals=(),
            submitted_sources=(),
            response=None,
            verification=None,
            answer_origin="refusal",
        ),
    )


async def events(
    engine: AsyncEngine,
    persona: Persona,
    request: Question,
    *,
    records: Recordings | None = None,
    live: LiveProvider | None = None,
    rewrites: RewriteFixtures | None = None,
) -> AsyncGenerator[Event]:
    if mentions_instructions(request.question) or scope_conflict(request):
        trace = empty_trace(persona, request)
        yield TraceEvent(trace=trace)
        extraction = answer_from(request, [[] for _ in request.versions])
        async for message in assistance(request, trace, extraction, None, None):
            yield message
        yield DoneEvent()
        return
    models = await asyncio.to_thread(local_models)
    if not models.reranker.supports(request.question):
        yield TraceEvent(trace=empty_trace(persona, request))
        yield stopped(
            Gate.TOO_LONG,
            "Please shorten the question so I can check it against the policy. "
            "Keep the main subject and the condition you need to verify.",
        )
        yield DoneEvent()
        return
    if reason := await catalog_conflict(engine, persona, request):
        yield TraceEvent(trace=empty_trace(persona, request))
        yield stopped(Gate.CONFLICT, reason)
        yield DoneEvent()
        return
    original = request
    policy_checks = not (rewrites and rewrites.historical_baseline)
    rewrite: RewriteInfo | None = None
    conflict: str | None = None
    for attempt in range(2):
        yield StepEvent(node="retrieve", status="started")
        start = perf_counter()
        embedding = EmbeddingInput.question(request.question)
        if live:
            [vector] = await live.embed([embedding])
        elif attempt and rewrites:
            vector = rewrites.vectors.lookup(embedding)
        else:
            try:
                vector = models.fixtures.lookup(embedding)
            except MissingVector:
                vector = None
        branches = await retrieve(engine, persona, request, vector)
        yield StepEvent(node="retrieve", status="completed", latency_ms=elapsed(start))

        yield StepEvent(node="rerank", status="started")
        start = perf_counter()
        ranked = await asyncio.to_thread(rank_editions, request, branches, models.reranker)
        yield StepEvent(node="rerank", status="completed", latency_ms=elapsed(start))
        # A same-day correction can arrive even after the read transaction closes.
        # Revalidate after the last asynchronous step before releasing any passages.
        conflict = await catalog_conflict(engine, persona, original)
        if conflict:
            break
        trace = SearchTrace(
            persona=persona,
            embedding="live" if live else "recorded" if vector is not None else "unavailable",
            limit=CANDIDATES,
            sections_per_search=SECTION_BUDGET // len(branches),
            ranking=tuple(edition.trace for edition in ranked),
            rewrite=rewrite,
        )
        extraction = answer_from(original, [e.context for e in ranked])
        if attempt or not (live or rewrites) or not eligible(original, trace, extraction):
            break
        if policy_checks and resolve(original, trace, extraction, check_tables=True):
            # A local rule already checked the sources. A rewrite would replace them.
            break

        yield StepEvent(node="rewrite", status="started")
        start = perf_counter()
        prompt = rewrite_prompt(original)
        if live:
            response = await complete(live, prompt)
        elif rewrites:
            key = replay_key(original, trace, (), prompt)
            record = rewrites.records.find(key, prompt)
            if record is None:
                raise IncompleteGeneration()
            response = record.response
        else:
            raise IncompleteGeneration()
        rewrite = audit(
            original, trace, response.text, response.info("live" if live else "recorded")
        )
        yield StepEvent(node="rewrite", status="completed", latency_ms=elapsed(start))
        # A declined rewrite would otherwise release the original result unchecked.
        conflict = await catalog_conflict(engine, persona, original)
        if conflict or (rewrite.search_text and not models.reranker.supports(rewrite.search_text)):
            rewrite = rewrite.model_copy(update={"used": False, "search_text": None})
        if conflict:
            break
        if not rewrite.search_text:
            trace = trace.model_copy(update={"rewrite": rewrite})
            break
        # Both editions are retrieved again in a single new read-only snapshot.
        # Only the search text changes. No old passages survive a retry.
        request = original.model_copy(update={"question": rewrite.search_text})
    if conflict:
        yield TraceEvent(
            trace=empty_trace(persona, original, embedded_live=live is not None, rewrite=rewrite)
        )
        yield stopped(Gate.CONFLICT, conflict)
        yield DoneEvent()
        return
    yield TraceEvent(trace=trace)
    async with aclosing(
        assistance(original, trace, extraction, records, live, policy_checks=policy_checks)
    ) as stream:
        async for message in stream:
            yield message
    yield DoneEvent()


async def inspect_query(
    engine: AsyncEngine,
    persona: Persona,
    request: Question,
    *,
    records: Recordings | None = None,
    rewrites: RewriteFixtures | None = None,
) -> Inspection:
    trace = None
    result = None
    review = None
    async for event in events(engine, persona, request, records=records, rewrites=rewrites):
        if isinstance(event, TraceEvent):
            trace = event.trace
        if isinstance(event, VerificationEvent):
            result = event.result
            review = event.review
    if trace is None or result is None:
        raise ValueError("Incomplete query")
    return Inspection(result=result, trace=trace, review=review)
