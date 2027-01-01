"""Join a structured generation to the ordered search context and the evidence checks."""

from collections.abc import AsyncGenerator
from contextlib import aclosing
from time import perf_counter
from typing import Literal

from pydantic import ValidationError

from citevault.adapters.llm.recordings import Recordings
from citevault.application.generation import (
    Completion,
    IncompleteGeneration,
    recorded_completion,
    stream_completion,
)
from citevault.domain.assistance import EvidenceRule, ExtractGap, Gate, Review, RunInfo
from citevault.domain.events import (
    Event,
    SearchTrace,
    SourcesEvent,
    StepEvent,
    TokenEvent,
    VerificationEvent,
)
from citevault.domain.generation import Draft, Generator
from citevault.domain.search import Answer, Evidence, Question
from citevault.domain.verification import Verification
from citevault.rag.evidence import NO_EVIDENCE
from citevault.rag.extract_scope import matching_sentence, uncovered
from citevault.rag.incremental import Preview
from citevault.rag.policy_evidence import resolve, unsupported_allowance
from citevault.rag.prompts import Preparation, key_for_prompt, prepare, replay_key
from citevault.rag.verification import verify


def select_result(
    extraction: Answer, job: Preparation, run: RunInfo | None, checks: Verification | None
) -> VerificationEvent:
    result = extraction
    if job.gate in {Gate.BLOCKED, Gate.TOO_LONG}:
        result = Answer(status="abstained", answer=NO_EVIDENCE, evidence=())
    elif extraction.status in {"verified", "partial"} and all(
        e.amount for e in extraction.evidence
    ):
        # Even if the model declines a comparison, a single, independently checked
        # row can still be shown without inferring the difference.
        result = extraction
    elif checks is not None:
        result = checks.answer
    elif job.gate == Gate.WEAK and extraction.status != "verified":
        result = Answer(status="abstained", answer=NO_EVIDENCE, evidence=())

    review = Review(
        gate=job.gate,
        signals=job.flags,
        submitted_sources=tuple(p.passage_id for p in job.sources) if run is not None else (),
        response=run,
        verification=checks,
        answer_origin="refusal"
        if result.status == "abstained"
        else "calculation"
        if result.difference
        else "model"
        if checks and result is checks.answer
        else "extraction",
    )
    return VerificationEvent(result=result, review=review)


def with_policy_evidence(
    request: Question,
    trace: SearchTrace,
    decision: VerificationEvent,
    *,
    check_tables: bool = False,
) -> VerificationEvent:
    review = decision.review
    if review is None or review.gate not in {Gate.READY, Gate.WEAK}:
        return decision
    resolution = resolve(
        request, trace, decision.result, check_tables=check_tables and not review.response
    )
    if resolution is None:
        if unsupported_allowance(request.question, decision.result):
            return VerificationEvent(
                result=Answer(
                    status="abstained",
                    answer="I couldn't verify the requested period or unit from the leave policy.",
                    evidence=(),
                ),
                review=review.model_copy(
                    update={
                        "answer_origin": "refusal",
                        "evidence_rule": EvidenceRule.UNSUPPORTED_PERIOD,
                    }
                ),
            )
        return decision
    # Keep the draft and its rejections intact. The additional evidence
    # comes from a local check, never from an invented model claim.
    return VerificationEvent(
        result=resolution.answer,
        review=review.model_copy(
            update={
                "answer_origin": "refusal"
                if resolution.answer.status == "abstained"
                else "extraction",
                "evidence_rule": resolution.rule,
                "table_lookup": resolution.table_lookup,
            }
        ),
    )


def check_extract(request: Question, decision: VerificationEvent) -> VerificationEvent:
    """Withhold a loose quotation without changing model reviews or structured checks."""
    review = decision.review
    if (
        not review
        or review.response
        or review.evidence_rule
        or review.answer_origin != "extraction"
        or decision.result.status not in {"linked", "partial"}
    ):
        return decision
    for item in decision.result.evidence:
        if item.amount or not (terms := uncovered(request.question, item.source)):
            continue
        split = not uncovered(request.question, item.source, single_sentence=False)
        gap = ExtractGap(
            passage_id=item.source.passage_id, terms=terms, split_across_sentences=split
        )
        return VerificationEvent(
            result=Answer(
                status="abstained",
                answer="The details appear in separate sentences. I couldn't confirm they belong to the same rule."
                if split
                else "I couldn't verify every detail against the selected passage.",
                evidence=(),
            ),
            review=review.model_copy(
                update={
                    "answer_origin": "refusal",
                    "evidence_rule": EvidenceRule.UNMATCHED_DETAILS,
                    "extract_gap": gap,
                }
            ),
        )
    return decision


def focus_long_quote(
    request: Question, trace: SearchTrace, decision: VerificationEvent
) -> VerificationEvent:
    result, review = decision.result, decision.review
    if not (
        result.status == "linked"
        and len(result.evidence) == 1
        and review
        and review.answer_origin == "extraction"
        and not review.evidence_rule
        and not review.response
    ):
        return decision
    [item] = result.evidence
    if not any(
        hit.window and hit.selected and hit.source.passage_id == item.source.passage_id
        for branch in trace.ranking
        for hit in branch.passages
    ):
        return decision
    excerpt = matching_sentence(request.question, item.source)
    if not excerpt:
        return decision
    evidence = Evidence(index=item.index, source=item.source, excerpt=excerpt)
    # The answer and the cited source still carry the complete paragraph.
    return VerificationEvent(
        result=result.model_copy(update={"evidence": (evidence,)}), review=review
    )


type OfflineReader = Literal["original", "wording", "current"]


async def assistance(
    request: Question,
    trace: SearchTrace,
    extraction: Answer,
    records: Recordings | None,
    model: Generator | None,
    *,
    policy_checks: bool = True,
    reader: OfflineReader = "current",
) -> AsyncGenerator[Event]:
    job = prepare(request, trace)
    run = None
    checks = None
    prompt = job.prompt
    completion = None
    if prompt is not None:
        key = replay_key(request, trace, job.sources, prompt)
        record = records.find(key, prompt) if records and model is None else None
        if record or model:
            yield SourcesEvent(passages=tuple(p.passage_id for p in job.sources))
            yield StepEvent(node="generate", status="started")
            start = perf_counter()
            if model is not None:
                stream = stream_completion(model, prompt)
            elif record is not None:
                stream = recorded_completion(record.response)
            else:
                raise IncompleteGeneration()
            preview = Preview(job.sources, request.question)
            async with aclosing(stream) as parts:
                async for part in parts:
                    if isinstance(part, Completion):
                        completion = part
                    else:
                        for claim in preview.append(part.text):
                            yield TokenEvent(source_slot=claim.source, delta=claim.statement)
            if completion is None or completion.prompt_sha256 != key_for_prompt(prompt):
                raise IncompleteGeneration()
            run = completion.info("live" if model else "recorded")
            yield StepEvent(
                node="generate",
                status="completed",
                latency_ms=round(1000 * (perf_counter() - start), 2),
            )

    yield StepEvent(node="verify", status="started")
    start = perf_counter()
    if completion is not None:
        try:
            draft = Draft.model_validate_json(completion.text)
        except ValidationError:
            raise IncompleteGeneration() from None
        checks = verify(request, draft, job.sources)
    decision = select_result(extraction, job, run, checks)
    if policy_checks:
        # Study replays can isolate the two post-study checks. API callers
        # always receive the current reader and cannot select a past revision.
        decision = with_policy_evidence(request, trace, decision, check_tables=reader == "current")
        if reader != "original":
            decision = check_extract(request, decision)
            decision = focus_long_quote(request, trace, decision)
    yield StepEvent(
        node="verify", status="completed", latency_ms=round(1000 * (perf_counter() - start), 2)
    )
    yield decision
