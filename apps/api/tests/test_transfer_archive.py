from datetime import UTC, datetime
from pathlib import Path

import pytest

from citevault.adapters.llm.fixtures import FixtureProvider
from citevault.domain.embedding import DIMENSIONS, EmbeddingInput, normalize
from citevault.domain.search import Question
from citevault.evaluation.dataset import cases
from citevault.evaluation.transfer.archive import Archive, input_digest, queries, vectors
from citevault.evaluation.transfer.search import SearchRecord


def test_transfer_archive_rejects_mixed_inputs_stale_queries_and_reordered_cases(
    tmp_path: Path,
) -> None:
    known = cases("development")[0]
    target = EmbeddingInput.question(known.request.question)
    FixtureProvider({target.key: FixtureProvider.load().lookup(target)}).save(tmp_path)
    with pytest.raises(ValueError, match="default reader"):
        vectors([known], tmp_path)
    rows = [
        known.model_copy(
            update={"id": f"case-{index}", "request": Question(question=f"Trial {index}?")}
        )
        for index in (1, 2)
    ]
    first, second = queries(rows)
    with pytest.raises(ValueError, match="matrix"):
        vectors(rows, tmp_path)
    values = normalize([1.0] * DIMENSIONS)
    FixtureProvider({first.key: values, second.key: values}).save(tmp_path)
    baseline = Archive(
        started_utc=datetime.now(UTC),
        platform="test",
        inputs=input_digest(tmp_path),
        rows=tuple(SearchRecord(id=c.id, editions=()) for c in rows),
    )
    baseline.validate_bank(rows, tmp_path)
    with pytest.raises(ValueError, match="order"):
        baseline.validate_bank(rows[::-1], tmp_path)
    changed = normalize([1.0] * (DIMENSIONS - 1) + [2.0])
    FixtureProvider({first.key: values, second.key: changed}).save(tmp_path)
    with pytest.raises(ValueError, match="inputs changed"):
        baseline.validate_bank(rows, tmp_path)
