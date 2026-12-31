from collections import Counter

import pytest
from conftest import Databases

from citevault.adapters.llm.fixtures import FixtureProvider
from citevault.application.retrieval import retrieve
from citevault.domain.embedding import EmbeddingInput
from citevault.evaluation.dataset import cases, checked_cases, key_for, verify_case_labels
from citevault.evaluation.metrics import measure, paired_interval
from citevault.rag.ranking import context_for


def test_regression_cases_have_inspectable_evidence_and_disjoint_fact_groups() -> None:
    assert len(checked_cases()) == 54
    records = cases("golden_dataset")
    assert len(records) == 40
    assert Counter(row.expected for row in records) == {"answer": 30, "abstain": 10}
    assert len({c.category for c in records}) == 6
    row = records[0]
    false = row.requires[0].model_copy(update={"facts": ("900 percent",)})
    with pytest.raises(ValueError, match="expected fact"):
        verify_case_labels([row.model_copy(update={"requires": (false,)})])


def test_bootstrap_is_paired_by_fact_group() -> None:
    pairs = [("outage", 0.0, 1.0), ("outage", 0.0, 1.0), ("leave", 1.0, 0.0), ("holiday", 0.0, 0.0)]
    result = paired_interval(pairs)
    assert (result.wins, result.losses, result.ties, result.groups) == (2, 1, 1, 3)
    assert result.difference == 0.25
    assert result.low < 0 < result.high
    assert result == paired_interval(pairs)


@pytest.mark.integration
async def test_section_recall_does_not_imply_complete_table_evidence(databases: Databases) -> None:
    case = next(c for c in cases("golden_dataset") if c.id == "jury-duty")
    vector = FixtureProvider.load().lookup(EmbeddingInput.question(case.request.question))
    [branch] = await retrieve(databases.reader, case.persona, case.request, vector)
    matches = [
        p
        for group in branch.parents.values()
        for p in group
        if key_for(p).startswith("paid-absence/1/2.1/")
    ]
    wrong = next(p for p in matches if p.ordinal == 4)
    ranking = [wrong]
    single = measure(case, ranking, context_for(branch, ranking, expand=False, limit=4))
    parent = measure(case, ranking, context_for(branch, ranking, expand=True, limit=4))
    assert single.recall_at_5 == parent.recall_at_5 == 1
    assert single.complete is False
    assert parent.complete is True
    assert single.context_chars < parent.context_chars
    no_source = next(c for c in cases("golden_dataset") if c.id == "dental")
    observation = measure(no_source, ranking, [wrong])
    assert observation.complete is observation.recall_at_5 is observation.reciprocal_rank is None
