from pathlib import Path

import pytest
from conftest import Databases

from citevault.adapters.db.library import dense_search
from citevault.adapters.db.session import read_scope
from citevault.adapters.llm.fixtures import FixtureProvider, MissingVector
from citevault.domain.embedding import DIMENSIONS, EmbeddingInput, normalize
from citevault.domain.policy import Persona
from citevault.record_embeddings import inputs


def test_each_distinct_public_input_has_its_own_valid_vector() -> None:
    fixtures = FixtureProvider.load()
    needed = inputs()
    assert set(fixtures.vectors) == {i.key for i in needed}
    assert all(len(fixtures.lookup(i)) == DIMENSIONS for i in needed)
    with pytest.raises(MissingVector):
        fixtures.lookup(EmbeddingInput.question("A new question outside the test set."))
    assert (
        EmbeddingInput.document("Title", "One").key != EmbeddingInput.document("Title", "Two").key
    )


def test_reject_incomplete_or_corrupt_recordings(tmp_path: Path) -> None:
    item = EmbeddingInput.question("What changed?")
    row = normalize([1.0] * DIMENSIONS)
    FixtureProvider({item.key: row}).save(tmp_path)
    assert FixtureProvider.load(tmp_path).lookup(item) == pytest.approx(row)
    path = tmp_path / "embeddings.f32"
    path.write_bytes(path.read_bytes()[:-4])
    with pytest.raises(ValueError, match="Corrupt"):
        FixtureProvider.load(tmp_path)


@pytest.mark.parametrize(
    "bad", [[1.0], [0.0] * DIMENSIONS, [float("nan")] * DIMENSIONS, [float("inf")] * DIMENSIONS]
)
def test_bad_input_vectors_are_rejected(bad: list[float]) -> None:
    with pytest.raises(ValueError):
        normalize(bad)


@pytest.mark.integration
async def test_exact_cosine_respects_role_and_history(databases: Databases) -> None:
    fixtures = FixtureProvider.load()
    sealed = fixtures.lookup(
        EmbeddingInput.question("What is the escalation deadline for a sealed case?")
    )
    for role in Persona:
        async with read_scope(databases.reader, role) as conn:
            hits = await dense_search(conn, sealed, family=None, version=None, limit=200)
            assert all(
                hit.document.status == "active" and role.permits(hit.document.min_role)
                for hit in hits
            )
            assert any("Juniper" in hit.content for hit in hits) == (role == Persona.HR_SECURITY)
            if role == Persona.HR_SECURITY:
                assert "Juniper" in hits[0].content
            scores = [hit.dense_score for hit in hits if hit.dense_score is not None]
            assert scores == sorted(scores, reverse=True)
            assert not await dense_search(conn, sealed, family="remote-work", version=1)
    query = fixtures.lookup(EmbeddingInput.question("How did the remote work allowance change?"))
    async with read_scope(databases.reader, Persona.EMPLOYEE, history=True) as conn:
        for version in (1, 2):
            rows = await dense_search(conn, query, family="remote-work", version=version)
            assert {row.document.version for row in rows} == {version}
            assert any("Remote-work allowance" in row.content for row in rows[:5])
