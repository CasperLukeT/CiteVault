"""Use a separate, draft-only database login to allocate editions and enqueue files."""

import hashlib
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from datetime import date
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from citevault.adapters.db.publication import save_draft
from citevault.domain.evidence import Edition
from citevault.domain.ingestion import Conflict, ImportStatus, InvalidUpload, NewPolicy, Submission
from citevault.domain.policy import Persona


@asynccontextmanager
async def intake_scope(engine: AsyncEngine, persona: Persona) -> AsyncIterator[AsyncConnection]:
    if persona != Persona.HR_SECURITY:
        raise PermissionError("Document intake requires HR & Security")
    async with engine.begin() as conn:
        await conn.execute(
            text("""SELECT set_config('app.persona',:role,true),
            set_config('app.upload','on',true)"""),
            {"role": persona.value},
        )
        yield conn


_STATUS = """
        SELECT j.id,j.document_id,d.family_key AS family,d.title,d.version,d.min_role,
            j.state,j.stage,j.progress,j.attempts,j.max_attempts,j.updated_at,j.problem,
            CASE WHEN j.state='queued' THEN j.next_attempt_at END AS next_attempt_at,
            j.embed_requested,j.vector_count
        FROM ingestion_jobs j JOIN documents d ON d.id=j.document_id
    """


async def status(conn: AsyncConnection, document_id: UUID) -> ImportStatus | None:
    row = (
        (await conn.execute(text(_STATUS + " WHERE j.document_id=:id"), {"id": document_id}))
        .mappings()
        .one_or_none()
    )
    return ImportStatus.model_validate(dict(row)) if row else None


async def recent(conn: AsyncConnection) -> list[ImportStatus]:
    result = await conn.execute(text(_STATUS + " ORDER BY j.created_at DESC,j.id DESC LIMIT 25"))
    return [ImportStatus.model_validate(dict(row)) for row in result.mappings()]


async def _edition(conn: AsyncConnection, request: Submission, sha: str) -> Edition:
    target = request.target
    params = {"family": target.family}
    if isinstance(target, NewPolicy):
        created = await conn.scalar(
            text("""
            INSERT INTO policy_families(family_key,min_role) VALUES (:family,:role)
            ON CONFLICT(family_key) DO NOTHING RETURNING family_key
        """),
            {**params, "role": target.min_role.value},
        )
        if created is None:
            raise Conflict("This policy already exists. Add an edition instead.")
        # A second family cannot reuse a policy code and attach a different audience to it.
        await conn.execute(
            text("SELECT pg_advisory_xact_lock(hashtextextended(:code,1))"), {"code": target.code}
        )
        if await conn.scalar(
            text("SELECT 1 FROM documents WHERE code=:code LIMIT 1"), {"code": target.code}
        ):
            raise Conflict("This policy code is in use. Add a new version instead.")
    role = await conn.scalar(
        text("SELECT min_role FROM policy_families WHERE family_key=:family FOR UPDATE"), params
    )
    if role is None:
        raise Conflict("Choose an existing policy family.")
    last = (
        (
            await conn.execute(
                text("""
        SELECT version,code,title,department
        FROM documents WHERE family_key=:family ORDER BY version DESC LIMIT 1
    """),
                params,
            )
        )
        .mappings()
        .one_or_none()
    )
    if isinstance(target, NewPolicy):
        version = 1
        code, title, department = target.code, target.title, target.department
    else:
        if last is None:
            raise Conflict("No base edition found for this family.")
        # An abandoned draft never blocks a corrected replacement.
        active_date = await conn.scalar(
            text("""
            SELECT effective_from FROM documents WHERE family_key=:family AND status='active'
        """),
            params,
        )
        if active_date and request.effective_from < active_date:
            raise Conflict("A new edition cannot predate the current policy.")
        version = last["version"] + 1
        code, title, department = last["code"], last["title"], last["department"]
    return Edition(
        family=target.family,
        min_role=role,
        code=code,
        title=title,
        department=department,
        effective_from=request.effective_from,
        version=version,
        sha256=sha,
        file=sha + "." + request.source_type.suffix,
    )


async def enqueue(
    conn: AsyncConnection, request: Submission, pages: int, content: bytes
) -> ImportStatus:
    sha = hashlib.sha256(content).hexdigest()
    request_hash = hashlib.sha256((request.model_dump_json() + sha).encode()).hexdigest()
    # Serialize retries even if a caller accidentally reuses the key across families.
    await conn.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:request,0))"),
        {"request": str(request.request_id)},
    )
    existing = (
        (
            await conn.execute(
                text("SELECT document_id,request_hash FROM ingestion_jobs WHERE id=:id"),
                {"id": request.request_id},
            )
        )
        .mappings()
        .one_or_none()
    )
    if existing:
        if existing["request_hash"] != request_hash:
            raise Conflict("Use a new request ID when changing a file or its metadata.")
        document_id = existing["document_id"]
    else:
        today: date = await conn.scalar(text("SELECT CURRENT_DATE"))
        if request.effective_from > today:
            raise InvalidUpload("Future effective dates are not supported.")
        edition = await _edition(conn, request, sha)
        if not await save_draft(conn, edition, pages, content):
            raise Conflict("This edition already exists.")
        document_id = edition.document_id
        await conn.execute(
            text("""
            INSERT INTO ingestion_jobs(id,document_id,request_hash,embed_requested)
            VALUES (:id,:doc,:hash,:embed)
        """),
            {
                "id": request.request_id,
                "doc": document_id,
                "hash": request_hash,
                "embed": request.embed_requested,
            },
        )
    queued = await status(conn, document_id)
    if queued is None:
        raise RuntimeError("The submitted draft is not visible to intake")
    return queued


async def submit(
    engine: AsyncEngine, role: Persona, request: Submission, pages: int, content: bytes
) -> ImportStatus:
    for attempt in range(2):
        try:
            async with intake_scope(engine, role) as conn:
                return await enqueue(conn, request, pages, content)
        except IntegrityError as exc:
            if getattr(exc.orig, "sqlstate", None) != "23505":
                raise
            if attempt:
                raise Conflict("The selected edition changed. Refresh the policy list.") from None
    raise RuntimeError("Unexpected submission state")
