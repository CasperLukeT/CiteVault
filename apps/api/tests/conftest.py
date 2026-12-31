from collections.abc import AsyncIterator
from dataclasses import dataclass

import pytest
import pytest_asyncio
from isolated import ImportDatabase, isolated
from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.session import engine_for
from citevault.core.config import AppSettings, WorkerSettings
from citevault.seed import seed


@dataclass(frozen=True)
class Databases:
    reader: AsyncEngine
    worker: AsyncEngine


@pytest_asyncio.fixture(scope="session", loop_scope="session")
async def seeded() -> None:
    settings = AppSettings()
    worker = WorkerSettings()
    if settings.db_name != "citevault_test" or worker.db_name != "citevault_test":
        pytest.fail("Use CITEVAULT_DB_NAME=citevault_test for integration tests")
    engine = engine_for(worker)
    try:
        await seed(engine)
    finally:
        await engine.dispose()


@pytest.fixture
async def databases(seeded: None) -> AsyncIterator[Databases]:
    settings = AppSettings()
    worker = WorkerSettings()
    db = Databases(engine_for(settings, pool_size=1), engine_for(worker))
    try:
        yield db
    finally:
        await db.worker.dispose()
        await db.reader.dispose()


@pytest.fixture
async def imports() -> AsyncIterator[ImportDatabase]:
    async with isolated() as db:
        yield db
