from dataclasses import replace
from uuid import uuid4

import pytest
from conftest import Databases
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError

from citevault.adapters.db.publication import publish, save_draft
from citevault.adapters.parsing.handbook import parse_handbook
from citevault.domain.policy import DocumentStatus, Persona
from citevault.seed import editions, source

pytestmark = pytest.mark.integration


async def test_late_import_cannot_replace_newer_version(databases: Databases) -> None:
    family = f"work-{uuid4().hex}"
    template = editions()[0]
    content = source(template)
    parsed = parse_handbook(content)
    first, second, third = (
        template.model_copy(update={"family": family, "version": version}) for version in (1, 2, 3)
    )
    async with databases.worker.connect() as conn:
        for edition in (first, second, third):
            assert await save_draft(conn, edition, parsed.pages, content)
        assert await publish(conn, first.document_id, parsed) == DocumentStatus.ACTIVE
        with pytest.raises(ValueError, match="non-empty"):
            await publish(conn, second.document_id, replace(parsed, sections=()))
        query = text("SELECT version FROM documents WHERE family_key=:family AND status='active'")
        assert await conn.scalar(query, {"family": family}) == 1
        assert await publish(conn, third.document_id, parsed) == DocumentStatus.ACTIVE
        assert await publish(conn, second.document_id, parsed) == DocumentStatus.ARCHIVED
        assert await conn.scalar(query, {"family": family}) == 3
        await conn.rollback()


async def test_file_digest_and_audience_checked_on_write(databases: Databases) -> None:
    edition = next(e for e in editions() if e.family == "case-handling")
    async with databases.worker.connect() as conn:
        with pytest.raises(ValueError, match="audience"):
            await save_draft(
                conn, edition.model_copy(update={"min_role": Persona.EMPLOYEE}), 1, source(edition)
            )
        with pytest.raises(IntegrityError):
            await save_draft(conn, edition.model_copy(update={"version": 21}), 1, b"wrong bytes")
        await conn.rollback()
