from collections.abc import AsyncIterator
from contextlib import asynccontextmanager

from sqlalchemy import URL, text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine, create_async_engine

from citevault.core.config import (
    AuditSettings,
    IntakeSettings,
    OwnerSettings,
    ReaderSettings,
    WorkerSettings,
)
from citevault.domain.policy import Persona

type DatabaseLogin = (
    ReaderSettings | OwnerSettings | WorkerSettings | IntakeSettings | AuditSettings
)


def database_url(config: DatabaseLogin) -> URL:
    match config:
        case ReaderSettings():
            username, password = "citevault_app", config.app_password
        case OwnerSettings():
            username, password = "citevault_owner", config.owner_password
        case WorkerSettings():
            username, password = "citevault_worker", config.worker_password
        case IntakeSettings():
            username, password = "citevault_intake", config.intake_password
        case AuditSettings():
            username, password = "citevault_audit", config.audit_password
    return URL.create(
        "postgresql+asyncpg",
        username=username,
        password=password.get_secret_value(),
        host=config.db_host,
        port=config.db_port,
        database=config.db_name,
    )


def engine_for(config: DatabaseLogin, *, pool_size: int = 5) -> AsyncEngine:
    return create_async_engine(
        database_url(config),
        pool_size=pool_size,
        max_overflow=0,
        pool_pre_ping=True,
        hide_parameters=True,
        connect_args={"command_timeout": 20, "server_settings": {"timezone": "UTC"}},
    )


class ReaderUnavailable(RuntimeError):
    """The configured connection cannot safely serve role-scoped queries."""


# Use PostgreSQL's effective grants, including inherited and column-level rights.
_READER_READY = """
    SELECT current_user = 'citevault_app' AND bool_and(
        row_security_active(rel)
        AND has_table_privilege(rel, 'SELECT')
        AND NOT has_any_column_privilege(rel, 'INSERT,UPDATE')
        AND NOT has_table_privilege(rel, 'DELETE,TRUNCATE')
    )
    FROM unnest(ARRAY['documents','document_files','sections','passages','passage_vectors'])
        AS targets(rel)
"""
_SET_SCOPE = text(
    f"""SELECT ({_READER_READY}),
               set_config('app.persona', :persona, true),
               set_config('app.history', :history, true)"""
)


def _require_reader(ready: object) -> None:
    if ready is not True:
        raise ReaderUnavailable("Expected a limited policy reader with row security.")


async def check_database(engine: AsyncEngine) -> None:
    async with engine.connect() as conn:
        _require_reader(await conn.scalar(text(_READER_READY)))


@asynccontextmanager
async def read_scope(
    engine: AsyncEngine, persona: Persona, *, history: bool = False
) -> AsyncIterator[AsyncConnection]:
    async with engine.begin() as conn:
        # Keep versions consistent across retrieval branches. End before calling a model.
        await conn.exec_driver_sql("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY")
        ready = await conn.scalar(
            _SET_SCOPE,
            {"persona": persona.value, "history": "on" if history else "off"},
        )
        _require_reader(ready)
        yield conn
