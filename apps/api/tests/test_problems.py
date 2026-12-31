"""Exercise the transport boundary before the first byte of a response is sent."""

from collections.abc import AsyncIterator
from uuid import UUID

import pytest
from httpx import ASGITransport, AsyncClient, Response
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncEngine

from citevault import main
from citevault.api.problems import MAX_JSON, MEDIA_TYPE, RequestProblem


@pytest.fixture
async def client() -> AsyncIterator[AsyncClient]:
    app = main.create_app()
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="https://testserver/api/v1/") as api,
    ):
        yield api


def check_problem(response: Response, status: int) -> RequestProblem:
    assert response.status_code == status
    assert response.headers["content-type"] == MEDIA_TYPE
    assert "no-store" in response.headers["cache-control"]
    assert response.headers["x-content-type-options"] == "nosniff"
    assert response.headers["referrer-policy"] == "no-referrer"
    assert "frame-ancestors 'none'" in response.headers["content-security-policy"]
    assert "access-control-allow-origin" not in response.headers
    assert UUID(response.headers["x-request-id"]).version == 4
    problem = RequestProblem.model_validate_json(response.content)
    assert problem.status == status
    return problem


async def test_invalid_queries_keep_user_text_out_of_validation_errors(client: AsyncClient) -> None:
    response = await client.get("documents", headers={"origin": "https://other.invalid"})
    assert check_problem(response, 401).detail == "Choose a demo persona."
    await client.post("demo/session", json={"persona": "employee"})
    responses = [
        await client.post("query", json={"question": "private-text" * 100}),
        await client.post(
            "query/stream", json={"question": "private-text", "scope": {"mode": "private-text"}}
        ),
        await client.post(
            "query",
            content=b'{"question":"private-text"',
            headers={"content-type": "application/json"},
        ),
        await client.get("documents/private-text/file"),
    ]
    for item in responses:
        check_problem(item, 422)
        assert "private-text" not in item.text
    assert len({r.headers["x-request-id"] for r in responses}) == len(responses)
    stale = await client.get("documents", headers={"x-citevault-expected-persona": "hr_security"})
    assert "session" in check_problem(stale, 409).detail


@pytest.mark.parametrize("endpoint", ["demo/session", "query", "query/stream"])
@pytest.mark.parametrize("chunked", [False, True])
async def test_bound_json_before_validation(
    client: AsyncClient, endpoint: str, chunked: bool
) -> None:
    async def oversized() -> AsyncIterator[bytes]:
        yield b" " * MAX_JSON
        yield b"{}"

    response = await client.post(
        endpoint,
        content=oversized() if chunked else b" " * MAX_JSON + b"{}",
        headers={"content-type": "application/json"},
    )
    assert "16 KiB" in check_problem(response, 413).detail
    # The size limit permits exactly MAX_JSON bytes.
    body = b'{"persona":"employee"}'
    ok = await client.post(
        "demo/session", content=body.ljust(MAX_JSON), headers={"content-type": "application/json"}
    )
    assert ok.status_code == 200


@pytest.mark.parametrize(("cause", "status"), [(SQLAlchemyError, 503), (RuntimeError, 500)])
async def test_no_exception_arguments_in_log_or_body(
    client: AsyncClient,
    monkeypatch: pytest.MonkeyPatch,
    capsys: pytest.CaptureFixture[str],
    cause: type[Exception],
    status: int,
) -> None:
    async def failing(engine: AsyncEngine) -> None:
        raise cause("private-text")

    monkeypatch.setattr(main, "check_database", failing)
    response = await client.get("health")
    check_problem(response, status)
    captured = capsys.readouterr()
    assert "private-text" not in response.text + captured.out + captured.err
    assert response.headers["x-request-id"] in captured.out


def test_openapi_uses_same_error_contract_for_all_endpoints() -> None:
    schema = main.create_app().openapi()
    for path in schema["paths"].values():
        for operation in path.values():
            errors = operation["responses"]["default"]["content"]
            assert errors[MEDIA_TYPE]["schema"] == {"$ref": "#/components/schemas/RequestProblem"}
            assert "422" not in operation["responses"]
    assert "enum" in schema["components"]["schemas"]["Problem"]
