"""Load the public Northstar corpus through the worker's publication path."""

import asyncio
import hashlib
from pathlib import Path

import structlog
from pydantic import TypeAdapter
from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.publication import publish, save_draft
from citevault.adapters.db.session import engine_for
from citevault.adapters.parsing.handbook import parse_handbook
from citevault.core.config import ROOT, WorkerSettings
from citevault.domain.evidence import Edition

log = structlog.get_logger(__name__)
LIBRARY = ROOT / "data" / "seed"


def editions(directory: Path = LIBRARY) -> list[Edition]:
    items = TypeAdapter(list[Edition]).validate_json((directory / "manifest.json").read_bytes())
    return sorted(items, key=lambda edition: (edition.family, edition.version))


def source(edition: Edition, directory: Path = LIBRARY) -> bytes:
    content = (directory / "docs" / edition.file).read_bytes()
    if hashlib.sha256(content).hexdigest() != edition.sha256:
        raise ValueError(f"Unexpected digest for {edition.file}")
    return content


async def seed(engine: AsyncEngine, directory: Path = LIBRARY) -> int:
    added = 0
    for edition in editions(directory):
        content = source(edition, directory)
        parsed = await asyncio.to_thread(parse_handbook, content)
        async with engine.begin() as conn:
            if await save_draft(conn, edition, parsed.pages, content):
                status = await publish(conn, edition.document_id, parsed)
                log.info("edition_seeded", file=edition.file, status=status.value)
                added += 1
    return added


async def main() -> None:
    settings = WorkerSettings()
    engine = engine_for(settings)
    try:
        log.info("seed_complete", added=await seed(engine), database=settings.db_name)
    finally:
        await engine.dispose()


if __name__ == "__main__":
    asyncio.run(main())
