from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.disposable import disposable_schema
from citevault.adapters.db.session import DatabaseLogin
from citevault.core.config import AppSettings, AuditSettings, IntakeSettings, WorkerSettings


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


@asynccontextmanager
async def isolated() -> AsyncIterator[ImportDatabase]:
    """Allow competing transactions to commit without touching the seeded library."""
    async with disposable_schema() as schema:
        yield ImportDatabase(
            schema.engine(IntakeSettings()),
            schema.engine(AppSettings()),
            schema.engine(WorkerSettings()),
            schema.engine(AuditSettings()),
            schema.engine(schema.settings),
        )
