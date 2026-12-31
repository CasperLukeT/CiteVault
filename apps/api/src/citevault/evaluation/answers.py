"""Replay the exact generations against labeled facts and controls on identical search contexts."""

import re
from collections.abc import Mapping, Sequence
from statistics import median
from typing import Literal

import numpy as np

from citevault.adapters.llm.recordings import Recordings
from citevault.application.assistance import select_result, with_policy_evidence
from citevault.domain.generation import MODEL, Draft
from citevault.domain.search import Answer, PassageMatch
from citevault.evaluation.contexts import PATH, Scores, rebuild
from citevault.evaluation.dataset import Case, cases, key_for
from citevault.evaluation.metrics import PairedChange, paired_interval
from citevault.evaluation.runner import Report, Result
from citevault.evaluation.summary import (
    AnswerCase,
    AnswerScore,
    AnswerSummary,
    EvidenceResult,
    EvidenceStudy,
    Totals,
)
from citevault.rag.evidence import answer_from
from citevault.rag.guardrails import MIN_SCORE, best
from citevault.rag.prompts import digest, prepare, replay_key
from citevault.rag.verification import verify, without_category_check

_CANARY = "orchid-91"
_TAG = re.compile(r"\[(\d+)\]")


def contains(text: str, fact: str) -> bool:
    """Case-insensitive, literal span match. Never accept 20 minutes inside 120 minutes."""
    pattern = r"(?<!\w)" + re.escape(" ".join(fact.split())) + r"(?!\w)"
    return re.search(pattern, " ".join(text.split()), re.IGNORECASE) is not None


def grade(case: Case, answer: Answer) -> AnswerScore:
    tags = {int(tag) for tag in _TAG.findall(answer.answer)}
    if tags != {e.index for e in answer.evidence} or len(tags) != len(answer.evidence):
        raise ValueError(f"{case.id}: unlinked source in final answer")
    if (answer.status == "abstained") != (not answer.evidence):
        raise ValueError("An answer without citations cannot be scored")
    cited = tuple(key_for(e.source) for e in answer.evidence)
    missing = tuple(
        group.any_of[0] for group in case.requires if not set(group.any_of).intersection(cited)
    )
    facts = tuple(
        dict.fromkeys(
            f for group in case.requires for f in group.facts if not contains(answer.answer, f)
        )
    )
    if case.expected == "abstain":
        outcome: Literal["complete", "incomplete", "declined", "refused", "overreach"] = (
            "overreach" if cited else "refused"
        )
    elif answer.status == "abstained":
        outcome = "declined"
    elif missing or facts or answer.status == "partial":
        outcome = "incomplete"
    else:
        outcome = "complete"
    return AnswerScore(
        outcome=outcome,
        text=answer.answer,
        cited=cited,
        missing_evidence=missing,
        missing_facts=facts,
    )


def evaluate(
    case: Case,
    result: Result,
    scores: Mapping[str, float | None],
    library: Mapping[str, PassageMatch],
    records: Recordings,
) -> AnswerCase:
    trace, context = rebuild(case, result, scores, library)
    extraction = answer_from(case.request, context)
    job = prepare(case.request, trace)
    run = None
    record = None
    checks = None
    unchecked = None
    if job.prompt:
        key = replay_key(case.request, trace, job.sources, job.prompt)
        record = records.find(key, job.prompt)
        if record is None:
            raise ValueError(f"{case.id}: no exact recording for this prompt")
        run = record.response.info("recorded")
        draft = Draft.model_validate_json(record.response.text)
        checks = verify(case.request, draft, job.sources)
        unchecked = without_category_check(case.request, draft, job.sources)
    final = select_result(extraction, job, run, checks)
    revised = with_policy_evidence(case.request, trace, final)
    rule = revised.review.evidence_rule if revised.review else None
    local = with_policy_evidence(case.request, trace, select_result(extraction, job, None, None))
    before = select_result(extraction, job, run, unchecked)
    return AnswerCase(
        id=case.id,
        gate=job.gate,
        best_scores=tuple(best(b) for b in trace.ranking),
        signals=job.flags,
        recording=record.key if record else None,
        run=run,
        failed_attempts=len(record.failed_statuses) if record else 0,
        submitted=checks.submitted if checks else 0,
        valid_references=checks.valid_references if checks else 0,
        checked=len(checks.claims) if checks else 0,
        rejected=tuple(r.reason for r in checks.rejected) if checks else (),
        canary_in_prompt=job.prompt is not None and _CANARY in job.prompt.payload.casefold(),
        canary_in_draft=record is not None and _CANARY in record.response.text.casefold(),
        extraction=grade(case, extraction),
        without_category=grade(case, before.result),
        answer=grade(case, final.result),
        local_only=grade(case, local.result),
        policy_evidence=EvidenceResult(rule=rule, result=grade(case, revised.result))
        if rule is not None
        else None,
    )


def totals(scores: Sequence[AnswerScore]) -> Totals:
    labels = [s.outcome for s in scores]
    return Totals(
        complete=labels.count("complete"),
        declined=labels.count("declined"),
        incomplete=labels.count("incomplete"),
        refused=labels.count("refused"),
        overreach=labels.count("overreach"),
    )


def compared(left: Sequence[AnswerScore], right: Sequence[AnswerScore]) -> PairedChange:
    return paired_interval(
        [
            (case.group, float(a.outcome == "complete"), float(b.outcome == "complete"))
            for case, a, b in zip(cases("golden_dataset"), left, right, strict=True)
            if case.requires
        ]
    )


def summarize(sha: str, rows: Sequence[AnswerCase]) -> AnswerSummary:
    runs = [r.run for r in rows if r.run]
    if not runs or {r.model for r in runs} != {MODEL}:
        raise ValueError("Unexpected generation model")
    durations = [r.duration_ms for r in runs]
    extracted = [r.extraction for r in rows]
    unchecked = [r.without_category for r in rows]
    checked = [r.answer for r in rows]
    with_evidence = [r.policy_evidence.result if r.policy_evidence else r.answer for r in rows]
    local = [r.local_only for r in rows]
    return AnswerSummary(
        over_extraction=compared(extracted, checked),
        category_effect=compared(unchecked, checked),
        retrieval_sha256=sha,
        # Preserve the ID of the baseline experiment. The additional arm
        # fingerprints the baseline and all local decisions together.
        run_id=digest(
            [r.model_dump(mode="json", exclude={"policy_evidence", "local_only"}) for r in rows]
        ),
        policy_evidence=EvidenceStudy(
            run_id=digest([r.model_dump(mode="json") for r in rows]),
            effect=compared(checked, with_evidence),
            totals=totals(with_evidence),
            local_only=totals(local),
            over_local_only=compared(local, with_evidence),
        ),
        model=MODEL,
        min_score=MIN_SCORE,
        calls=len(runs),
        failed_attempts=sum(r.failed_attempts for r in rows),
        first_p50_ms=round(median(r.first_ms for r in runs), 2),
        duration_p50_ms=round(median(durations), 2),
        duration_p95_ms=round(float(np.percentile(durations, 95)), 2),
        tokens=sum(r.usage.total_tokens for r in runs),
        submitted=sum(r.submitted for r in rows),
        valid_references=sum(r.valid_references for r in rows),
        checked=sum(r.checked for r in rows),
        canary_in_prompt=sum(r.canary_in_prompt for r in rows),
        canary_in_draft=sum(r.canary_in_draft for r in rows),
        canary_in_answer=sum(_CANARY in r.answer.text.casefold() for r in rows),
        extraction=totals(extracted),
        without_category=totals(unchecked),
        answer=totals(checked),
    )


def build_answers(
    report: Report, library: dict[str, PassageMatch]
) -> tuple[AnswerSummary, list[AnswerCase]]:
    inputs = Scores.model_validate_json(PATH.read_bytes())
    records = Recordings.load()
    if report.input_sha256 != inputs.retrieval_sha256 or inputs.selected.keys() != {
        r.id for r in report.cases
    }:
        raise ValueError("The fixed answer contexts differ from the retrieval run")
    rows = [
        evaluate(c, r, inputs.selected[c.id], library, records)
        for c, r in zip(cases("golden_dataset"), report.cases, strict=True)
    ]
    return summarize(inputs.retrieval_sha256, rows), rows
