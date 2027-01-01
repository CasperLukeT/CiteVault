"""Exercise ordinary keyword-only questions against the seeded database and real ranker."""

import pytest
from conftest import Databases

from citevault.application.query import inspect_query
from citevault.domain.assistance import EvidenceRule
from citevault.domain.policy import Persona
from citevault.domain.search import Compare, Current, Question

pytestmark = pytest.mark.integration


@pytest.mark.parametrize(
    ("wording", "rule", "facts"),
    [
        (
            "What is the nightly cap for a domestic hotel?",
            EvidenceRule.LODGING,
            ("Domestic lodging", "USD 220"),
        ),
        (
            "How much per night for hotels overseas?",
            EvidenceRule.LODGING,
            ("International lodging", "USD 280"),
        ),
        (
            "Moving home allowance per event?",
            EvidenceRule.ALLOWANCE_PERIOD,
            ("1 working day", "Manager", "per event"),
        ),
        (
            "How many days for emergency care for a dependent per event?",
            EvidenceRule.ALLOWANCE_PERIOD,
            ("2 working days", "Manager", "per event"),
        ),
        (
            "Compare filing deadlines for a claim.",
            EvidenceRule.MATCHED_DEADLINES,
            ("30 calendar days", "45 calendar days"),
        ),
        ("Domestic hotel tax limit per night?", None, ()),
        ("Domestic hotel limit per month?", None, ()),
        ("Can I claim a domestic hotel for my family?", None, ()),
        ("How many hours for jury duty per event?", None, ()),
        ("Paid leave for moving home per month?", EvidenceRule.UNSUPPORTED_PERIOD, ()),
        ("Compare the deadlines for my dental insurance claim.", None, ()),
        (
            "After how many minutes of inactivity does a company laptop lock?",
            None,
            ("5 minutes",),
        ),
        (
            "After how many minutes of inactivity does a company phone lock?",
            EvidenceRule.UNMATCHED_DETAILS,
            (),
        ),
        (
            "What is the paid allowance for renovating my home and where do I send the request?",
            EvidenceRule.UNMATCHED_DETAILS,
            (),
        ),
        (
            "I'm moving to a new address. How long does People Operations have to approve my address change?",
            EvidenceRule.UNMATCHED_DETAILS,
            (),
        ),
        (
            "How many calendar days does Finance have to approve a claim?",
            EvidenceRule.UNMATCHED_DETAILS,
            (),
        ),
        (
            "How many business days for approval of the home address change?",
            EvidenceRule.UNMATCHED_DETAILS,
            (),
        ),
        ("When does the manager submit a claim to Finance?", EvidenceRule.UNMATCHED_DETAILS, ()),
        ("When does IT return devices to remote staff?", EvidenceRule.UNMATCHED_DETAILS, ()),
        (
            "How many business days before departure do I return a travel loan laptop?",
            EvidenceRule.UNMATCHED_DETAILS,
            (),
        ),
        (
            "How many business days before departure do I request a travel loan laptop?",
            None,
            ("7 business days before departure",),
        ),
        (
            "How many business days after the trip to return a travel loan laptop?",
            None,
            ("2 business days after the trip",),
        ),
    ],
)
async def test_local_queries_without_any_recorded_vector_or_answer(
    databases: Databases,
    wording: str,
    rule: EvidenceRule | None,
    facts: tuple[str, ...],
) -> None:
    query = Question(
        question=wording,
        scope=Compare(family="remote-work", earlier=1, later=2)
        if wording.startswith("Compare")
        else Current(),
    )
    response = await inspect_query(databases.reader, Persona.EMPLOYEE, query)
    assert response.trace.embedding == "unavailable"
    assert (
        response.review and not response.review.response and not response.review.submitted_sources
    )
    assert response.review.evidence_rule == rule
    answer = response.result
    gap = response.review.extract_gap
    if rule == EvidenceRule.UNMATCHED_DETAILS:
        assert gap and all(term in wording for term in gap.terms)
        assert response.review.answer_origin == "refusal"
        assert any(
            hit.selected and hit.source.passage_id == gap.passage_id
            for branch in response.trace.ranking
            for hit in branch.passages
        )
    else:
        assert gap is None
    if not facts:
        assert answer.status == "abstained" and not answer.evidence
        return
    assert all(fact in answer.answer for fact in facts)
    selected = {
        c.source.passage_id for b in response.trace.ranking for c in b.passages if c.selected
    }
    assert answer.status == ("verified" if rule == EvidenceRule.LODGING else "linked")
    assert len(answer.evidence) == (1 if rule in {None, EvidenceRule.LODGING} else 2)
    for citation in answer.evidence:
        assert citation.source.passage_id in selected and f"[{citation.index}]" in answer.answer
        assert citation.source.bounds and citation.source.page >= 1
        if rule is not None:
            assert citation.source.page == 2
