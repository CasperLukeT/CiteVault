"""Build a reproducible context from independently ranked editions."""

from collections.abc import Sequence
from dataclasses import dataclass
from itertools import zip_longest
from typing import Protocol
from uuid import UUID

from citevault.application.retrieval import Branch
from citevault.domain.search import PassageMatch
from citevault.rag.fusion import Cut

SECTION_BUDGET = 4


class CrossEncoder(Protocol):
    def score(self, question: str, hits: Sequence[PassageMatch]) -> dict[UUID, float]: ...


@dataclass(frozen=True)
class Ranking:
    rows: list[PassageMatch]
    scores: dict[UUID, float]


def rerank(query: str, branch: Branch, cut: Cut, model: CrossEncoder) -> Ranking:
    candidates = branch.hits.candidates(cut)
    scores = model.score(query, candidates)
    ordered = sorted(candidates, key=lambda row: -scores[row.passage_id])
    return Ranking(ordered, scores)


def unique_sections(hits: Sequence[PassageMatch]) -> list[PassageMatch]:
    by_section: dict[UUID, PassageMatch] = {}
    for hit in hits:
        by_section.setdefault(hit.section_id, hit)
    return list(by_section.values())


def interleave(rankings: Sequence[Sequence[PassageMatch]]) -> list[PassageMatch]:
    return [hit for group in zip_longest(*rankings) for hit in group if hit is not None]


def context_for(
    branch: Branch, ranking: Sequence[PassageMatch], *, expand: bool, limit: int
) -> list[PassageMatch]:
    result = []
    for hit in unique_sections(ranking)[:limit]:
        result.append(hit)
        if expand:
            result.extend(
                row for row in branch.parents[hit.section_id] if row.passage_id != hit.passage_id
            )
    return result
