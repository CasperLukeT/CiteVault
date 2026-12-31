"""The database clock and a per-attempt token jointly fence every worker write."""

from collections.abc import Mapping
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from citevault.adapters.db.publication import publish
from citevault.adapters.db.vectors import passage_inputs, store_vectors
from citevault.domain.embedding import Vector
from citevault.domain.evidence import Edition, ParsedFile
from citevault.domain.ingestion import JobState, Lease, LeaseLost, Problem, SourceFile, Stage
from citevault.domain.policy import DocumentStatus, SourceType

_OWNED = """
    id=:id AND document_id=:document AND state='running'
    AND lease_token=:token AND lease_expires_at>clock_timestamp()
"""
_REAP = """
    WITH expired AS (
        SELECT id FROM ingestion_jobs
        WHERE state='running' AND attempts=max_attempts AND lease_expires_at<=statement_timestamp()
        ORDER BY lease_expires_at,id FOR UPDATE SKIP LOCKED LIMIT 32
    )
    UPDATE ingestion_jobs AS job SET state='failed',stage='failed',problem='lease_expired',
        lease_token=NULL,lease_expires_at=NULL,updated_at=clock_timestamp()
    FROM expired WHERE job.id=expired.id
"""
_CLAIM = """
    WITH ready AS (
        SELECT id FROM ingestion_jobs
        WHERE attempts<max_attempts AND (
            (state='queued' AND next_attempt_at<=statement_timestamp()) OR
            (state='running' AND lease_expires_at<=statement_timestamp())
        )
        ORDER BY created_at,id FOR UPDATE SKIP LOCKED LIMIT 1
    )
    UPDATE ingestion_jobs j SET state='running', stage='reading', progress=5, problem=NULL,
        attempts=attempts+1, lease_token=gen_random_uuid(),
        lease_expires_at=clock_timestamp()+make_interval(secs=>:seconds),
        updated_at=clock_timestamp()
    FROM ready WHERE j.id=ready.id
    RETURNING j.id,j.document_id,j.lease_token,j.attempts,j.embed_requested
"""


async def claim(engine: AsyncEngine, seconds: int = 180) -> Lease | None:
    async with engine.begin() as conn:
        await conn.execute(text(_REAP))
        row = (await conn.execute(text(_CLAIM), {"seconds": seconds})).one_or_none()
        return Lease(*row) if row else None


def _identity(lease: Lease) -> dict[str, UUID]:
    return {"id": lease.id, "token": lease.token, "document": lease.document_id}


async def lock_lease(conn: AsyncConnection, lease: Lease) -> None:
    # Recheck the deadline in the actual UPDATE too, in case the lock took time.
    if not await conn.scalar(
        text(f"SELECT 1 FROM ingestion_jobs WHERE {_OWNED} FOR UPDATE"), _identity(lease)
    ):
        raise LeaseLost


async def renew(
    engine: AsyncEngine,
    lease: Lease,
    seconds: int,
    *,
    stage: Stage | None = None,
    progress: int | None = None,
) -> None:
    async with engine.begin() as conn:
        await lock_lease(conn, lease)
        updated = await conn.scalar(
            text(f"""
            UPDATE ingestion_jobs SET
                lease_expires_at=clock_timestamp()+make_interval(secs=>:seconds),
                updated_at=clock_timestamp(),stage=coalesce(:stage,stage),
                progress=greatest(progress,:progress)
            WHERE {_OWNED} RETURNING 1
        """),
            {**_identity(lease), "stage": stage, "progress": progress, "seconds": seconds},
        )
        if not updated:
            raise LeaseLost


async def source(engine: AsyncEngine, lease: Lease) -> SourceFile:
    async with engine.connect() as conn:
        row = (
            (
                await conn.execute(
                    text(f"""
            SELECT d.family_key AS family, d.title,d.code,d.min_role,d.version,d.department,
                d.effective_from,d.file_sha256 AS sha256,d.page_count,d.source_type,f.content
            FROM documents d JOIN document_files f ON f.document_id=d.id
            JOIN (SELECT document_id FROM ingestion_jobs WHERE {_OWNED}) j ON j.document_id=d.id
            WHERE d.status='draft'
        """),
                    _identity(lease),
                )
            )
            .mappings()
            .one_or_none()
        )
    if not row:
        raise LeaseLost
    data = dict(row)
    content = data.pop("content")
    pages = data.pop("page_count")
    kind = SourceType(data.pop("source_type"))
    edition = Edition(**data, file=f"{data['sha256']}.{kind.suffix}")
    if edition.document_id != lease.document_id:
        raise ValueError("Draft metadata changed")
    return SourceFile(edition, content, pages)


async def finish(
    engine: AsyncEngine,
    lease: Lease,
    edition: Edition,
    parsed: ParsedFile,
    vectors: Mapping[str, Vector] | None = None,
) -> JobState:
    if edition.document_id != lease.document_id:
        raise ValueError("Cannot publish another job's document")
    async with engine.begin() as conn:
        await lock_lease(conn, lease)
        status = await publish(conn, lease.document_id, parsed)
        count = 0
        if status == DocumentStatus.ACTIVE:
            if lease.embed_requested:
                items = passage_inputs(edition, parsed)
                if vectors is None or any(i.item.key not in vectors for i in items):
                    raise ValueError("Missing embeddings")
                count = await store_vectors(conn, items, vectors)
                if count != len(items):
                    raise ValueError("Incomplete embedding write")
            state = JobState.SUCCEEDED
        elif status == DocumentStatus.ARCHIVED:
            state = JobState.OBSOLETE
        else:
            raise ValueError("Unexpected draft state")
        updated = await conn.scalar(
            text(f"""
            UPDATE ingestion_jobs SET state=:state,stage='done',progress=100,problem=NULL,
                vector_count=:count,lease_token=NULL,lease_expires_at=NULL,updated_at=clock_timestamp()
            WHERE {_OWNED} AND embed_requested=:embed RETURNING 1
        """),
            {**_identity(lease), "state": state, "count": count, "embed": lease.embed_requested},
        )
        if not updated:
            raise LeaseLost
    return state


async def fail(engine: AsyncEngine, lease: Lease, problem: Problem, *, retry: bool) -> JobState:
    async with engine.begin() as conn:
        await lock_lease(conn, lease)
        state = await conn.scalar(
            text(f"""
            UPDATE ingestion_jobs SET problem=:problem,
                state=CASE WHEN :retry AND attempts<max_attempts THEN 'queued' ELSE 'failed' END,
                stage=CASE WHEN :retry AND attempts<max_attempts THEN 'waiting' ELSE 'failed' END,
                progress=CASE WHEN :retry AND attempts<max_attempts THEN 0 ELSE progress END,
                next_attempt_at=clock_timestamp()+make_interval(secs=>5*power(2,attempts-1)),
                lease_token=NULL,lease_expires_at=NULL,updated_at=clock_timestamp()
            WHERE {_OWNED} RETURNING state
        """),
            {**_identity(lease), "problem": problem, "retry": retry},
        )
        if state is None:
            raise LeaseLost
        return JobState(state)
