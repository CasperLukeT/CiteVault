from collections.abc import AsyncIterator
from decimal import Decimal
from uuid import uuid4

import pytest
from conftest import Databases
from httpx import ASGITransport, AsyncClient

from citevault.domain.events import (
    DoneEvent,
    Event,
    SourcesEvent,
    StepEvent,
    StreamEvent,
    TokenEvent,
    TraceEvent,
    VerificationEvent,
)
from citevault.domain.search import Answer, Document, Question
from citevault.export import scenarios
from citevault.main import create_app
from citevault.rag.evidence import NO_EVIDENCE, answer_from, supports
from citevault.seed import editions

pytestmark = pytest.mark.integration
COMPARE = Question.model_validate(
    {
        "question": "How did the monthly remote-work allowance change from v1 to v2?",
        "scope": {"mode": "compare", "family": "remote-work", "earlier": 1, "later": 2},
    }
)


@pytest.fixture
async def api(databases: Databases) -> AsyncIterator[AsyncClient]:
    app = create_app()
    async with (
        app.router.lifespan_context(app),
        AsyncClient(
            transport=ASGITransport(app=app), base_url="https://testserver/api/v1/"
        ) as client,
    ):
        yield client


async def choose(api: AsyncClient, persona: str) -> None:
    result = await api.post("demo/session", json={"persona": persona})
    assert result.status_code == 200
    assert "HttpOnly" in result.headers["set-cookie"]
    assert "Secure" in result.headers["set-cookie"]
    assert (await api.get("demo/session")).json() == {"persona": persona, "allow_upload": False}


async def test_two_independent_citations_and_verified_delta(api: AsyncClient) -> None:
    await choose(api, "employee")
    response = await api.post("query", json=COMPARE.model_dump(mode="json"))
    result = Answer.model_validate(response.json())
    assert result.status == "verified"
    assert result.difference is not None
    assert result.difference.change == -200
    assert result.difference.percent == -40
    a, b = result.evidence
    assert (a.source.document.version, b.source.document.version) == (1, 2)
    assert a.source.page == b.source.page == 2
    assert b.source.bounds == (46, 368, 514, 400)
    assert b.amount is not None
    assert not supports(b, b.amount.model_copy(update={"value": Decimal(500)}))
    assert not supports(b, b.amount.model_copy(update={"period": "Per year"}))
    assert not supports(b, b.amount.model_copy(update={"currency": "EUR"}))
    for evidence in result.evidence:
        file = await api.get(f"documents/{evidence.source.document.id}/file")
        assert file.headers["content-type"] == "application/pdf"
        assert file.content.startswith(b"%PDF-")
        assert "no-store" in file.headers["cache-control"]
    # A perfect match for v2 cannot support a comparison without v1.
    for older in ([], [b.source]):
        partial = answer_from(COMPARE, [older, [b.source]])
        assert partial.status == "partial"
        assert len(partial.evidence) == 1
        assert partial.difference is None
        assert "500" not in partial.answer


async def test_hidden_file_history_and_query_indistinguishable_from_missing(
    api: AsyncClient,
) -> None:
    restricted = next(e for e in editions() if e.family == "case-handling")
    question = {"question": "What is the escalation deadline for a sealed case?"}
    await choose(api, "hr_security")
    assert "Juniper desk" in (await api.post("query", json=question)).text
    await choose(api, "employee")
    for route in ["file", "versions"]:
        hidden = await api.get(f"documents/{restricted.document_id}/{route}")
        absent = await api.get(f"documents/{uuid4()}/{route}")
        assert hidden.status_code == absent.status_code == 404
        assert hidden.content == absent.content
    assert restricted.title not in (await api.get("documents?include_superseded=true")).text
    result = await api.post("query", json=question, headers={"X-CiteVault-Role": "hr_security"})
    assert result.json() == {
        "answer": NO_EVIDENCE,
        "status": "abstained",
        "evidence": [],
        "difference": None,
    }


async def test_active_only_and_explicit_version(api: AsyncClient) -> None:
    await choose(api, "employee")
    docs = [Document.model_validate(item) for item in (await api.get("documents")).json()]
    assert all(d.status == "active" for d in docs)
    current = next(d for d in docs if d.family == "remote-work")
    versions = (await api.get(f"documents/{current.id}/versions")).json()
    assert [d["version"] for d in versions] == [2, 1]
    question = {"question": "What is the monthly remote-work allowance?"}
    response = await api.post("query", json=question)
    assert "USD 300" in response.text and "USD 500" not in response.text
    specific = await api.post(
        "query",
        json={**question, "scope": {"mode": "version", "family": "remote-work", "version": 1}},
    )
    assert "USD 500" in specific.text and "USD 300" not in specific.text


async def test_invalid_or_absent_session_and_forged_role(api: AsyncClient) -> None:
    assert (await api.get("health")).status_code == 200
    assert (await api.get("documents")).status_code == 401
    api.cookies.set("citevault_persona", "hr_security.invalid")
    assert (await api.get("documents")).status_code == 401
    assert (await api.post("demo/session", json={"persona": "admin"})).status_code == 422


async def test_another_tab_cannot_change_visible_persona_silently(api: AsyncClient) -> None:
    stale = {"X-CiteVault-Expected-Persona": "employee"}
    assert (await api.get("documents", headers=stale)).status_code == 401
    await choose(api, "employee")
    assert (await api.get("documents", headers=stale)).status_code == 200
    await choose(api, "hr_security")
    assert (await api.get("documents", headers=stale)).status_code == 409
    question = {"question": "What is the escalation deadline for a sealed case?"}
    response = await api.post("query", headers=stale, json=question)
    assert response.status_code == 409
    assert "Juniper" not in response.text


@pytest.mark.parametrize(
    "text",
    [
        "How many days of paid study leave can I take?",
        "the and for",
        "Price of lunch?",
        "What is my remote work lunch benefit?",
        "What is the remote work allowance under v1?",
        "How much was the remote work allowance in 2024?",
        "What is the annual remote work allowance?",
        "What is the deadline to claim my remote work allowance?",
    ],
)
async def test_no_claim_when_terms_are_weak(api: AsyncClient, text: str) -> None:
    await choose(api, "employee")
    response = await api.post("query", json={"question": text})
    assert response.json()["status"] == "abstained"
    assert response.json()["evidence"] == []


async def streamed(api: AsyncClient, request: Question) -> list[Event]:
    response = await api.post("query/stream", json=request.model_dump(mode="json"))
    assert response.status_code == 200
    assert response.headers["content-type"].startswith("text/event-stream")
    assert "no-store" in response.headers["cache-control"]
    assert response.headers["x-accel-buffering"] == "no"
    events = [
        StreamEvent.model_validate_json(line.removeprefix("data: ")).root
        for line in response.text.splitlines()
        if line.startswith("data: ")
    ]
    assert isinstance(events[-1], DoneEvent)
    assert isinstance(events[-2], VerificationEvent)
    nodes = [
        event.node
        for event in events
        if isinstance(event, StepEvent) and event.status == "completed"
    ]
    review = events[-2].review
    assert review
    if review.response:
        assert nodes == ["retrieve", "rerank", "generate", "verify"]
        [sent] = [e.passages for e in events if isinstance(e, SourcesEvent)]
        assert sent == review.submitted_sources
        assert all(1 <= e.source_slot <= len(sent) for e in events if isinstance(e, TokenEvent))
        assert review.response.mode == "recorded"
    else:
        assert nodes == ["retrieve", "rerank", "verify"]
        assert not any(isinstance(e, (SourcesEvent, TokenEvent)) for e in events)
    return events


async def test_stream_traces_scope_rank_and_selection(api: AsyncClient) -> None:
    await choose(api, "employee")
    example = next(e for e in scenarios() if e.slug == "compare")
    for omit in [True, False]:
        request = example.request.model_copy(update={"omit_earlier_evidence": omit})
        events = await streamed(api, request)
        [trace] = [e.trace for e in events if isinstance(e, TraceEvent)]
        [answer] = [e.result for e in events if isinstance(e, VerificationEvent)]
        assert trace.embedding == "recorded"
        assert isinstance(events[-2], VerificationEvent)
        assert events[-2].review and events[-2].review.response
        if not omit:
            assert events[-2].review.answer_origin == "calculation"
            assert len([e for e in events if isinstance(e, TokenEvent)]) == 2
        assert [branch.version for branch in trace.ranking] == [1, 2]
        assert trace.ranking[0].omitted == omit
        assert bool(trace.ranking[0].passages) != omit
        assert len(answer.evidence) == 2 - int(omit)
        selected = set()
        for branch in trace.ranking:
            for hit in branch.passages:
                assert hit.source.document.version == branch.version
                assert hit.source.document.family == "remote-work"
                if hit.selected:
                    selected.add(hit.source.passage_id)
                if hit.rrf_rank:
                    assert hit.rrf_score == pytest.approx(
                        sum(1 / (60 + rank) for rank in [hit.fts_rank, hit.dense_rank] if rank)
                    )
                if hit.rerank_rank is not None:
                    assert hit.rerank_score is not None
        assert all(e.source.passage_id in selected for e in answer.evidence)


async def test_employee_trace_excludes_sensitive_metadata_and_all_siblings(
    api: AsyncClient,
) -> None:
    example = next(e for e in scenarios() if e.slug == "access")
    await choose(api, "hr_security")
    hr = await streamed(api, example.request)
    assert any("Juniper" in e.model_dump_json() for e in hr if isinstance(e, TraceEvent))
    await choose(api, "employee")
    hidden = next(e for e in editions() if e.family == "case-handling")
    employee = await streamed(api, example.request)
    for event in employee:
        for secret in [
            "Juniper",
            hidden.family,
            hidden.title,
            str(hidden.document_id),
            hidden.sha256,
        ]:
            assert secret not in event.model_dump_json()
    custom = await streamed(
        api, Question(question="Does the laptop reimbursement apply to contractors?")
    )
    [trace] = [e.trace for e in custom if isinstance(e, TraceEvent)]
    assert trace.embedding == "unavailable"
    assert all(p.dense_rank is None for branch in trace.ranking for p in branch.passages)
