"""Rebuild all denominators and check SQL ground truth against an independent full scan."""

from collections import defaultdict
from collections.abc import Sequence
from itertools import product
from math import ceil
from statistics import median

import numpy as np
from numpy.typing import NDArray

from citevault.adapters.db.vector_lab import K, Probe, Search
from citevault.domain.policy import Persona
from citevault.domain.search import Contract
from citevault.evaluation.scale.measure import Experiment
from citevault.evaluation.scale.workload import (
    BUILD_COUNT,
    PER_DOCUMENT,
    QUERIES,
    SEED,
    VISIBLE,
    Workload,
)


class Summary(Contract):
    role: Persona
    method: Search
    eligible: int
    queries: int
    indexed: int
    returned: int
    matched: int
    matched_by_build: tuple[int, ...]
    short: int
    perfect: int
    median_ms: float
    p95_ms: float
    buffer_hits_median: float
    buffer_reads_median: float

    @property
    def recall(self) -> float:
        return self.matched / (self.queries * K)


def neighbors(
    result: Probe, scores: NDArray[np.float64], *, exact: bool, example: bool
) -> set[int]:
    """Database IDs start at one. Reject any hidden, repeated or out-of-order neighbor."""
    ids = set(result.ids)
    if len(ids) != len(result.ids) or len(ids) > K or any(i < 1 or i > len(scores) for i in ids):
        raise ValueError("Invalid or inaccessible neighbor")
    plan = result.plan
    if (plan is not None) != example:
        raise ValueError("Missing or unexpected plan sample")
    if plan and (plan.rows != len(ids) or plan.graph != result.graph):
        raise ValueError("Plan and returned rows disagree")
    ordered = scores[np.asarray(result.ids, dtype=int) - 1]
    if np.any(np.diff(ordered) > 0.000005):
        raise ValueError("Unexpected distance order")
    if exact:
        best = np.argsort(-scores)[: K + 1]
        if scores[best[K - 1]] - scores[best[K]] < 0.000005:
            raise ValueError("Ambiguous cutoff in the reference")
        if result.graph or ids != set((best[:K] + 1).tolist()):
            raise ValueError("Exact result does not match the independent full scan")
    return ids


def _summarize(
    role: Persona, method: Search, results: Sequence[Probe], matched: Sequence[int]
) -> Summary:
    elapsed = sorted(x.execution_us for x in results)
    return Summary(
        role=role,
        method=method,
        eligible=PER_DOCUMENT * VISIBLE[role],
        queries=len(results),
        indexed=sum(x.graph for x in results),
        returned=sum(len(x.ids) for x in results),
        matched=sum(matched),
        matched_by_build=tuple(
            sum(matched[i : i + QUERIES]) for i in range(0, len(matched), QUERIES)
        ),
        short=sum(len(x.ids) < K for x in results),
        perfect=sum(v == K for v in matched),
        median_ms=median(elapsed) / 1000,
        p95_ms=elapsed[ceil(0.95 * len(results)) - 1] / 1000,
        buffer_hits_median=median(x.hits for x in results),
        buffer_reads_median=median(x.reads for x in results),
    )


def score(experiment: Experiment, data: Workload) -> list[Summary]:
    if (
        experiment.schema_version != 1
        or experiment.seed != SEED
        or data.digest != experiment.input_sha256
    ):
        raise ValueError("The workload changed")
    if len(experiment.rounds) != BUILD_COUNT:
        raise ValueError("Expected three independent graph builds")
    all_scores = data.cosine_scores()
    expected = set(product(Persona, range(QUERIES), Search))
    results: dict[tuple[Persona, Search], list[Probe]] = defaultdict(list)
    matched: dict[tuple[Persona, Search], list[int]] = defaultdict(list)
    for run in experiment.rounds:
        lookup = {(t.role, t.query, t.method): t.result for t in run.trials}
        if len(lookup) != len(run.trials) or set(lookup) != expected:
            raise ValueError("Missing, repeated or unexpected trial")
        for (role, q, method), result in lookup.items():
            ref = lookup[role, q, Search.EXACT]
            ids = neighbors(
                result,
                all_scores[q, : PER_DOCUMENT * VISIBLE[role]],
                exact=method is Search.EXACT,
                example=q == 0,
            )
            results[role, method].append(result)
            matched[role, method].append(len(ids.intersection(ref.ids)))
    return [
        _summarize(role, m, results[role, m], matched[role, m])
        for role, m in product(Persona, Search)
    ]
