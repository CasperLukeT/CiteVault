"""Look up a day, then search only the immutable edition selected for that day."""

from datetime import date, timedelta

import pytest
from conftest import Databases
from fake_model import FakeModel
from isolated import ImportDatabase
from pydantic import ValidationError

from citevault.adapters.db.publication import publish, save_draft
from citevault.adapters.parsing import parse_public_source
from citevault.application.edition_check import NO_EDITION, catalog_conflict
from citevault.application.query import events, inspect_query
from citevault.domain.assistance import Gate
from citevault.domain.events import DoneEvent, StepEvent, TraceEvent, VerificationEvent
from citevault.domain.policy import DocumentStatus, Persona
from citevault.domain.search import Question, Specific
from citevault.export import scenarios
from citevault.rag.edition_scope import scope_conflict
from citevault.seed import editions, seed, source

QUESTION = "What was my monthly remote-work allowance?"


def dated(version: int, day: str, family: str = "remote-work") -> Question:
    return Question(
        question=QUESTION,
        scope=Specific(family=family, version=version, effective_on=date.fromisoformat(day)),
    )


@pytest.mark.parametrize(
    "value", [20251231, True, 0, "20251231", "2025-02-29", "2025-12-31T00:00:00Z"]
)
def test_only_calendar_dates_can_select_a_policy(value: object) -> None:
    with pytest.raises(ValidationError):
        Specific.model_validate({"family": "remote-work", "version": 1, "effective_on": value})
    assert Specific(version=1, family="remote-work").model_dump(mode="json") == {
        "mode": "version",
        "family": "remote-work",
        "version": 1,
    }


@pytest.mark.parametrize(
    "phrase",
    [
        "on 2025-12-31",
        "as of Dec. 31, 2025",
        "on 31 December 2025",
        "on 03/04/2025",
        "in 2025",
        "since April 2025",
        "on January 1st, 2026",
    ],
)
def test_a_calendar_reference_in_prose_requires_an_explicit_scope(phrase: str) -> None:
    for body in (Question(question=QUESTION), dated(1, "2025-12-31")):
        conflict = scope_conflict(
            body.model_copy(update={"question": f"What was the limit {phrase}?"})
        )
        assert conflict and "Search by date" in conflict
    for text in ("Who approves USD 2025?", "May I file a claim?", "How long is the 30-day window?"):
        assert scope_conflict(Question(question=text)) is None


@pytest.mark.integration
@pytest.mark.parametrize(
    ("day", "version", "amount"),
    [
        ("2024-01-01", 1, "500"),
        ("2024-02-29", 1, "500"),
        ("2025-12-31", 1, "500"),
        ("2026-01-01", 2, "300"),
    ],
)
async def test_calendar_boundaries_verify_only_one_row(
    databases: Databases,
    day: str,
    version: int,
    amount: str,
) -> None:
    reply = await inspect_query(databases.reader, Persona.EMPLOYEE, dated(version, day))
    assert reply.result.status == "verified"
    [item] = reply.result.evidence
    assert item.amount and str(item.amount.value) == amount and item.amount.period == "Per month"
    assert item.source.page == 2 and item.source.bounds
    [ranking] = reply.trace.ranking
    assert {h.source.document.version for h in ranking.passages} == {version}
    assert {h.source.document.family for h in ranking.passages} == {"remote-work"}


@pytest.mark.integration
async def test_bad_pins_and_hidden_or_unknown_families_never_return_passages(
    databases: Databases,
) -> None:
    for request in (
        dated(1, "2023-12-31"),
        dated(2, "2025-12-31"),
        dated(1, "2026-01-01"),
        dated(3, "2026-01-01"),
        dated(1, "2026-01-01", "case-handling"),
        dated(1, "2026-01-01", "unknown-family"),
        dated(1, "2026-01-01", "review-playbook"),
    ):
        result = await inspect_query(databases.reader, Persona.EMPLOYEE, request)
        assert result.result.status == "abstained" and result.result.answer == NO_EDITION
        assert not result.result.evidence and not result.trace.ranking[0].passages
        assert result.review and result.review.gate == Gate.CONFLICT and not result.review.response
    future = await inspect_query(databases.reader, Persona.EMPLOYEE, dated(2, "9999-12-31"))
    assert future.result.status == "abstained" and "Future rules" in future.result.answer


@pytest.mark.integration
@pytest.mark.parametrize("role", list(Persona))
async def test_every_seed_transition_uses_the_same_access_rules_as_the_file(
    databases: Databases, role: Persona
) -> None:
    # Build expected intervals from the manifest, independently of SQL visibility.
    handbook = editions()
    for doc in handbook:
        day_before = doc.effective_from - timedelta(days=1)
        prior = next(
            (e for e in handbook if e.family == doc.family and e.version == doc.version - 1),
            None,
        )
        for day in (day_before, doc.effective_from):
            expected = prior if day == day_before else doc
            for candidate in (doc, prior):
                if candidate is None:
                    continue
                pin = Specific(family=candidate.family, version=candidate.version, effective_on=day)
                request = Question(question="Which edition applies?", scope=pin)
                reason = await catalog_conflict(databases.reader, role, request)
                allowed = candidate == expected and role.permits(candidate.min_role)
                assert reason == (None if allowed else NO_EDITION), (role, pin)


@pytest.mark.integration
@pytest.mark.parametrize("during", ["retrieve", "rerank", "rewrite"])
async def test_same_day_correction_published_during_search_invalidates_the_pin(
    imports: ImportDatabase,
    during: str,
) -> None:
    await seed(imports.worker)
    employee = Persona.EMPLOYEE
    request = dated(2, "2026-01-01")
    template = next(e for e in editions() if e.family == "remote-work" and e.version == 2)
    content = source(template)
    parsed = parse_public_source(template.source_type, content)
    third = template.model_copy(update={"version": 3})
    model = None
    if during == "rewrite":
        # A weak match allows one rewrite. This call carries only the question.
        access = next(s.request for s in scenarios() if s.slug == "access")
        request = Question(question=access.question, scope=request.scope)
        model = FakeModel()
    stream = events(imports.reader, employee, request, live=model)
    async for step in stream:
        assert isinstance(step, StepEvent)
        if step.node == during and step.status == "started":
            break
    else:
        pytest.fail(f"Search did not reach {during}")
    async with imports.worker.begin() as conn:
        assert await save_draft(conn, third, parsed.pages, content)
        assert await publish(conn, third.document_id, parsed) == DocumentStatus.ACTIVE
    tail = [event async for event in stream if not isinstance(event, StepEvent)]
    trace, check, done = tail
    assert isinstance(trace, TraceEvent) and not trace.trace.ranking[0].passages
    if model is not None:
        assert len(model.inputs) == len(model.prompts) == 1
        assert "sources" not in model.prompts[0].payload
        assert trace.trace.rewrite and not trace.trace.rewrite.used
        assert trace.trace.rewrite.search_text is None
    assert isinstance(check, VerificationEvent) and check.result.answer == NO_EDITION
    assert check.review and check.review.gate == Gate.CONFLICT and not check.result.evidence
    assert isinstance(done, DoneEvent)
    for pin in (dated(3, "2026-01-01"), dated(1, "2025-12-31")):
        valid = await inspect_query(imports.reader, employee, pin)
        assert valid.result.status == "verified"
        assert valid.result.evidence[0].source.document.version == pin.versions[0]
    # The superseded file remains accessible by number for audit purposes.
    earlier = Question(question=QUESTION, scope=Specific(family="remote-work", version=2))
    archived = await inspect_query(imports.reader, employee, earlier)
    assert archived.result.evidence[0].source.document.version == 2
