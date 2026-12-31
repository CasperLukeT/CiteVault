"""A real row for the wrong time period must not become a verified answer."""

import pytest
from conftest import Databases
from isolated import ImportDatabase

from citevault.adapters.db.publication import publish, save_draft
from citevault.adapters.parsing import parse_public_source
from citevault.application.query import inspect_query
from citevault.domain.assistance import Gate
from citevault.domain.policy import DocumentStatus, Persona
from citevault.domain.search import Compare, Current, Question, Specific
from citevault.rag.edition_scope import scope_conflict
from citevault.rag.prompts import prepare
from citevault.seed import editions, seed, source

FIRST = Specific(family="remote-work", version=1)
SECOND = Specific(family="remote-work", version=2)
PAIR = Compare(family="remote-work", earlier=1, later=2)
PAST = "What was the previous monthly remote-work allowance?"
NOW = "What is the current monthly remote-work allowance?"
CHANGED = "How did the remote work allowance change?"


@pytest.mark.parametrize(
    "text",
    [
        PAST,
        "What was the remote-work allowance under the previous policy?",
        "What was the remote-work allowance before the change?",
        "How much was the old lodging cap?",
        "What did the monthly remote-work allowance change from?",
        "How has the monthly remote-work allowance changed?",
        "How much did the remote work allowance change?",
        "What was the remote-work allowance before?",
        "What changed between the two editions?",
        "What was the monthly allowance under edition 1?",
        CHANGED,
    ],
)
def test_relative_or_explicit_history_requires_an_edition_choice(text: str) -> None:
    assert scope_conflict(Question(question=text))


@pytest.mark.parametrize(
    "text",
    [
        NOW,
        "When is the production change window?",
        "How do I change my manager?",
        "How soon should someone respond to my planned access change ticket?",
        "What should I do before the flight?",
        "Can I submit the receipt from my previous trip?",
        "Can I submit the receipt earlier?",
        "Does a previous receipt affect my allowance?",
        "What checks must run before the change window?",
    ],
)
def test_historical_and_comparative_words_do_not_block_unrelated_topics(text: str) -> None:
    assert scope_conflict(Question(question=text)) is None


@pytest.mark.integration
@pytest.mark.parametrize(
    "scope, text",
    [
        (Current(), PAST),
        (Current(), CHANGED),
        (FIRST, NOW),
        (SECOND, PAST),
        (SECOND, CHANGED),
    ],
)
async def test_conflict_blocks_extraction_and_the_generation_prompt(
    databases: Databases, scope: Current | Specific, text: str
) -> None:
    question = Question(question=text, scope=scope)
    reply = await inspect_query(databases.reader, Persona.EMPLOYEE, question)
    assert reply.result.status == "abstained" and "Search scope" in reply.result.answer
    assert reply.result.evidence == () and reply.result.difference is None
    assert reply.review and reply.review.gate == Gate.CONFLICT
    assert reply.review.submitted_sources == ()
    assert prepare(question, reply.trace).prompt is None
    if isinstance(scope, Current):
        assert not reply.trace.ranking[0].passages
    elif text in {NOW, PAST}:
        # Positive control. A matching row was available but its status contradicted the question.
        assert any(
            "Remote-work allowance" in hit.source.content for hit in reply.trace.ranking[0].passages
        )


@pytest.mark.integration
@pytest.mark.parametrize(
    "scope, text, versions",
    [
        (FIRST, PAST, [1]),
        (SECOND, NOW, [2]),
        (PAIR, CHANGED, [1, 2]),
    ],
)
async def test_same_question_succeeds_after_selecting_the_matching_edition(
    databases: Databases, scope: Specific | Compare, text: str, versions: list[int]
) -> None:
    reply = await inspect_query(
        databases.reader, Persona.EMPLOYEE, Question(question=text, scope=scope)
    )
    assert reply.result.status == "verified"
    assert [row.source.document.version for row in reply.result.evidence] == versions
    assert reply.review and reply.review.gate == Gate.READY


@pytest.mark.integration
async def test_current_in_a_comparison_is_checked_again_after_publication(
    imports: ImportDatabase,
) -> None:
    await seed(imports.worker)
    question = Question(
        question="How did the current monthly remote-work allowance change?", scope=PAIR
    )
    before = await inspect_query(imports.reader, Persona.EMPLOYEE, question)
    assert before.result.status == "verified"

    # Keep the text identical. Only the edition status changes for the original pair.
    template = next(e for e in editions() if e.family == PAIR.family and e.version == 2)
    content = source(template)
    parsed = parse_public_source(template.source_type, content)
    third = template.model_copy(update={"version": 3})
    async with imports.worker.begin() as conn:
        assert await save_draft(conn, third, parsed.pages, content)
        assert await publish(conn, third.document_id, parsed) == DocumentStatus.ACTIVE

    after = await inspect_query(imports.reader, Persona.EMPLOYEE, question)
    assert after.result.status == "abstained" and after.result.evidence == ()
    assert after.review and after.review.gate == Gate.CONFLICT
    assert prepare(question, after.trace).prompt is None

    historical = await inspect_query(
        imports.reader, Persona.EMPLOYEE, Question(question=CHANGED, scope=PAIR)
    )
    assert historical.result.status == "verified"
    assert [row.source.document.version for row in historical.result.evidence] == [1, 2]
