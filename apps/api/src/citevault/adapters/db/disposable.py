"""Build the migrated schema in a disposable namespace in citevault_test only."""

from collections.abc import AsyncIterator
from contextlib import AsyncExitStack, asynccontextmanager
from dataclasses import dataclass
from uuid import uuid4

from alembic.config import Config
from alembic.migration import MigrationContext
from alembic.operations import Operations
from alembic.script import ScriptDirectory
from sqlalchemy import Connection, text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, create_async_engine

from citevault.adapters.db.session import DatabaseLogin, database_url, engine_for
from citevault.core.config import ROOT, OwnerSettings


@dataclass(frozen=True)
class TestSchema:
    name: str
    settings: OwnerSettings
    cleanup: AsyncExitStack

    def engine(self, login: DatabaseLogin, *, timeout: int = 10) -> AsyncEngine:
        if (login.db_name, login.db_host, login.db_port) != (
            self.settings.db_name,
            self.settings.db_host,
            self.settings.db_port,
        ):
            raise RuntimeError("Mixed test databases")
        engine = create_async_engine(
            database_url(login),
            pool_size=4,
            max_overflow=0,
            hide_parameters=True,
            connect_args={
                "command_timeout": timeout,
                "server_settings": {"search_path": self.name + ",public", "timezone": "UTC"},
            },
        )
        self.cleanup.push_async_callback(engine.dispose)
        return engine

    async def verify(self, conn: AsyncConnection) -> None:
        row = (
            await conn.exec_driver_sql("""
            SELECT current_database(), current_schema(), n.nspname
            FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
            WHERE c.oid='passage_vectors'::regclass
        """)
        ).one()
        if tuple(row) != ("citevault_test", self.name, self.name):
            raise RuntimeError("Unexpected database or search path")


def _apply_all(conn: Connection) -> None:
    directory = ScriptDirectory.from_config(Config(str(ROOT / "apps/api/alembic.ini")))
    with Operations.context(MigrationContext.configure(conn)):
        for revision in reversed(list(directory.walk_revisions())):
            revision.module.upgrade()


@asynccontextmanager
async def disposable_schema() -> AsyncIterator[TestSchema]:
    """Dispose connections before dropping only the new, randomly named schema."""
    settings = OwnerSettings()
    if settings.db_name != "citevault_test":
        raise RuntimeError("Use CITEVAULT_DB_NAME=citevault_test for disposable schemas")
    owner = engine_for(settings, pool_size=1)
    name = "lab_" + uuid4().hex
    try:
        async with owner.begin() as conn:
            if await conn.scalar(text("SELECT current_database()")) != "citevault_test":
                raise RuntimeError("Unexpected test database")
            await conn.exec_driver_sql(f"CREATE SCHEMA {name}")
            await conn.exec_driver_sql(
                f"GRANT USAGE ON SCHEMA {name} TO citevault_intake,citevault_worker,citevault_app,citevault_audit"
            )
            await conn.exec_driver_sql(f"SET LOCAL search_path TO {name}, public")
            await conn.run_sync(_apply_all)
        try:
            async with AsyncExitStack() as cleanup:
                yield TestSchema(name, settings, cleanup)
        finally:
            async with owner.begin() as conn:
                await conn.exec_driver_sql(f"DROP SCHEMA {name} CASCADE")
    finally:
        await owner.dispose()
