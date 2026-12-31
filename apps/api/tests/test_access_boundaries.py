"""Look for the same restricted fact, file digest and row IDs at every outward boundary."""

from dataclasses import dataclass
from uuid import uuid5

import pytest
from conftest import Databases
from httpx import ASGITransport, AsyncClient
from mcp import Client

from citevault.adapters.parsing import parse_public_source
from citevault.application.query import local_models
from citevault.application.retrieval import retrieve
from citevault.core.config import AppSettings
from citevault.domain.embedding import EmbeddingInput
from citevault.domain.events import (
    DoneEvent,
    SourcesEvent,
    StreamEvent,
    TokenEvent,
    TraceEvent,
    VerificationEvent,
)
from citevault.domain.policy import Persona
from citevault.domain.search import Question
from citevault.evaluation.dataset import cases
from citevault.export import scenarios
from citevault.main import create_app
from citevault.mcp.server import create_server
from citevault.rag.prompts import prepare
from citevault.seed import editions, source


@dataclass(frozen=True)
class Probe:
    family: str
    phrase: str
    request: Question


SEALED = Probe(
    "case-handling", "Juniper", next(s.request for s in scenarios() if s.slug == "access")
)
PACKET = Probe(
    "review-playbook",
    "April 8",
    next(c.request for c in cases("golden_dataset") if c.id == "rating-packet"),
)


@pytest.mark.integration
@pytest.mark.parametrize(
    ("probe", "persona", "allowed"),
    [
        pytest.param(SEALED, Persona.EMPLOYEE, False, id="employee-sealed"),
        pytest.param(SEALED, Persona.MANAGER, False, id="manager-sealed"),
        pytest.param(SEALED, Persona.HR_SECURITY, True, id="hr-sealed"),
        pytest.param(PACKET, Persona.EMPLOYEE, False, id="employee-packet"),
        pytest.param(PACKET, Persona.MANAGER, True, id="manager-packet"),
    ],
)
async def test_consistent_access(
    databases: Databases,
    monkeypatch: pytest.MonkeyPatch,
    probe: Probe,
    persona: Persona,
    allowed: bool,
) -> None:
    doc = next(e for e in editions() if e.family == probe.family)
    file = source(doc)
    parsed = parse_public_source(doc.source_type, file)
    markers = {str(doc.document_id), doc.title, doc.code, doc.sha256, doc.family, probe.phrase}
    for section in parsed.sections:
        section_id = uuid5(doc.document_id, section.path)
        markers.add(str(section_id))
        markers.update(str(uuid5(section_id, str(i))) for i in range(len(section.passages)))

    def assert_hidden(raw: str) -> None:
        if not allowed:
            assert all(item.casefold() not in raw.casefold() for item in markers)

    vector = local_models().fixtures.lookup(EmbeddingInput.question(probe.request.question))
    [branch] = await retrieve(databases.reader, persona, probe.request, vector, evaluate=True)
    for channel in (
        branch.hits.fts,
        branch.hits.dense,
        branch.cover,
        [row for rows in branch.parents.values() for row in rows],
    ):
        assert any(probe.phrase in row.content for row in channel) == allowed
        for match in channel:
            assert_hidden(match.model_dump_json())

    app = create_app(AppSettings(enable_live=False, allow_upload=False))
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="http://127.0.0.1/api/v1/") as api,
    ):
        assert (await api.post("demo/session", json={"persona": persona.value})).is_success
        for history in (True, False):
            library = await api.get("documents", params={"include_superseded": history})
            assert library.is_success
            assert (str(doc.document_id) in library.text) == allowed
            assert_hidden(library.text)
        for endpoint in ("file", "versions"):
            r = await api.get(f"documents/{doc.document_id}/{endpoint}")
            if allowed:
                assert r.is_success
                if endpoint == "file":
                    assert r.content == file
                else:
                    assert r.json()[0]["id"] == str(doc.document_id)
            else:
                assert r.status_code == 404
                assert_hidden(r.text)
                assert_hidden(str(r.headers))
        body = probe.request.model_dump(mode="json")
        answer = await api.post("query", json=body)
        assert answer.is_success
        assert_hidden(answer.text)
        stream = await api.post("query/stream", json=body)
        assert stream.is_success
        assert_hidden(stream.text)
        events = [
            StreamEvent.model_validate_json(line[6:]).root
            for line in stream.text.splitlines()
            if line.startswith("data: ")
        ]
        assert isinstance(events[-1], DoneEvent)
        [trace] = [e.trace for e in events if isinstance(e, TraceEvent)]
        [final] = [e for e in events if isinstance(e, VerificationEvent)]
        assert final.result.model_dump(mode="json") == answer.json()
        assert final.review
        prompt = prepare(probe.request, trace)
        if prompt.prompt:
            assert_hidden(prompt.prompt.payload)
        tokens = "".join(e.delta for e in events if isinstance(e, TokenEvent))
        sent = [p for e in events if isinstance(e, SourcesEvent) for p in e.passages]
        if allowed:
            assert prompt.prompt and probe.phrase in prompt.prompt.payload
            assert probe.phrase in trace.model_dump_json()
            assert probe.phrase in tokens
            assert any(str(item) in markers for item in sent)
            assert probe.phrase in final.result.model_dump_json()
        else:
            assert all(str(item) not in markers for item in sent)
            assert_hidden(tokens)
            assert_hidden(final.review.model_dump_json())

    monkeypatch.setenv("CITEVAULT_MCP_ROLE", persona.value)
    async with Client(create_server()) as client:
        for history in (True, False):
            results = await client.call_tool(
                "search_policies", {"query": probe.request.question, "include_superseded": history}
            )
            assert not results.is_error
            assert (probe.phrase in results.model_dump_json()) == allowed
            assert_hidden(results.model_dump_json())
        full = await client.call_tool(
            "get_policy_section", {"document_id": str(doc.document_id), "section_query": "1.1"}
        )
        assert full.is_error != allowed
        assert_hidden(full.model_dump_json())
        if allowed:
            assert probe.phrase in full.model_dump_json()
        else:
            assert "NotFound" in full.model_dump_json()
