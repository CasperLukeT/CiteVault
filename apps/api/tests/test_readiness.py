"""Exercise configuration drift only in disposable schemas."""

import pytest
from httpx import ASGITransport, AsyncClient
from isolated import ImportDatabase

from citevault.adapters.db.session import ReaderUnavailable, check_database, read_scope
from citevault.domain.policy import Persona
from citevault.main import create_app


async def test_worker_cannot_serve_a_reader_transaction(imports: ImportDatabase) -> None:
    await check_database(imports.reader)
    with pytest.raises(ReaderUnavailable):
        await check_database(imports.worker)
    with pytest.raises(ReaderUnavailable):
        async with read_scope(imports.worker, Persona.EMPLOYEE):
            pytest.fail("A worker must never serve the policy API")


@pytest.mark.parametrize(
    "drift",
    [
        "GRANT UPDATE (status) ON documents TO citevault_app",
        "REVOKE SELECT ON document_files FROM citevault_app",
        "ALTER TABLE passage_vectors DISABLE ROW LEVEL SECURITY",
    ],
)
async def test_health_and_next_read_reject_permission_drift(
    imports: ImportDatabase, drift: str
) -> None:
    app = create_app(build_engine=imports.for_api)
    async with (
        app.router.lifespan_context(app),
        AsyncClient(transport=ASGITransport(app=app), base_url="https://testserver/api/v1/") as api,
    ):
        await api.post("demo/session", json={"persona": "employee"})
        assert (await api.get("health")).json() == {"status": "ok"}
        assert (await api.get("documents")).json() == []
        async with imports.owner.begin() as conn:
            await conn.exec_driver_sql(drift)
        for route in ("health", "documents"):
            response = await api.get(route)
            assert response.status_code == 503
            assert response.json()["detail"] == "The policy service is temporarily unavailable."
            assert "citevault_app" not in response.text
