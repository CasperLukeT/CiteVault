"""Evidence for the natural-plan pgvector experiment, independent of policy answer scores."""

import json
import re
from pathlib import Path

import numpy as np
import pytest

from citevault.adapters.db.disposable import disposable_schema
from citevault.adapters.db.session import read_scope
from citevault.adapters.db.vector_lab import (
    K,
    Probe,
    Search,
    check_visible,
    index,
    populate,
    prepare,
    search,
)
from citevault.core.config import ReaderSettings, WorkerSettings
from citevault.domain.policy import Persona
from citevault.evaluation.scale.archive import DIRECTORY, load, reader, save
from citevault.evaluation.scale.score import neighbors, score
from citevault.evaluation.scale.workload import (
    BUILD_COUNT,
    DOCUMENTS,
    QUERIES,
    VISIBLE,
    insertion_order,
    workload,
)


def test_archive_matches_every_query_and_the_public_numbers(tmp_path: Path) -> None:
    data = workload()
    observed = load()
    scores = score(observed, data)
    published = json.loads((DIRECTORY / "reader.json").read_bytes())
    assert reader(observed, scores) == published
    guide = (DIRECTORY / "README.md").read_text(encoding="utf-8")
    assert len(scores) == len(Search) * len(Persona)
    for row in scores:
        assert row.queries == BUILD_COUNT * QUERIES
        assert row.indexed == (0 if row.method is Search.EXACT else row.queries)
        assert 0 <= row.matched <= row.returned <= row.queries * K
        assert row.matched == sum(row.matched_by_build)
        assert 0 <= row.median_ms <= row.p95_ms
        assert (
            f"| {row.eligible:,} | `{row.method}` | {row.matched:,} | {row.recall:.1%} | "
            f"{row.perfect} | {row.short} | {row.median_ms:.2f} | {row.p95_ms:.2f} |"
        ) in guide
    copy = tmp_path / "archive"
    save(copy, observed, scores)
    assert load(copy) == observed
    raw = (copy / "trials.jsonl").read_text(encoding="utf-8")
    assert not re.search(r"Order By|Filter|embedding|lab_[0-9a-f]{32}", raw)
    first, *other = observed.rounds
    repeated = first.model_copy(update={"trials": (*first.trials, first.trials[0])})
    with pytest.raises(ValueError, match="repeated"):
        score(observed.model_copy(update={"rounds": (repeated, *other)}), data)
    altered = observed.model_copy(update={"seed": 0})
    with pytest.raises(ValueError, match="workload"):
        score(altered, data)


def test_replay_rejects_leaks_false_reference_and_missing_trials() -> None:
    scores = np.arange(100, 0, -1, dtype=np.float64) / 100
    truth = tuple(range(1, K + 1))
    base = Probe(ids=truth, execution_us=1, hits=1, reads=0, graph=False)
    assert neighbors(base, scores, exact=True, example=False) == set(truth)
    for ids in ((1, 1), (3, 2), (0,), (-1,), (8, 101), (*truth, 26)):
        with pytest.raises(ValueError):
            neighbors(base.model_copy(update={"ids": ids}), scores, exact=False, example=False)
    partial = base.model_copy(update={"ids": (*truth[:-1], 26)})
    with pytest.raises(ValueError, match="independent"):
        neighbors(partial, scores, exact=True, example=False)
    with pytest.raises(ValueError, match="plan sample"):
        neighbors(base, scores, exact=True, example=True)
    scores[K] = scores[K - 1]
    with pytest.raises(ValueError, match="Ambiguous"):
        neighbors(base, scores, exact=True, example=False)


async def test_never_run_scale_ddl_on_the_application_database(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("CITEVAULT_DB_NAME", "citevault")
    monkeypatch.setenv("CITEVAULT_OWNER_PASSWORD", "x" * 32)
    with pytest.raises(RuntimeError, match="citevault_test"):
        async with disposable_schema():
            pytest.fail("A disposable schema was opened outside the test database")


@pytest.mark.integration
async def test_every_query_path_inherits_rls_with_a_small_library() -> None:
    # Let the planner choose. A tiny corpus may legitimately use a sequential scan.
    per_document = 4
    rng = np.random.default_rng(42)
    rows = rng.standard_normal((DOCUMENTS * per_document, 768)).astype(np.float32)
    rows /= np.linalg.norm(rows, axis=1, keepdims=True)
    query = rows[-1].tolist()
    async with disposable_schema() as schema:
        worker = schema.engine(WorkerSettings())
        owner = schema.engine(schema.settings)
        client = schema.engine(ReaderSettings())
        order = insertion_order(len(rows))
        async with worker.begin() as conn:
            await populate(schema, conn, per_document=per_document, order=order, vectors=rows)
            with pytest.raises(RuntimeError, match="empty schema"):
                await populate(schema, conn, per_document=per_document, order=order, vectors=rows)
        async with owner.begin() as conn:
            await prepare(schema, conn)
            await index(schema, conn)
        for role, n in VISIBLE.items():
            limit = n * per_document
            async with read_scope(client, role) as conn:
                await check_visible(schema, conn, limit)
                with pytest.raises(RuntimeError, match="visible population"):
                    await check_visible(schema, conn, limit + 1)
                for method in Search:
                    result = await search(conn, method, query, save_plan=True)
                    assert result.plan and result.plan.graph == result.graph
                    assert len(result.ids) <= min(limit, K)
                    assert all(1 <= i <= limit for i in result.ids)
                    if method is Search.EXACT:
                        assert len(result.ids) == min(limit, K)
                        assert not result.graph
                        assert (result.ids[0] == len(rows)) == (role is Persona.HR_SECURITY)
