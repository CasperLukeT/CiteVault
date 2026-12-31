"""Passage-level reciprocal rank fusion with a configurable candidate budget."""

from collections.abc import Sequence
from dataclasses import dataclass
from enum import StrEnum
from uuid import UUID

from citevault.domain.search import PassageMatch

RRF_K = 60
CANDIDATES = 20


class Cut(StrEnum):
    STANDARD = "standard"
    RESERVE = "reserve"
    UNION = "union"


@dataclass(frozen=True, slots=True)
class Position:
    passage_id: UUID
    fts_rank: int | None
    dense_rank: int | None

    @property
    def score(self) -> float:
        return sum(
            1 / (RRF_K + rank) for rank in (self.fts_rank, self.dense_rank) if rank is not None
        )

    @property
    def top_two(self) -> bool:
        return any(rank is not None and rank <= 2 for rank in (self.fts_rank, self.dense_rank))


def _ranks(ids: Sequence[UUID]) -> dict[UUID, int]:
    result = {pid: rank for rank, pid in enumerate(ids, 1)}
    if len(result) != len(ids):
        raise ValueError("Each branch must contain unique passages")
    return result


def fuse(fts: Sequence[UUID], dense: Sequence[UUID]) -> list[Position]:
    keywords, vectors = _ranks(fts), _ranks(dense)
    rows = [
        Position(pid, keywords.get(pid), vectors.get(pid))
        for pid in keywords.keys() | vectors.keys()
    ]
    return sorted(rows, key=lambda row: (-row.score, row.passage_id))


def shortlist(rows: Sequence[Position], cut: Cut) -> list[Position]:
    if cut == Cut.UNION:
        return list(rows)
    if cut == Cut.STANDARD:
        return list(rows[:CANDIDATES])

    # Reserve places before filling the rest by RRF. The output retains RRF order.
    selected = {row.passage_id for row in rows if row.top_two}
    for row in rows:
        if len(selected) >= CANDIDATES:
            break
        selected.add(row.passage_id)
    return [row for row in rows if row.passage_id in selected]


@dataclass(frozen=True)
class Retrieval:
    fts: list[PassageMatch]
    dense: list[PassageMatch]

    @property
    def positions(self) -> list[Position]:
        return fuse([p.passage_id for p in self.fts], [p.passage_id for p in self.dense])

    def candidates(self, cut: Cut) -> list[PassageMatch]:
        hits = {p.passage_id: p for p in self.fts}
        for match in self.dense:
            previous = hits.get(match.passage_id)
            if previous is not None:
                if previous.content != match.content or previous.document.id != match.document.id:
                    raise ValueError("Inconsistent source across retrieval branches")
                hits[match.passage_id] = previous.model_copy(
                    update={"dense_score": match.dense_score}
                )
            else:
                hits[match.passage_id] = match
        return [hits[row.passage_id] for row in shortlist(self.positions, cut)]
