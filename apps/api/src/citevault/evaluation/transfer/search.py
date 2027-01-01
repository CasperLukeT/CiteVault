"""Replay both search paths from SQL ranks and measured cross-encoder scores."""

from collections import defaultdict
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from typing import Annotated
from uuid import UUID

from pydantic import Field

from citevault.application.retrieval import Branch
from citevault.domain.events import SearchTrace
from citevault.domain.search import Contract, PassageMatch, Question
from citevault.evaluation.dataset import Case, EvidenceKey, key_for
from citevault.evaluation.metrics import Observation
from citevault.evaluation.runner import assess
from citevault.rag.fusion import CANDIDATES, Cut, Retrieval
from citevault.rag.inspection import RankedEdition, explain
from citevault.rag.ranking import SECTION_BUDGET, CrossEncoder, rerank
from citevault.rag.verification import check_scope

type Score = Annotated[float, Field(ge=0, le=1, allow_inf_nan=False)]


class EditionRanks(Contract):
    version: int | None
    keywords: tuple[EvidenceKey, ...] = Field(max_length=25)
    vectors: tuple[EvidenceKey, ...] = Field(min_length=1, max_length=25)
    keyword_scores: dict[EvidenceKey, Score]
    hybrid_scores: dict[EvidenceKey, Score]


class SearchRecord(Contract):
    id: str
    editions: tuple[EditionRanks, ...]


def record(
    case: Case,
    branches: Sequence[Branch],
    model: CrossEncoder,
    library: Mapping[str, PassageMatch],
) -> SearchRecord:
    """Capture only public, role-visible results. Never save text supplied by a database."""
    entries = []
    for version, branch in zip(case.request.versions, branches, strict=True):
        if branch.version != version:
            raise ValueError(f"{case.id}: wrong edition in database result")
        hits = branch.hits
        expected = _restore(
            case, version, [key_for(h) for h in hits.fts], [key_for(h) for h in hits.dense], library
        )
        for h in [*hits.fts, *hits.dense]:
            if h.model_copy(update={"fts_score": None, "dense_score": None}) != library[key_for(h)]:
                raise ValueError(f"{case.id}: source differs from the original handbook")
        if expected.parents != branch.parents:
            raise ValueError(f"{case.id}: parent section content changed")
        entries.append(
            EditionRanks(
                version=version,
                keywords=tuple(key_for(h) for h in hits.fts),
                vectors=tuple(key_for(h) for h in hits.dense),
                keyword_scores=_measure(case.request, Retrieval(hits.fts, []), model),
                hybrid_scores=_measure(case.request, hits, model),
            )
        )
    return SearchRecord(id=case.id, editions=tuple(entries))


def _measure(request: Question, hits: Retrieval, model: CrossEncoder) -> dict[str, float]:
    pool = hits.candidates(Cut.STANDARD)
    scores = model.score(request.question, pool)
    return {key_for(hit): scores[hit.passage_id] for hit in pool}


def _restore(
    case: Case,
    version: int | None,
    keywords: Sequence[str],
    vectors: Sequence[str],
    library: Mapping[str, PassageMatch],
) -> Branch:
    if len(set(keywords)) != len(keywords) or len(set(vectors)) != len(vectors):
        raise ValueError(f"{case.id}: duplicate passage in a SQL ranking")
    if not set(keywords).union(vectors).issubset(library):
        raise ValueError(f"{case.id}: source outside the fixed handbook")
    fts = [library[k] for k in keywords]
    dense = [library[k] for k in vectors]
    ids = {p.section_id for p in fts + dense}
    siblings: dict[UUID, list[PassageMatch]] = defaultdict(list)
    for p in library.values():
        if p.section_id in ids:
            if (
                not case.persona.permits(p.document.min_role)
                or p.document.family in case.forbidden_families
                or (version is not None and version != p.document.version)
            ):
                raise ValueError(f"{case.id}: forbidden source or wrong edition")
            siblings[p.section_id].append(p)
    check_scope(case.request, [p for group in siblings.values() for p in group])
    for group in siblings.values():
        group.sort(key=lambda hit: hit.ordinal)
    return Branch(version, Retrieval(fts, dense), dict(siblings), [], 0, 0, 0)


@dataclass(frozen=True)
class MeasuredScores:
    values: Mapping[str, float]

    def score(self, question: str, hits: Sequence[PassageMatch]) -> dict[UUID, float]:
        if {key_for(h) for h in hits} != self.values.keys():
            raise ValueError("The reranked candidate set changed")
        return {h.passage_id: self.values[key_for(h)] for h in hits}


@dataclass(frozen=True)
class SearchPath:
    trace: SearchTrace
    context: tuple[list[PassageMatch], ...]


@dataclass(frozen=True)
class Replay:
    methods: dict[str, Observation]
    offline: SearchPath
    hybrid: SearchPath


def _path(case: Case, ranked: list[RankedEdition], *, hybrid: bool) -> SearchPath:
    return SearchPath(
        trace=SearchTrace(
            persona=case.persona,
            embedding="recorded" if hybrid else "unavailable",
            limit=CANDIDATES,
            sections_per_search=SECTION_BUDGET // len(ranked),
            ranking=tuple(branch.trace for branch in ranked),
        ),
        context=tuple(branch.context for branch in ranked),
    )


def replay(case: Case, raw: SearchRecord, library: Mapping[str, PassageMatch]) -> Replay:
    if (
        case.id != raw.id
        or tuple(e.version for e in raw.editions) != case.request.versions
        or case.request.omit_earlier_evidence
    ):
        raise ValueError("Case or requested editions changed")
    full = [_restore(case, e.version, e.keywords, e.vectors, library) for e in raw.editions]
    words = [_restore(case, e.version, e.keywords, (), library) for e in raw.editions]

    methods = {
        label: assess(case, full, rows, expand=True)
        for label, rows in {
            "keyword": [b.hits.fts for b in full],
            "vector": [b.hits.dense for b in full],
            "fusion": [b.hits.candidates(Cut.STANDARD) for b in full],
        }.items()
    }

    def rank(branches: list[Branch], *, hybrid: bool) -> SearchPath:
        ranked = []
        lists = []
        for b, e in zip(branches, raw.editions, strict=True):
            scores = MeasuredScores(e.hybrid_scores if hybrid else e.keyword_scores)
            ranking = rerank(case.request.question, b, Cut.STANDARD, scores)
            lists.append(ranking.rows)
            ranked.append(explain(b, ranking, SECTION_BUDGET // len(branches), omitted=False))
        methods["hybrid" if hybrid else "offline"] = assess(case, branches, lists, expand=True)
        return _path(case, ranked, hybrid=hybrid)

    offline = rank(words, hybrid=False)
    hybrid = rank(full, hybrid=True)
    return Replay(methods, offline, hybrid)
