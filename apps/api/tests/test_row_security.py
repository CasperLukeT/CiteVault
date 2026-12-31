import pytest
from conftest import Databases
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from citevault.adapters.db.session import read_scope
from citevault.domain.policy import Persona
from citevault.seed import editions, seed, source

pytestmark = pytest.mark.integration
READABLE_TABLES = ("documents", "document_files", "sections", "passages", "passage_vectors")


async def test_empty_scope_and_reused_connection_fail_closed(databases: Databases) -> None:
    async with databases.reader.begin() as conn:
        assert await conn.scalar(text("SELECT current_user")) == "citevault_app"
        assert not await conn.scalar(
            text("SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname=current_user")
        )
        for table in READABLE_TABLES:
            assert await conn.scalar(text(f"SELECT count(*) FROM {table}")) == 0

    async with read_scope(databases.reader, Persona.HR_SECURITY, history=True) as conn:
        first_pid = await conn.scalar(text("SELECT pg_backend_pid()"))
        assert await conn.scalar(text("SELECT count(*) FROM documents")) >= 3
        assert (
            await conn.scalar(
                text("SELECT count(*) FROM passages WHERE content LIKE '%Juniper desk%'")
            )
            == 1
        )

    async with databases.reader.begin() as conn:
        assert first_pid == await conn.scalar(text("SELECT pg_backend_pid()"))
        for table in READABLE_TABLES:
            assert await conn.scalar(text(f"SELECT count(*) FROM {table}")) == 0

    async with read_scope(databases.reader, Persona.EMPLOYEE) as conn:
        assert first_pid == await conn.scalar(text("SELECT pg_backend_pid()"))
        assert (
            await conn.scalar(
                text("SELECT count(*) FROM passages WHERE content LIKE '%Juniper desk%'")
            )
            == 0
        )
        assert (
            await conn.scalar(text("SELECT count(*) FROM documents WHERE status <> 'active'")) == 0
        )


@pytest.mark.parametrize("role", list(Persona))
async def test_one_audience_for_file_and_all_fragments(databases: Databases, role: Persona) -> None:
    restricted = next(e for e in editions() if e.family == "case-handling")
    async with read_scope(databases.reader, role, history=True) as conn:
        allowed = role == Persona.HR_SECURITY
        params = {"doc": restricted.document_id}
        assert (
            bool(await conn.scalar(text("SELECT 1 FROM documents WHERE id=:doc"), params))
            == allowed
        )
        result = await conn.scalar(
            text("SELECT content FROM document_files WHERE document_id=:doc"), params
        )
        assert result == (source(restricted) if allowed else None)
        for table in ("sections", "passages"):
            count = await conn.scalar(
                text(f"SELECT count(*) FROM {table} WHERE content LIKE '%Juniper desk%'")
            )
            assert count == int(allowed)
        assert await conn.scalar(text("SELECT count(*) FROM passage_vectors")) == await conn.scalar(
            text("SELECT count(*) FROM passages")
        )
        vectors = await conn.scalar(
            text(
                "SELECT count(*) FROM passage_vectors v JOIN passages p ON p.id=v.passage_id WHERE p.content LIKE '%Juniper desk%'"
            )
        )
        assert vectors == int(allowed)
        assert (
            await conn.scalar(text("SELECT count(*) FROM documents WHERE family_key='remote-work'"))
            == 2
        )


async def test_read_only_role_cannot_mutate_content(databases: Databases) -> None:
    with pytest.raises(DBAPIError) as error:
        async with databases.reader.begin() as conn:
            await conn.execute(text("UPDATE documents SET status='archived' WHERE false"))
    assert getattr(error.value.orig, "sqlstate", None) == "42501"


async def test_worker_may_publish_but_cannot_rewrite_source_material(databases: Databases) -> None:
    async with databases.worker.begin() as conn:
        assert await conn.scalar(
            text("SELECT has_column_privilege('documents', 'status', 'UPDATE')")
        )
        for table, field in (
            ("policy_families", "min_role"),
            ("documents", "version"),
            ("documents", "file_sha256"),
            ("document_files", "content"),
            ("sections", "content"),
            ("passages", "bounds"),
        ):
            assert not await conn.scalar(
                text(
                    "SELECT has_column_privilege(CAST(:tbl AS text), CAST(:col AS text), 'UPDATE')"
                ),
                {"tbl": table, "col": field},
            )
    with pytest.raises(DBAPIError) as error:
        async with databases.worker.begin() as conn:
            await conn.execute(text("UPDATE passages SET content='edited' WHERE false"))
    assert getattr(error.value.orig, "sqlstate", None) == "42501"


async def test_reimport_keeps_active_and_historical_versions(databases: Databases) -> None:
    assert await seed(databases.worker) == 0
    async with read_scope(databases.reader, Persona.EMPLOYEE, history=True) as conn:
        rows = await conn.execute(
            text("""
            SELECT version, status FROM documents WHERE family_key = 'remote-work' ORDER BY version
        """)
        )
        assert [tuple(row) for row in rows] == [(1, "superseded"), (2, "active")]
