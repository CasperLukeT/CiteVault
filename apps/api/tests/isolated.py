from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass
from pathlib import Path
from uuid import uuid4

from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import Connection
from sqlalchemy.ext.asyncio import AsyncEngine, create_async_engine

from citevault.adapters.db.session import DatabaseLogin, database_url, engine_for
from citevault.core.config import (
    AppSettings,
    AuditSettings,
    IntakeSettings,
    OwnerSettings,
    WorkerSettings,
)


@dataclass(frozen=True)
class ImportDatabase:
    intake: AsyncEngine
    reader: AsyncEngine
    worker: AsyncEngine
    audit: AsyncEngine
    owner: AsyncEngine

    def for_api(self, login: DatabaseLogin) -> AsyncEngine:
        if isinstance(login, AppSettings):
            return self.reader
        if isinstance(login, IntakeSettings):
            return self.intake
        if isinstance(login, AuditSettings):
            return self.audit
        raise ValueError("Unexpected database role")


def _apply_all(conn: Connection) -> None:
    directory = ScriptDirectory.from_config(
        Config(str(Path(__file__).resolve().parents[1] / "alembic.ini"))
    )
    with Operations.context(MigrationContext.configure(conn)):
        for revision in reversed(list(directory.walk_revisions())):
            revision.module.upgrade()


@asynccontextmanager
async def isolated() -> AsyncIterator[ImportDatabase]:
    """Use a fresh schema so competing transactions can commit without touching the seeded library."""
    settings = OwnerSettings()
    if settings.db_name != "citevault_test":
        raise RuntimeError("Use CITEVAULT_DB_NAME=citevault_test for import tests")
    owner = engine_for(settings, pool_size=1)
    schema = "import_test_" + uuid4().hex

    def scoped(login: DatabaseLogin) -> AsyncEngine:
        if login.db_name != settings.db_name:
            raise RuntimeError("Mixed test databases")
        return create_async_engine(
            database_url(login),
            pool_size=4,
            max_overflow=0,
            hide_parameters=True,
            connect_args={
                "command_timeout": 10,
                "server_settings": {"search_path": schema + ",public", "timezone": "UTC"},
            },
        )

    db = ImportDatabase(
        scoped(IntakeSettings()),
        scoped(AppSettings()),
        scoped(WorkerSettings()),
        scoped(AuditSettings()),
        scoped(settings),
    )
    try:
        async with owner.begin() as conn:
            await conn.exec_driver_sql(f"CREATE SCHEMA {schema}")
            await conn.exec_driver_sql(
                f"GRANT USAGE ON SCHEMA {schema} TO citevault_intake,citevault_worker,citevault_app,citevault_audit"
            )
            await conn.exec_driver_sql(f"SET LOCAL search_path TO {schema}, public")
            await conn.run_sync(_apply_all)
        try:
            yield db
        finally:
            async with owner.begin() as conn:
                await conn.exec_driver_sql(f"DROP SCHEMA {schema} CASCADE")
    finally:
        await db.owner.dispose()
        await db.audit.dispose()
        await db.worker.dispose()
        await db.intake.dispose()
        await db.reader.dispose()
        await owner.dispose()
