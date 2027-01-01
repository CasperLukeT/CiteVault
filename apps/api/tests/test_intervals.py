"""Check both sides of a cutoff, the contextual evidence and the two release paths."""

from uuid import uuid4

import pytest
from conftest import Databases

from citevault.application.query import inspect_query
from citevault.domain.assistance import EvidenceRule
from citevault.domain.policy import Persona
from citevault.domain.search import PassageMatch, Question, Specific
from citevault.evaluation.corpus import sources
from citevault.evaluation.intervals import check_claims, probes
from citevault.rag.interval_evidence import select_interval, supports_row
from citevault.rag.intervals import lookup


def matrix(family: str = "purchase-approvals") -> list[PassageMatch]:
    return [
        row
        for key, row in sources().items()
        if key.startswith(family + "/1/1.") and row.section_path in ("1.0", "1.1")
    ]


def test_challenge_every_row_including_real_but_inapplicable_citations() -> None:
    library = sources()
    bank = probes(library)
    assert len(bank) == 84 and sum(item.restricted for item in bank) == 5
    assert check_claims(bank, library) == {"matching": 43, "wrong": 113, "control": 129}


@pytest.mark.parametrize(
    ("literal", "ordinal"),
    [
        ("0.01", 1),
        ("1000.00", 1),
        ("1000.01", 2),
        ("5,000", 2),
        ("5000.10", 3),
        ("25,000.00", 3),
        ("25,000.01", 4),
        ("999,999,999,999.99", 4),
    ],
)
def test_inclusive_usd_cutoffs_and_unordered_results(literal: str, ordinal: int) -> None:
    rows = matrix()
    question = f"Who approves a USD {literal} order?"
    point = lookup(question)
    assert point and point.kind == "purchase"
    for context in (rows, rows[::-1], rows[2:] + rows[:2]):
        match = select_interval(point, context)
        assert match and match.row.ordinal == ordinal


def test_move_a_cutoff_in_both_rows_without_changing_the_reader() -> None:
    # A different threshold and different approval text make a lookup by edition or
    # a hard-coded answer keyed to the example amount visibly wrong.
    rows = [
        p.model_copy(
            update={
                "content": p.content.replace("1,000", "812.37").replace(
                    "Team lead", "Project owner"
                )
            }
        )
        for p in matrix()
    ]
    for amount, who in (("812.37", "Project owner"), ("812.38", "Department head")):
        point = lookup(f"Who approves a ${amount} purchase?")
        assert point
        match = select_interval(point, rows)
        assert match and who in match.row.content


def test_each_row_and_both_conditions_are_necessary() -> None:
    rows = matrix()
    point = lookup("Who approves a USD 901 order?")
    assert point and select_interval(point, rows)
    for i, row in enumerate(rows):
        assert select_interval(point, rows[:i] + rows[i + 1 :]) is None
        assert select_interval(point, [*rows, row]) is None
        for changes in (
            {"bounds": None},
            {"page": 2},
            {"content": row.content + " except on Tuesdays."},
            {"content": row.content + " if urgent"},
        ):
            broken = rows.copy()
            broken[i] = row.model_copy(update=changes)
            assert select_interval(point, broken) is None


def test_reject_gaps_overlaps_mixed_currencies_and_competing_editions() -> None:
    rows = matrix()
    point = lookup("Who approves a USD 1,000 order?")
    assert point
    middle = next(row for row in rows if row.ordinal == 2)
    for changes in (
        {"content": middle.content.replace("1,000", "999")},
        {"content": middle.content.replace("1,000", "1,001")},
        {"content": middle.content.replace("1,000", "5,000")},
        {"content": middle.content.replace("USD", "EUR")},
        {"ordinal": 4},
        {"section_id": uuid4()},
        {"document": middle.document.model_copy(update={"version": 2, "id": uuid4()})},
    ):
        changed = [p if p != middle else p.model_copy(update=changes) for p in rows]
        assert select_interval(point, changed) is None
    other = [p.model_copy(update={"section_id": uuid4()}) for p in rows if p.kind == "table_row"]
    assert select_interval(point, [*rows, *other]) is None


def test_years_are_inclusive_at_the_bottom_and_exclusive_at_the_top() -> None:
    rows = matrix("paid-absence")
    for value, ordinal in (
        ("zero", 1),
        ("one", 1),
        ("two", 2),
        ("four", 2),
        ("five", 3),
        ("12", 3),
    ):
        point = lookup(
            f"I have {value} years of service. What annual leave allowance and notice period apply?"
        )
        assert point
        match = select_interval(point, rows)
        assert match and match.row.ordinal == ordinal
    changed = [
        p.model_copy(update={"content": p.content.replace("5 years", "7 years")}) for p in rows
    ]
    point = lookup("I have 6 years of service. How much annual leave do I get?")
    assert point
    match = select_interval(point, changed)
    assert match and match.row.ordinal == 2


def test_decline_an_unrelated_verbatim_row_and_a_future_horizon() -> None:
    rows = matrix("paid-absence")
    other = next(
        p
        for p in sources().values()
        if p.document.family == "paid-absence"
        and "Moving home" in p.content
        and p.kind == "table_row"
    )
    question = "I have 5 years of service. How much annual leave do I get?"
    assert not supports_row(question, other, [*rows, other])
    assert not supports_row(question, other, [other])
    assert not lookup("What leave do I get for service in 5 years?")
    assert not lookup("Do I get 5 years of leave for my service?")
    assert lookup("My continuous service is 5 years. How much annual leave do I get?")


def test_a_named_band_is_not_a_point_or_a_partial_label() -> None:
    rows = matrix()
    target = next(row for row in rows if row.ordinal == 3)
    question = "FIN-302 lists a band over USD 5,000 to USD 25,000. Who is the approver?"
    assert lookup(question) is None
    assert supports_row(question, target, rows)
    for other in (
        question.replace("302", "888"),
        question.replace("25,000", "25,000.01"),
        question.replace("5,000 to", "5,001 to"),
        question.replace("the approver", "on leave"),
        question.replace("the approver", "the approver for a renewal"),
    ):
        assert not supports_row(other, target, rows)


@pytest.mark.integration
async def test_same_lookup_respects_the_role_and_pin(databases: Databases) -> None:
    request = Question(
        question="Who approves a USD 1,000.01 order?",
        scope=Specific.model_validate(
            {"family": "purchase-approvals", "version": 1, "effective_on": "2025-07-01"}
        ),
    )
    for person in Persona:
        answer = await inspect_query(databases.reader, person, request)
        if person == Persona.EMPLOYEE:
            assert answer.result.status == "abstained" and not answer.trace.ranking[0].passages
            assert answer.review and answer.review.table_lookup is None
            continue
        assert answer.review and answer.review.evidence_rule == EvidenceRule.TABLE_INTERVAL
        assert answer.review.table_lookup and answer.review.table_lookup.units == 100001
        row, instruction, scope = answer.result.evidence
        assert row.source.ordinal == 2 and "Department head" in row.source.content
        assert instruction.source.section_id == row.source.section_id
        assert "tax and delivery" in scope.source.content
        assert not answer.review.response
