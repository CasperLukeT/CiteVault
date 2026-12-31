"""Public benchmark aggregates. This module never reads live requests or operational data."""

from datetime import datetime
from functools import lru_cache

from citevault.domain.search import Contract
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


class StudySummary(Contract):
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
