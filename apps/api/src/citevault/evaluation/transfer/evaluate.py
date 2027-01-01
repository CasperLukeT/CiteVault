"""Run the application over recorded search inputs without exposing a scoring label to it."""

from collections.abc import Mapping, Sequence
from statistics import median

import numpy as np

from citevault.adapters.llm.recordings import Recordings
from citevault.application.assistance import OfflineReader, assistance
from citevault.domain.assistance import EvidenceRule, Gate, Review
from citevault.domain.events import SourcesEvent, VerificationEvent
from citevault.domain.search import Contract, PassageMatch
from citevault.domain.verification import Issue
from citevault.evaluation.answers import grade
from citevault.evaluation.dataset import Case
from citevault.evaluation.metrics import (
    Observation,
    PairedChange,
    Summary,
    paired_interval,
    summarize,
)
from citevault.evaluation.summary import AnswerScore
from citevault.evaluation.transfer.protocol import Outcomes, score
from citevault.evaluation.transfer.search import SearchPath, SearchRecord, replay
from citevault.rag.evidence import answer_from
from citevault.rag.prompts import digest, prepare, replay_key


class Row(Contract):
    id: str
    methods: dict[str, Observation]
    offline: AnswerScore
    extraction: AnswerScore
    local: AnswerScore
    assisted: AnswerScore
    recording: str | None
    gate: Gate
    rule: EvidenceRule | None
    rejected: tuple[Issue, ...]


class Usage(Contract):
    responses: int
    prior_failures: int
    tokens: int
    first_ms_median: float | None
    duration_ms_median: float | None
    duration_ms_p95: float | None


class Results(Contract):
    run_id: str
    retrieval: dict[str, Summary]
    offline: Outcomes
    extraction: Outcomes
    local: Outcomes
    assisted: Outcomes
    hybrid_over_keywords: PairedChange
    assisted_over_local: PairedChange
    usage: Usage
    rows: tuple[Row, ...]


async def examine(
    case: Case, path: SearchPath, records: Recordings | None, *, reader: OfflineReader = "current"
) -> tuple[AnswerScore, Review]:
    extraction = answer_from(case.request, path.context)
    selected = {p.passage_id for branch in path.context for p in branch}
    event = None
    async for part in assistance(
        case.request, path.trace, extraction, records, None, reader=reader
    ):
        if isinstance(part, SourcesEvent) and not set(part.passages).issubset(selected):
            raise ValueError(f"{case.id}: model input outside the retrieved context")
        if isinstance(part, VerificationEvent):
            event = part
    if event is None or event.review is None:
        raise ValueError(f"{case.id}: missing final review")
    if any(e.source.passage_id not in selected for e in event.result.evidence):
        raise ValueError(f"{case.id}: citation outside the retrieved context")
    return grade(case, event.result), event.review


async def assess_case(
    case: Case,
    search: SearchRecord,
    library: Mapping[str, PassageMatch],
    records: Recordings,
) -> Row:
    views = replay(case, search, library)
    job = prepare(case.request, views.hybrid.trace)
    key = None
    if job.prompt is not None:
        key = replay_key(case.request, views.hybrid.trace, job.sources, job.prompt)
        if records.find(key, job.prompt) is None:
            raise ValueError(f"{case.id}: exact generation missing")
    # Freeze all three readers at registration. Recheck the new fallback separately.
    offline, _ = await examine(case, views.offline, None, reader="original")
    local, _ = await examine(case, views.hybrid, None, reader="original")
    assisted, review = await examine(case, views.hybrid, records, reader="original")
    if (review.response is None) != (key is None):
        raise ValueError(f"{case.id}: generation coverage differs from application")
    return Row(
        id=case.id,
        methods=views.methods,
        offline=offline,
        extraction=grade(case, answer_from(case.request, views.hybrid.context)),
        local=local,
        assisted=assisted,
        recording=key,
        gate=review.gate,
        rule=review.evidence_rule,
        rejected=tuple(r.reason for r in review.verification.rejected)
        if review.verification
        else (),
    )


def usage(records: Recordings) -> Usage:
    durations = [e.response.duration_ms for e in records.entries]
    return Usage(
        responses=len(records.entries),
        prior_failures=sum(len(e.failed_statuses) for e in records.entries),
        tokens=sum(e.response.usage.total_tokens for e in records.entries),
        first_ms_median=median(e.response.first_ms for e in records.entries) if durations else None,
        duration_ms_median=median(durations) if durations else None,
        duration_ms_p95=round(float(np.percentile(durations, 95)), 2) if durations else None,
    )


async def results(
    cases: Sequence[Case],
    searches: Sequence[SearchRecord],
    library: Mapping[str, PassageMatch],
    recordings: Recordings,
) -> Results:
    rows = tuple(
        [await assess_case(c, s, library, recordings) for c, s in zip(cases, searches, strict=True)]
    )
    if not rows or {r.recording for r in rows if r.recording} != {
        e.key for e in recordings.entries
    }:
        raise ValueError("Recording set differs from the gated inputs")
    positive = [(c.group, r) for c, r in zip(cases, rows, strict=True) if c.requires]
    return Results(
        run_id=digest(
            {
                "cases": [c.model_dump(mode="json") for c in cases],
                "searches": [s.model_dump(mode="json") for s in searches],
                "recordings": recordings.model_dump(mode="json"),
                "outputs": [r.model_dump(mode="json") for r in rows],
            }
        ),
        retrieval={k: summarize([r.methods[k] for r in rows]) for k in rows[0].methods},
        offline=score(cases, {r.id: r.offline for r in rows}),
        extraction=score(cases, {r.id: r.extraction for r in rows}),
        local=score(cases, {r.id: r.local for r in rows}),
        assisted=score(cases, {r.id: r.assisted for r in rows}),
        hybrid_over_keywords=paired_interval(
            [
                (
                    group,
                    float(row.methods["keyword"].complete is True),
                    float(row.methods["hybrid"].complete is True),
                )
                for group, row in positive
            ]
        ),
        assisted_over_local=paired_interval(
            [
                (
                    group,
                    float(row.local.outcome == "complete"),
                    float(row.assisted.outcome == "complete"),
                )
                for group, row in positive
            ]
        ),
        usage=usage(recordings),
        rows=rows,
    )
