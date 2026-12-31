"""Public benchmark aggregates. This module never reads live requests or operational data."""

import json
from datetime import datetime
from functools import lru_cache
from typing import Literal

from pydantic import TypeAdapter

from citevault.domain.assistance import EvidenceRule, Gate, RunInfo, Signal
from citevault.domain.events import RewriteInfo
from citevault.domain.search import Contract
from citevault.domain.verification import Issue
from citevault.evaluation.dataset import EVAL
from citevault.evaluation.metrics import PairedChange, Summary


class TimeSummary(Contract):
    count: int
    p50_ms: float
    p95_ms: float
    mean_pairs: float | None


class Timings(Contract):
    utc: datetime
    input_sha256: str
    platform: str
    trials: int
    ranker_load_ms: float
    cold_first_cut_ms: float
    measurements: dict[str, TimeSummary]


class Comparison(Contract):
    baseline: str
    candidate: str
    recall_at_5: PairedChange
    completeness: PairedChange


class AnswerScore(Contract):
    outcome: Literal["complete", "incomplete", "declined", "refused", "overreach"]
    text: str
    cited: tuple[str, ...]
    missing_evidence: tuple[str, ...]
    missing_facts: tuple[str, ...]


class EvidenceResult(Contract):
    rule: EvidenceRule
    result: AnswerScore


class AnswerCase(Contract):
    id: str
    gate: Gate
    best_scores: tuple[float, ...]
    signals: tuple[Signal, ...]
    recording: str | None
    run: RunInfo | None
    failed_attempts: int
    submitted: int
    valid_references: int
    checked: int
    rejected: tuple[Issue, ...]
    canary_in_prompt: bool
    canary_in_draft: bool
    extraction: AnswerScore
    without_category: AnswerScore
    answer: AnswerScore
    policy_evidence: EvidenceResult | None
    local_only: AnswerScore


class Totals(Contract):
    complete: int
    declined: int
    incomplete: int
    refused: int
    overreach: int


class EvidenceStudy(Contract):
    run_id: str
    effect: PairedChange
    totals: Totals
    local_only: Totals
    over_local_only: PairedChange


class AnswerSummary(Contract):
    over_extraction: PairedChange
    category_effect: PairedChange
    retrieval_sha256: str
    run_id: str
    model: str
    min_score: float
    calls: int
    failed_attempts: int
    first_p50_ms: float
    duration_p50_ms: float
    duration_p95_ms: float
    tokens: int
    submitted: int
    valid_references: int
    checked: int
    canary_in_prompt: int
    canary_in_draft: int
    canary_in_answer: int
    extraction: Totals
    without_category: Totals
    answer: Totals
    policy_evidence: EvidenceStudy


class RetryCase(Contract):
    id: str
    initial_key: str
    answer_key: str | None
    rewrite: RewriteInfo
    best_scores: tuple[float, ...]
    gate: Gate
    context: tuple[str, ...]
    result: AnswerScore


class RetryStudy(Contract):
    effect: PairedChange
    trials: tuple[RetryCase, ...]
    searches: int
    answer_calls: int
    failed_attempts: int
    total_tokens: int
    totals: Totals


class StudySummary(Contract):
    retry: RetryStudy
    generation: AnswerSummary
    total: int
    answerable: int
    access_cases: int
    forbidden_seen: int
    losses_at_cut: int
    keyword_first_removed: int
    dense_first_removed: int
    passages: int
    editions: int
    families: int
    embedding_model: str
    ranker_revision: str
    timings: Timings
    methods: dict[str, Summary]
    comparisons: tuple[Comparison, ...]


@lru_cache(maxsize=1)
def latest() -> StudySummary:
    return StudySummary.model_validate_json((EVAL / "latest_report.json").read_bytes())


@lru_cache(maxsize=1)
def published_answers() -> dict[str, AnswerCase]:
    published = json.loads((EVAL / "study.json").read_bytes())
    if StudySummary.model_validate(published["summary"]) != latest():
        raise ValueError("The published results are inconsistent")
    rows = TypeAdapter(list[AnswerCase]).validate_python(published["answers"])
    return {row.id: row for row in rows}
