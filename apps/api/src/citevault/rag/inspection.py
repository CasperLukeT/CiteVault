from collections.abc import Sequence
from dataclasses import dataclass

from citevault.application.retrieval import Branch
from citevault.domain.events import Candidate, EditionSearch
from citevault.domain.reranking import WindowScores
from citevault.domain.search import PassageMatch, Question
from citevault.rag.fusion import Cut
from citevault.rag.ranking import (
    SECTION_BUDGET,
    CrossEncoder,
    Ranking,
    context_for,
    rerank,
    unique_sections,
)


@dataclass(frozen=True)
class RankedEdition:
    context: list[PassageMatch]
    trace: EditionSearch


def explain(branch: Branch, ranking: Ranking, limit: int, *, omitted: bool) -> RankedEdition:
    context = context_for(branch, ranking.rows, expand=True, limit=limit)
    direct = {p.passage_id for p in unique_sections(ranking.rows)[:limit]}
    selected = {p.passage_id for p in context}
    positions = {pos.passage_id: (i, pos) for i, pos in enumerate(branch.hits.positions, 1)}
    scored = {p.passage_id: i for i, p in enumerate(ranking.rows, 1)}
    hits = {p.passage_id: p for p in branch.hits.candidates(Cut.UNION)}
    for row in context:
        hits.setdefault(row.passage_id, row)
    candidates = []
    windows = ranking.scores.windows if isinstance(ranking.scores, WindowScores) else {}
    for pid, row in hits.items():
        position = positions.get(pid)
        candidates.append(
            Candidate(
                source=row,
                fts_rank=position[1].fts_rank if position else None,
                dense_rank=position[1].dense_rank if position else None,
                rrf_rank=position[0] if position else None,
                rrf_score=position[1].score if position else None,
                rerank_rank=scored.get(pid),
                rerank_score=ranking.scores.get(pid),
                window=windows.get(pid),
                selected="direct" if pid in direct else "sibling" if pid in selected else None,
            )
        )
    return RankedEdition(
        context, EditionSearch(version=branch.version, omitted=omitted, passages=tuple(candidates))
    )


def rank_editions(
    question: Question, branches: Sequence[Branch], model: CrossEncoder
) -> list[RankedEdition]:
    return [
        explain(
            branch,
            rerank(question.question, branch, Cut.STANDARD, model),
            SECTION_BUDGET // len(branches),
            omitted=i == 0 and question.omit_earlier_evidence,
        )
        for i, branch in enumerate(branches)
    ]
