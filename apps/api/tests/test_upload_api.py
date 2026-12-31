import json
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from uuid import uuid4

import pytest
from httpx import ASGITransport, AsyncClient, Response
from isolated import ImportDatabase

from citevault.core.config import AppSettings, WorkerSettings
from citevault.domain.ingestion import MAX_BYTES, MAX_MARKDOWN, ImportStatus
from citevault.main import create_app
from citevault.worker.runner import Worker

pytestmark = pytest.mark.integration
HR = "hr_security"
HEADERS = {"X-CiteVault-Upload": "confirm", "X-CiteVault-Expected-Persona": HR}
CONTENT = b"# Learning budget\n\n## Eligibility\n\nEngineers may request up to USD 130 for books."
NEW = {
    "mode": "new",
    "family": "book-fund",
    "title": "Learning budget",
    "min_role": "manager",
    "department": "engineering",
    "code": "EN-73",
}
EDITION = {"mode": "edition", "family": "book-fund"}


@asynccontextmanager
async def web(
    db: ImportDatabase,
    *,
    enabled: bool = True,
    embeddings: bool = False,
) -> AsyncIterator[AsyncClient]:
    app = create_app(
        AppSettings(allow_upload=enabled, worker_embeddings=embeddings, enable_live=False),
        build_engine=db.for_api,
    )
    async with (
        app.router.lifespan_context(app),
        AsyncClient(
            transport=ASGITransport(app=app), base_url="http://127.0.0.1:8000/api/v1/"
        ) as api,
    ):
        yield api


def metadata(**updates: object) -> str:
    return json.dumps(
        {
            "target": NEW,
            "request_id": str(uuid4()),
            "source_type": "markdown",
            "effective_from": "2026-01-02",
            **updates,
        }
    )


async def send(
    api: AsyncClient, info: str, content: bytes = CONTENT, headers: dict[str, str] | None = None
) -> Response:
    return await api.post(
        "documents",
        headers=HEADERS if headers is None else headers,
        data={"metadata": info},
        files={"file": ("../../invented.md", content, "text/plain")},
    )


async def choose(api: AsyncClient, role: str) -> None:
    assert (await api.post("demo/session", json={"persona": role})).is_success


async def test_draft_progress_publication_and_permitted_history(imports: ImportDatabase) -> None:
    worker = Worker(imports.worker, WorkerSettings(worker_embeddings=False))
    async with web(imports) as api:
        await choose(api, HR)
        assert (await api.get("demo/session")).json()["allow_upload"]
        assert (await api.get("demo/capabilities")).json() == {
            "upload": True,
            "upload_embeddings": False,
            "live": False,
        }
        info = metadata()
        response = await send(api, info)
        assert response.status_code == 202, response.text
        job = ImportStatus.model_validate_json(response.content)
        assert job.version == 1 and job.state == "queued"
        assert not {"request_hash", "lease_token", "lease_expires_at"}.intersection(response.json())
        url = f"documents/{job.document_id}/"
        for name in ("file", "versions"):
            assert (await api.get(url + name)).status_code == 404
        assert (await api.get("documents?include_superseded=true")).json() == []
        assert (await api.get(url + "status")).json() == response.json()
        assert (await send(api, info)).json() == response.json()
        assert (await send(api, info, CONTENT + b" updated")).status_code == 409
        # A new family must not repurpose this code with a lower access level.
        conflict = await send(
            api, metadata(target={**NEW, "family": "public-loan", "min_role": "employee"})
        )
        assert conflict.status_code == 409 and "code" in conflict.json()["detail"]
        assert len((await api.get("imports")).json()) == 1
        assert await worker.once()
        assert (await api.get(url + "status")).json()["state"] == "succeeded"
        updated = await send(api, metadata(target=EDITION), CONTENT.replace(b"130", b"225"))
        assert updated.status_code == 202 and updated.json()["version"] == 2
        assert updated.json()["min_role"] == "manager"
        assert (await api.get("documents")).json()[0]["version"] == 1
        assert await worker.once()
        assert [x["version"] for x in (await api.get("imports")).json()] == [2, 1]

        await choose(api, "employee")
        for name in ("file", "versions", "status"):
            res = await api.get(url + name)
            assert res.status_code == 404 and "budget" not in res.text
        assert (await api.get("documents?include_superseded=true")).headers[
            "x-accessible-count"
        ] == "0"
        await choose(api, "manager")
        assert (await api.get("imports")).status_code == 404
        assert (await api.get(url + "status")).status_code == 404
        assert (await api.get("documents?department=hr")).json() == []
        response = await api.get("documents?department=engineering")
        assert response.headers["x-accessible-count"] == "1"
        assert response.json()[0]["version"] == 2
        assert [x["version"] for x in (await api.get(url + "versions")).json()] == [2, 1]
        stored = await api.get(url + "file")
        assert stored.content == CONTENT
        assert "invented" not in stored.headers["content-disposition"]
        assert stored.headers["x-content-type-options"] == "nosniff"


async def test_no_upload_without_explicit_local_authorization(imports: ImportDatabase) -> None:
    async with web(imports, enabled=False) as api:
        await choose(api, HR)
        assert not (await api.get("demo/session")).json()["allow_upload"]
        assert (await send(api, metadata())).status_code == 403
        assert (await api.get("imports")).status_code == 404
    async with web(imports) as api:
        assert (await send(api, metadata())).status_code == 401
        for role in ("employee", "manager"):
            await choose(api, role)
            assert (
                await api.post(
                    "documents", headers={"X-CiteVault-Upload": "confirm", "X-CiteVault-Role": HR}
                )
            ).status_code == 403
            assert (await send(api, metadata())).status_code == 409
        await choose(api, HR)
        for headers in (
            {},
            {**HEADERS, "Origin": "https://external.invalid"},
            {**HEADERS, "X-Forwarded-For": "203.0.113.20"},
        ):
            assert (await send(api, metadata(), headers=headers)).status_code == 403
        assert (await api.get("imports")).json() == []


async def test_external_embeddings_require_the_server_flag_and_explicit_opt_in(
    imports: ImportDatabase,
) -> None:
    external = {**HEADERS, "X-CiteVault-External-Processing": "allow"}
    info = metadata(embed_requested=True)
    async with web(imports) as api:
        await choose(api, HR)
        assert (await send(api, info, headers=external)).status_code == 403
    async with web(imports, embeddings=True) as api:
        await choose(api, HR)
        assert (await send(api, info)).status_code == 403
        assert (
            await send(api, metadata(embed_requested="true"), headers=external)
        ).status_code == 422
        result = await send(api, info, headers=external)
        assert result.status_code == 202 and result.json()["embed_requested"]


async def test_limits_and_malformed_requests_have_no_side_effects(imports: ImportDatabase) -> None:
    async with web(imports) as api:
        await choose(api, HR)
        assert (
            await api.post("documents", content=b"plain text", headers=HEADERS)
        ).status_code == 415
        for meta in (
            "invalid JSON",
            metadata(target={**EDITION, "min_role": "employee"}),
            metadata(target={**NEW, "title": "Hidden\u202eheading"}),
            metadata(source_type="pdf"),
        ):
            response = await send(api, meta)
            assert response.status_code == 422 and "budget" not in response.text
        assert (await send(api, metadata(), b"x" * (MAX_MARKDOWN + 1))).status_code == 413
        assert (
            await send(api, metadata(source_type="pdf"), b"x" * (MAX_BYTES + 1))
        ).status_code == 413
        many = await api.post(
            "documents",
            headers=HEADERS,
            data={"metadata": metadata()},
            files={"file": ("a.md", CONTENT), "another": ("b.md", CONTENT)},
        )
        assert many.status_code == 422
        assert (await api.get("imports")).json() == []


async def test_chunked_body_is_counted_even_without_a_length(imports: ImportDatabase) -> None:
    async def stream() -> AsyncIterator[bytes]:
        yield b'--cv\r\nContent-Disposition: form-data; name="file"; filename="a.pdf"\r\n\r\n'
        for _ in range(11):
            yield b"x" * 1048576
        yield b"\r\n--cv--\r\n"

    async with web(imports) as api:
        await choose(api, HR)
        response = await api.post(
            "documents",
            headers={**HEADERS, "Content-Type": "multipart/form-data; boundary=cv"},
            content=stream(),
        )
        assert response.status_code == 413
        assert (await api.get("imports")).json() == []
