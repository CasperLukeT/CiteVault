from __future__ import annotations

import json
from uuid import UUID, uuid5

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from citevault.domain.evidence import Edition, ParsedFile
from citevault.domain.policy import DocumentStatus, Persona


async def lock_family(conn: AsyncConnection, family: str, min_role: Persona) -> None:
    await conn.execute(
        text("""
            INSERT INTO policy_families (family_key, min_role) VALUES (:key, :role)
            ON CONFLICT (family_key) DO NOTHING
        """),
        {"key": family, "role": min_role.value},
    )
    role = await conn.scalar(
        text("SELECT min_role FROM policy_families WHERE family_key = :family FOR UPDATE"),
        {"family": family},
    )
    if role != min_role.value:
        raise ValueError(f"{family} cannot change audience during publication")


async def save_draft(conn: AsyncConnection, edition: Edition, pages: int, content: bytes) -> bool:
    await lock_family(conn, edition.family, edition.min_role)
    existing = await conn.scalar(
        text("SELECT id FROM documents WHERE family_key=:family AND version=:version"),
        {"family": edition.family, "version": edition.version},
    )
    if existing is not None:
        if existing != edition.document_id:
            raise ValueError("An existing edition is immutable. Publish a new version.")
        return False

    await conn.execute(
        text("""
            INSERT INTO documents
                (id, family_key, min_role, title, code, department, version, status,
                 effective_from, source_type, file_sha256, page_count)
            VALUES
                (:id, :family, :role, :title, :code, :department, :version, 'draft',
                 :effective_from, :source_type, :sha256, :pages)
        """),
        {
            "id": edition.document_id,
            "family": edition.family,
            "role": edition.min_role.value,
            "title": edition.title,
            "code": edition.code,
            "department": edition.department.value,
            "version": edition.version,
            "effective_from": edition.effective_from,
            "source_type": edition.source_type.value,
            "sha256": edition.sha256,
            "pages": pages,
        },
    )
    await conn.execute(
        text("INSERT INTO document_files (document_id, content) VALUES (:id, :content)"),
        {"id": edition.document_id, "content": content},
    )
    return True


async def _store_sections(
    conn: AsyncConnection, document_id: UUID, header: str, parsed: ParsedFile
) -> None:
    if not parsed.sections or any(not section.passages for section in parsed.sections):
        raise ValueError("Publication requires non-empty sections")
    for number, section in enumerate(parsed.sections):
        section_id = uuid5(document_id, section.path)
        await conn.execute(
            text("""
                INSERT INTO sections (id, document_id, section_path, heading, content, ordinal)
                VALUES (:id, :doc, :path, :heading, :content, :ordinal)
            """),
            {
                "id": section_id,
                "doc": document_id,
                "path": section.path,
                "heading": section.heading,
                "content": section.content,
                "ordinal": number,
            },
        )
        await conn.execute(
            text("""
                INSERT INTO passages (id, section_id, ordinal, kind, header, content, page, bounds)
                VALUES (:id, :section, :ordinal, :kind, :header, :content, :page, CAST(:bounds AS jsonb))
            """),
            [
                {
                    "id": uuid5(section_id, str(index)),
                    "section": section_id,
                    "ordinal": index,
                    "kind": passage.kind,
                    "header": f"{header} / {section.heading}",
                    "content": passage.content,
                    "page": passage.page,
                    "bounds": json.dumps(passage.bounds) if passage.bounds is not None else None,
                }
                for index, passage in enumerate(section.passages)
            ],
        )


async def publish(conn: AsyncConnection, document_id: UUID, parsed: ParsedFile) -> DocumentStatus:
    # Serialize promotions for the whole family, even when imports finish out of order.
    result = await conn.execute(
        text("""
            SELECT d.family_key, d.status, d.code, d.title, d.version, d.page_count, d.effective_from,
                   d.effective_from > CURRENT_DATE AS future
            FROM documents d JOIN policy_families f USING (family_key)
            WHERE d.id=:id FOR UPDATE OF f, d
        """),
        {"id": document_id},
    )
    doc = result.mappings().one()
    if doc["status"] != DocumentStatus.DRAFT:
        return DocumentStatus(doc["status"])
    if doc["future"] or doc["page_count"] != parsed.pages:
        raise ValueError("Invalid publication date or page count")

    # A newer draft may have been queued before a later effective date became active.
    active = (
        await conn.execute(
            text(
                "SELECT version, effective_from FROM documents WHERE family_key=:key AND status='active'"
            ),
            {"key": doc["family_key"]},
        )
    ).one_or_none()
    if active and (
        active.version > doc["version"] or active.effective_from > doc["effective_from"]
    ):
        await conn.execute(
            text("UPDATE documents SET status='archived' WHERE id=:id"), {"id": document_id}
        )
        return DocumentStatus.ARCHIVED

    await _store_sections(conn, document_id, f"{doc['code']} / {doc['title']}", parsed)
    await conn.execute(
        text("UPDATE documents SET status='superseded' WHERE family_key=:key AND status='active'"),
        {"key": doc["family_key"]},
    )
    await conn.execute(
        text("UPDATE documents SET status='active' WHERE id=:id"), {"id": document_id}
    )
    return DocumentStatus.ACTIVE
