from collections.abc import Iterator
from dataclasses import replace

import pytest
from conftest import Databases

from citevault.application.query import inspect_query, local_models
from citevault.application.retrieval import retrieve
from citevault.domain.embedding import EmbeddingInput
from citevault.domain.events import Inspection
from citevault.domain.search import PassageMatch
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import Case, cases, key_for
from citevault.evaluation.transfer.search import SearchRecord, record, replay
from citevault.rag.prompts import prepare
from citevault.rag.ranking import interleave


@pytest.fixture(scope="module")
def library() -> dict[str, PassageMatch]:
    return sources()


def previous(*groups: str) -> Iterator[Case]:
    return (c for c in cases("golden_dataset") if c.id in groups)


def selected(inspection: Inspection) -> set[str]:
    return {
        key_for(p.source)
        for branch in inspection.trace.ranking
        for p in branch.passages
        if p.selected
    }


@pytest.mark.integration
async def test_reconstruct_both_edition_orders_and_app_prompts_from_public_sources(
    databases: Databases, library: dict[str, PassageMatch]
) -> None:
    models = local_models()
    for case in previous("meals-change", "blocked-case", "phone-ticket", "eligibility-old"):
        vector = models.fixtures.lookup(EmbeddingInput.question(case.request.question))
        branches = await retrieve(databases.reader, case.persona, case.request, vector)
        observed = record(case, branches, models.reranker, library)
        saved = SearchRecord.model_validate_json(observed.model_dump_json())
        actual = replay(case, saved, library)
        expected = await inspect_query(databases.reader, case.persona, case.request)
        assert selected(expected) == set(actual.methods["hybrid"].context_rows)
        assert (
            prepare(case.request, actual.hybrid.trace).prompt
            == prepare(case.request, expected.trace).prompt
        )
        assert actual.offline.trace.embedding == "unavailable"
        assert not any(row.dense_rank for b in actual.offline.trace.ranking for row in b.passages)
        for name, path in [("offline", actual.offline), ("hybrid", actual.hybrid)]:
            keys = tuple(key_for(p) for p in interleave(path.context))
            assert actual.methods[name].context_rows == keys


@pytest.mark.integration
async def test_replay_rejects_an_edited_ranking_even_below_the_candidate_cut(
    databases: Databases, library: dict[str, PassageMatch]
) -> None:
    (case,) = previous("blocked-case")
    models = local_models()
    vector = models.fixtures.lookup(EmbeddingInput.question(case.request.question))
    branches = await retrieve(databases.reader, case.persona, case.request, vector)
    record0 = record(case, branches, models.reranker, library)
    (entry,) = record0.editions
    alterations: list[tuple[dict[str, object], str]] = [
        ({"vectors": (*entry.vectors[:-1], "case-handling/1/1.1/0")}, "forbidden source"),
        ({"keywords": (entry.vectors[0], entry.vectors[0])}, "duplicate passage"),
        ({"hybrid_scores": {}}, "reranked candidate"),
        ({"version": 1}, "requested editions"),
        ({"vectors": ("unknown/1/1.1/0",)}, "fixed handbook"),
    ]
    for change, message in alterations:
        other = entry.model_copy(update=change)
        with pytest.raises(ValueError, match=message):
            replay(case, record0.model_copy(update={"editions": (other,)}), library)

    with pytest.raises(ValueError, match="parent section"):
        record(case, [replace(branches[0], parents={})], models.reranker, library)
    actual = branches[0].hits.dense[0]
    changed = {**library, key_for(actual): actual.model_copy(update={"content": "Other source"})}
    with pytest.raises(ValueError, match="original handbook"):
        record(case, branches, models.reranker, changed)
