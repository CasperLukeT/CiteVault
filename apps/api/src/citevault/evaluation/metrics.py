from collections import defaultdict
from collections.abc import Sequence
from math import log2

import numpy as np

from citevault.domain.search import Contract, PassageMatch
from citevault.evaluation.dataset import Case, key_for, section_of
from citevault.rag.ranking import unique_sections


class Observation(Contract):
    sections_at_5: tuple[str, ...]
    context_rows: tuple[str, ...]
    context_chars: int
    recall_at_5: float | None
    reciprocal_rank: float | None
    ndcg_at_5: float | None
    complete: bool | None


def contains_all(case: Case, rows: set[str]) -> bool:
    return all(not rows.isdisjoint(group.any_of) for group in case.requires)


def measure(
    case: Case, ranking: Sequence[PassageMatch], context: Sequence[PassageMatch]
) -> Observation:
    sections = [section_of(key_for(hit)) for hit in unique_sections(ranking)]
    keys = tuple(key_for(row) for row in context)
    chars = sum(len(row.content) for row in context)
    if not case.requires:
        return Observation(
            sections_at_5=tuple(sections[:5]),
            context_rows=keys,
            context_chars=chars,
            recall_at_5=None,
            reciprocal_rank=None,
            ndcg_at_5=None,
            complete=None,
        )
    # A table can require two rows from one section. Section metrics count it
    # once. Completeness still requires every independently labeled row.
    expected = {frozenset(section_of(key) for key in group.any_of) for group in case.requires}
    remaining = expected.copy()
    ranks = []
    for rank, label in enumerate(sections, 1):
        matched = {group for group in remaining if label in group}
        if matched:
            remaining.difference_update(matched)
            ranks.append(rank)
    recall = sum(not group.isdisjoint(sections[:5]) for group in expected) / len(expected)
    dcg = sum(1 / log2(rank + 1) for rank in ranks if rank <= 5)
    ideal = sum(1 / log2(rank + 1) for rank in range(1, min(5, len(expected)) + 1))
    return Observation(
        sections_at_5=tuple(sections[:5]),
        context_rows=keys,
        context_chars=chars,
        recall_at_5=recall,
        reciprocal_rank=1 / ranks[0] if ranks else 0,
        ndcg_at_5=dcg / ideal,
        complete=contains_all(case, set(keys)),
    )


class PairedChange(Contract):
    wins: int
    losses: int
    ties: int
    groups: int
    difference: float
    low: float
    high: float


def paired_interval(
    pairs: Sequence[tuple[str, float, float]], seed: int = 417, iterations: int = 5000
) -> PairedChange:
    """Resample fact groups with replacement. Keep every question in each drawn group."""
    if not pairs:
        raise ValueError("A paired comparison needs observations")
    grouped: dict[str, list[float]] = defaultdict(list)
    for group, left, right in pairs:
        grouped[group].append(right - left)
    groups = sorted(grouped)
    totals = np.array([sum(grouped[group]) for group in groups])
    sizes = np.array([len(grouped[group]) for group in groups])
    draws = np.random.default_rng(seed).integers(0, len(groups), size=(iterations, len(groups)))
    differences = totals[draws].sum(axis=1) / sizes[draws].sum(axis=1)
    lo, hi = np.quantile(differences, [0.025, 0.975])
    return PairedChange(
        wins=sum(b > a for _, a, b in pairs),
        losses=sum(b < a for _, a, b in pairs),
        ties=sum(b == a for _, a, b in pairs),
        groups=len(groups),
        difference=float(totals.sum() / len(pairs)),
        low=float(lo),
        high=float(hi),
    )


class Summary(Contract):
    answerable: int
    recall_at_5: float
    mrr: float
    ndcg_at_5: float
    complete: int
    mean_context_chars: float


def summarize(rows: Sequence[Observation]) -> Summary:
    useful = [row for row in rows if row.complete is not None]
    count = len(useful)
    if not count:
        raise ValueError("No answerable cases in this split")
    return Summary(
        answerable=count,
        recall_at_5=sum(r.recall_at_5 or 0.0 for r in useful) / count,
        mrr=sum(r.reciprocal_rank or 0.0 for r in useful) / count,
        ndcg_at_5=sum(r.ndcg_at_5 or 0.0 for r in useful) / count,
        complete=sum(r.complete is True for r in useful),
        mean_context_chars=sum(r.context_chars for r in useful) / count,
    )
