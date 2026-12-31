import asyncio
from collections.abc import Sequence
from datetime import date
from pathlib import Path
from uuid import UUID, uuid4

import pytest
from isolated import ImportDatabase
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError

from citevault.adapters.db.intake import intake_scope, status, submit
from citevault.adapters.db.jobs import claim, fail, finish, renew, source
from citevault.adapters.db.library import documents
from citevault.adapters.db.session import read_scope
from citevault.adapters.db.vector_cache import remember
from citevault.adapters.db.vectors import passage_inputs
from citevault.adapters.llm.gemini import ProviderUnavailable
from citevault.adapters.parsing.markdown import parse_markdown
from citevault.core.config import WorkerSettings
from citevault.domain.embedding import DIMENSIONS, EmbeddingInput, Vector
from citevault.domain.ingestion import (
    Conflict,
    ImportStatus,
    InvalidUpload,
    JobState,
    Lease,
    LeaseLost,
    NewEdition,
    NewPolicy,
    Problem,
    Stage,
    Submission,
)
from citevault.domain.policy import Department, Persona, SourceType
from citevault.seed import editions, seed
from citevault.worker.health import Heartbeat
from citevault.worker.indexing import index
from citevault.worker.runner import Worker, with_heartbeat

pytestmark = pytest.mark.integration
HR = Persona.HR_SECURITY
FILE = b"# Loan equipment\n\n## Return\n\nReturn accessories by Friday."
FAMILY = "equipment-loans"


def request_for(
    *, new: bool = True, audience: Persona = Persona.EMPLOYEE, embeddings: bool = False
) -> Submission:
    return Submission(
        request_id=uuid4(),
        target=NewPolicy(
            mode="new",
            family=FAMILY,
            title="Loan equipment",
            code="IT-72",
            department=Department.IT,
            min_role=audience,
        )
        if new
        else NewEdition(mode="edition", family=FAMILY),
        effective_from=date(2026, 1, 1),
        source_type=SourceType.MARKDOWN,
        embed_requested=embeddings,
    )


async def test_repeated_setup_preserves_a_pending_job_and_its_published_edition(
    imports: ImportDatabase,
) -> None:
    assert await seed(imports.worker) == len(editions())
    family = "case-handling"
    revision = Submission(
        request_id=uuid4(),
        target=NewEdition(mode="edition", family=family),
        effective_from=date(2026, 3, 1),
        source_type=SourceType.MARKDOWN,
    )
    content = b"# Case handling\n\n## Handoff\n\nTransfer sealed cases to the HR director."
    queued = await submit(imports.intake, HR, revision, 1, content)
    assert queued.version == 2 and queued.min_role == HR

    # A stop and restart can occur either side of the worker's commit.
    assert await seed(imports.worker) == 0
    async with read_scope(imports.reader, HR) as conn:
        assert [doc.version for doc in await documents(conn, family)] == [1]
    assert await submit(imports.intake, HR, revision, 1, content) == queued
    worker = Worker(imports.worker, WorkerSettings(worker_parser="text", worker_embeddings=False))
    assert await worker.once()
    assert await seed(imports.worker) == 0
    assert not await worker.once()
    async with read_scope(imports.reader, HR) as conn:
        assert [doc.id for doc in await documents(conn, family)] == [queued.document_id]
    async with read_scope(imports.reader, HR, history=True) as conn:
        assert [doc.version for doc in await documents(conn, family)] == [2, 1]
    async with read_scope(imports.reader, Persona.MANAGER, history=True) as conn:
        assert not await documents(conn, family)


async def test_resubmission_is_idempotent_only_for_an_identical_request(
    imports: ImportDatabase,
) -> None:
    request = request_for()
    results = await asyncio.gather(
        *(submit(imports.intake, HR, request, 1, FILE) for _ in range(4))
    )
    job = results[0]
    assert all(r == job for r in results)
    assert job.version == 1 and job.state == JobState.QUEUED and job.progress == 0
    with pytest.raises(Conflict, match="new request ID"):
        await submit(imports.intake, HR, request, 1, FILE + b" Changed.")
    with pytest.raises(Conflict, match="already exists"):
        await submit(imports.intake, HR, request_for(), 1, FILE)
    async with imports.worker.connect() as conn:
        for table in ("policy_families", "documents", "document_files", "ingestion_jobs"):
            assert await conn.scalar(text(f"SELECT count(*) FROM {table}")) == 1


async def test_parallel_revisions_inherit_the_restricted_audience(imports: ImportDatabase) -> None:
    await submit(imports.intake, HR, request_for(audience=HR), 1, FILE)
    jobs = await asyncio.gather(
        *(
            submit(imports.intake, HR, request_for(new=False), 1, FILE + str(i).encode())
            for i in range(6)
        )
    )
    assert sorted(job.version for job in jobs) == list(range(2, 8))
    assert all(j.min_role == HR and j.title == "Loan equipment" for j in jobs)


async def test_intake_has_narrow_draft_grants_and_no_published_content(
    imports: ImportDatabase,
) -> None:
    for role in (Persona.EMPLOYEE, Persona.MANAGER):
        with pytest.raises(PermissionError):
            await submit(imports.intake, role, request_for(), 1, FILE)
    job = await submit(imports.intake, HR, request_for(), 1, FILE)
    async with intake_scope(imports.intake, HR) as conn:
        assert await status(conn, job.document_id) == job
    async with imports.intake.begin() as conn:
        assert await status(conn, job.document_id) is None
        await conn.execute(text("SELECT set_config('app.persona','hr_security',true)"))
        assert await status(conn, job.document_id) is None
    for sql in (
        "SELECT content FROM document_files",
        "SELECT lease_token FROM ingestion_jobs",
        "UPDATE documents SET status='active'",
        "UPDATE policy_families SET family_key=family_key",
        "UPDATE ingestion_jobs SET progress=20",
        "SELECT * FROM embedding_cache",
    ):
        with pytest.raises(DBAPIError) as error:
            async with intake_scope(imports.intake, HR) as conn:
                await conn.exec_driver_sql(sql)
        assert getattr(error.value.orig, "sqlstate", None) == "42501"
    for role in Persona:
        async with read_scope(imports.reader, role, history=True) as conn:
            assert await conn.scalar(text("SELECT count(*) FROM documents")) == 0
            assert await conn.scalar(text("SELECT count(*) FROM document_files")) == 0
    with pytest.raises(DBAPIError) as error:
        async with imports.reader.begin() as conn:
            await conn.exec_driver_sql("SELECT id FROM ingestion_jobs")
    assert getattr(error.value.orig, "sqlstate", None) == "42501"


async def test_invalid_requests_do_not_leave_dangling_drafts(imports: ImportDatabase) -> None:
    with pytest.raises(Conflict, match="existing policy"):
        await submit(imports.intake, HR, request_for(new=False), 1, FILE)
    with pytest.raises(InvalidUpload, match="Future"):
        await submit(
            imports.intake,
            HR,
            request_for().model_copy(update={"effective_from": date.max}),
            1,
            FILE,
        )
    with pytest.raises(DBAPIError):
        await submit(imports.intake, HR, request_for(), 0, FILE)
    async with imports.worker.connect() as conn:
        assert await conn.scalar(text("SELECT count(*) FROM policy_families")) == 0


async def current_job(db: ImportDatabase, document: UUID) -> ImportStatus:
    async with intake_scope(db.intake, HR) as conn:
        result = await status(conn, document)
        assert result
        return result


async def take(db: ImportDatabase) -> Lease:
    lease = await claim(db.worker)
    assert lease
    return lease


async def expire(db: ImportDatabase, lease: Lease) -> None:
    async with db.worker.begin() as conn:
        await conn.execute(
            text("""
            UPDATE ingestion_jobs SET lease_expires_at=clock_timestamp()-interval '1 second'
            WHERE id=:id AND lease_token=:token
        """),
            {"id": lease.id, "token": lease.token},
        )


async def complete(db: ImportDatabase, lease: Lease) -> JobState:
    file = await source(db.worker, lease)
    return await finish(db.worker, lease, file.edition, parse_markdown(file.content))


async def test_locking_competition_and_late_import(imports: ImportDatabase) -> None:
    first = await submit(imports.intake, HR, request_for(), 1, FILE)
    assert await complete(imports, await take(imports)) == JobState.SUCCEEDED
    second = await submit(imports.intake, HR, request_for(new=False), 1, FILE + b" v2")
    third = await submit(imports.intake, HR, request_for(new=False), 1, FILE + b" v3")
    async with imports.worker.begin() as conn:
        await conn.execute(
            text("SELECT 1 FROM ingestion_jobs WHERE id=:id FOR UPDATE"), {"id": second.id}
        )
        v3 = await take(imports)
        assert v3.document_id == third.document_id
        assert await claim(imports.worker) is None
    v2 = await take(imports)
    # A search already in progress sees its original version throughout the transaction.
    async with read_scope(imports.reader, Persona.EMPLOYEE) as conn:
        assert await conn.scalar(text("SELECT id FROM documents")) == first.document_id
        assert await complete(imports, v3) == JobState.SUCCEEDED
        assert await conn.scalar(text("SELECT content FROM document_files")) == FILE
    assert await complete(imports, v2) == JobState.OBSOLETE
    async with read_scope(imports.reader, Persona.EMPLOYEE) as conn:
        assert await conn.scalar(text("SELECT content FROM document_files")) == FILE + b" v3"
        assert await conn.scalar(text("SELECT count(*) FROM sections")) == 1
    async with read_scope(imports.reader, Persona.EMPLOYEE, history=True) as conn:
        assert (
            await conn.scalars(text("SELECT version FROM documents ORDER BY version"))
        ).all() == [1, 3]
    assert (await current_job(imports, second.document_id)).state == JobState.OBSOLETE


async def test_expiry_revokes_every_write_even_before_takeover(imports: ImportDatabase) -> None:
    job = await submit(imports.intake, HR, request_for(), 1, FILE)
    a = await take(imports)
    data = await source(imports.worker, a)
    assert data.content == FILE and data.pages == 1
    await renew(imports.worker, a, 180, stage=Stage.EMBEDDING, progress=35)
    await renew(imports.worker, a, 180)
    assert (await current_job(imports, job.document_id)).progress == 35
    await expire(imports, a)
    with pytest.raises(LeaseLost):
        await renew(imports.worker, a, 180, progress=75)
    with pytest.raises(LeaseLost):
        await finish(imports.worker, a, data.edition, parse_markdown(FILE))
    b = await take(imports)
    assert b.id == a.id and b.token != a.token and b.attempt == 2
    with pytest.raises(LeaseLost):
        await fail(imports.worker, a, Problem.PROVIDER, retry=False)
    with pytest.raises(LeaseLost):
        await finish(imports.worker, a, data.edition, parse_markdown(FILE))
    assert await complete(imports, b) == JobState.SUCCEEDED
    row = await current_job(imports, job.document_id)
    assert row.attempts == 2 and row.progress == 100
    with pytest.raises(LeaseLost):
        await fail(imports.worker, b, Problem.WRITE, retry=True)


async def test_crash_on_final_attempt_is_reaped_without_an_extra_claim(
    imports: ImportDatabase,
) -> None:
    job = await submit(imports.intake, HR, request_for(), 1, FILE)
    for expected in [1, 2, 3]:
        lease = await take(imports)
        assert lease.attempt == expected
        await expire(imports, lease)
    assert await claim(imports.worker) is None
    exhausted = await current_job(imports, job.document_id)
    assert exhausted.state == JobState.FAILED
    assert exhausted.problem == Problem.EXPIRED and exhausted.attempts == 3


async def test_a_retriable_failure_observes_backoff_and_the_attempt_limit(
    imports: ImportDatabase,
) -> None:
    job = await submit(imports.intake, HR, request_for(), 1, FILE)
    for expected in [1, 2, 3]:
        lease = await take(imports)
        assert lease.attempt == expected
        result = await fail(imports.worker, lease, Problem.PROVIDER, retry=True)
        assert await claim(imports.worker) is None
        row = await current_job(imports, job.document_id)
        assert row.problem == Problem.PROVIDER
        if expected < 3:
            assert result == JobState.QUEUED and row.next_attempt_at
            assert (row.next_attempt_at - row.updated_at).total_seconds() == pytest.approx(
                5 * 2 ** (expected - 1), abs=0.1
            )
            async with imports.worker.begin() as conn:
                await conn.exec_driver_sql(
                    "UPDATE ingestion_jobs SET next_attempt_at=clock_timestamp()"
                )
        else:
            assert result == JobState.FAILED and not row.next_attempt_at


async def test_publication_rolls_back_sections_and_status_on_missing_vectors(
    imports: ImportDatabase,
) -> None:
    original = await submit(imports.intake, HR, request_for(), 1, FILE)
    assert await complete(imports, await take(imports)) == JobState.SUCCEEDED
    draft = await submit(
        imports.intake, HR, request_for(new=False, embeddings=True), 1, FILE + b" Revise."
    )
    lease = await take(imports)
    with pytest.raises(ValueError, match="Missing embeddings"):
        await complete(imports, lease)
    assert await fail(imports.worker, lease, Problem.WRITE, retry=False) == JobState.FAILED
    async with imports.worker.begin() as conn:
        assert await conn.scalar(text("SELECT count(*) FROM sections")) == 1
        assert (
            await conn.scalar(text("SELECT id FROM documents WHERE status='draft'"))
            == draft.document_id
        )
    async with read_scope(imports.reader, Persona.EMPLOYEE, history=True) as conn:
        assert (await conn.scalars(text("SELECT id FROM documents"))).all() == [
            original.document_id
        ]


async def test_effective_date_cannot_move_back_under_concurrent_publication(
    imports: ImportDatabase,
) -> None:
    later = request_for().model_copy(update={"effective_from": date(2026, 1, 7)})
    await submit(imports.intake, HR, later, 1, FILE)
    await submit(imports.intake, HR, request_for(new=False), 1, FILE + b" Revise.")
    assert await complete(imports, await take(imports)) == JobState.SUCCEEDED
    assert await complete(imports, await take(imports)) == JobState.OBSOLETE
    with pytest.raises(Conflict, match="predate"):
        await submit(imports.intake, HR, request_for(new=False), 1, FILE)


class CountEmbeddings:
    def __init__(self) -> None:
        self.batches: list[list[str]] = []

    async def embed(self, batch: Sequence[EmbeddingInput]) -> list[Vector]:
        self.batches.append([item.text for item in batch])
        return [(1.0,) + (0.0,) * (DIMENSIONS - 1) for item in batch]


async def test_cached_batch_survives_a_restart_and_reuses_unchanged_sections(
    imports: ImportDatabase,
) -> None:
    provider = CountEmbeddings()
    first = FILE + b"\n\n" + b"\n\n".join(f"Item {i}".encode() for i in range(24)) + b"\n\nItem 5"
    await submit(imports.intake, HR, request_for(embeddings=True), 1, first)
    lease = await take(imports)
    file = await source(imports.worker, lease)
    parsed = parse_markdown(file.content)
    inputs = passage_inputs(file.edition, parsed)
    vectors = await index(imports.worker, lease, 180, provider, inputs)
    assert [len(batch) for batch in provider.batches] == [24, 1]
    await expire(imports, lease)
    with pytest.raises(LeaseLost):
        await remember(imports.worker, lease, vectors)
    second = await take(imports)
    recovered = await index(imports.worker, second, 180, provider, inputs)
    assert vectors == recovered and len(provider.batches) == 2
    await finish(imports.worker, second, file.edition, parsed, recovered)
    status = await current_job(imports, lease.document_id)
    assert status.vector_count == 26
    await submit(
        imports.intake,
        HR,
        request_for(new=False, embeddings=True),
        1,
        first.replace(b"Friday", b"Monday"),
    )
    new = await take(imports)
    revised = await source(imports.worker, new)
    current = parse_markdown(revised.content)
    changed = passage_inputs(revised.edition, current)
    result = await index(imports.worker, new, 180, provider, changed)
    assert [len(batch) for batch in provider.batches] == [24, 1, 1]
    assert "Monday" in provider.batches[-1][0]
    assert await finish(imports.worker, new, revised.edition, current, result) == JobState.SUCCEEDED
    async with read_scope(imports.reader, Persona.EMPLOYEE) as conn:
        assert await conn.scalar(text("SELECT count(*) FROM passage_vectors")) == 26


async def test_heartbeat_cancels_pending_work_on_lease_loss() -> None:
    cancelled = asyncio.Event()
    calls = 0

    async def slow() -> None:
        try:
            await asyncio.Event().wait()
        finally:
            cancelled.set()

    async def pulse() -> None:
        nonlocal calls
        calls += 1
        if calls == 3:
            raise LeaseLost

    with pytest.raises(LeaseLost):
        async with asyncio.timeout(2):
            await with_heartbeat(slow(), pulse, 0.01)
    assert cancelled.is_set() and calls == 3


async def test_worker_closes_connections_while_waiting_for_embeddings(
    imports: ImportDatabase,
) -> None:
    busy = asyncio.Event()
    release = asyncio.Event()

    class Paused(CountEmbeddings):
        async def embed(self, batch: Sequence[EmbeddingInput]) -> list[Vector]:
            busy.set()
            await release.wait()
            return await super().embed(batch)

    initial = await submit(imports.intake, HR, request_for(embeddings=True), 1, FILE)
    model = Paused()
    running = Worker(imports.worker, WorkerSettings(worker_embeddings=True), model)
    async with asyncio.timeout(15):
        job = asyncio.create_task(running.once())
        try:
            await busy.wait()
            assert (await current_job(imports, initial.document_id)).stage == Stage.EMBEDDING
            async with (
                imports.worker.connect(),
                imports.worker.connect(),
                imports.worker.connect(),
                imports.worker.connect(),
            ):
                # All four connections are available while the external call is in progress.
                assert not job.done()
            latest = await submit(
                imports.intake, HR, request_for(new=False), 1, FILE + b" Revised."
            )
            assert await running.once()
            assert (await current_job(imports, latest.document_id)).state == JobState.SUCCEEDED
        finally:
            release.set()
            await job
    assert (await current_job(imports, initial.document_id)).state == JobState.OBSOLETE
    assert len(model.batches) == 1 and not await running.once()


async def test_worker_uses_safe_failure_messages(imports: ImportDatabase) -> None:
    class Unavailable:
        async def embed(self, batch: Sequence[EmbeddingInput]) -> list[Vector]:
            raise ProviderUnavailable(503)

    disabled = await submit(imports.intake, HR, request_for(embeddings=True), 1, FILE)
    worker = Worker(imports.worker, WorkerSettings(worker_embeddings=False), Unavailable())
    await worker.once()
    row = await current_job(imports, disabled.document_id)
    assert row.problem == Problem.DISABLED and row.state == JobState.FAILED
    bad = await submit(imports.intake, HR, request_for(new=False), 1, b"# Empty policy")
    await worker.once()
    row = await current_job(imports, bad.document_id)
    assert row.problem == Problem.INVALID and row.state == JobState.FAILED
    pending = await submit(imports.intake, HR, request_for(new=False, embeddings=True), 1, FILE)
    await Worker(imports.worker, WorkerSettings(worker_embeddings=True), Unavailable()).once()
    row = await current_job(imports, pending.document_id)
    assert row.problem == Problem.PROVIDER and row.state == JobState.QUEUED


async def test_worker_readiness_requires_a_successful_poll_and_expires(
    imports: ImportDatabase, tmp_path: Path
) -> None:
    settings = WorkerSettings(worker_embeddings=False)
    beat = Heartbeat(tmp_path / "ready")
    assert not beat.healthy()
    with pytest.raises(DBAPIError):
        await Worker(imports.reader, settings, heartbeat=beat).once()
    assert not beat.healthy()
    worker = Worker(imports.worker, settings, heartbeat=beat)
    assert not await worker.once()
    stamp = beat.path.stat().st_mtime
    assert beat.healthy(now=stamp + 60)
    assert not beat.healthy(now=stamp + 91)
    assert not beat.healthy(now=stamp - 1)
    assert beat.path.read_bytes() == b""


async def test_unavailable_health_file_never_stops_publication(
    imports: ImportDatabase, tmp_path: Path
) -> None:
    broken = Heartbeat(tmp_path / "missing" / "worker.ready")
    worker = Worker(imports.worker, WorkerSettings(worker_embeddings=False), heartbeat=broken)
    job = await submit(imports.intake, HR, request_for(), 1, FILE)
    assert await worker.once()
    assert not broken.healthy()
    assert (await current_job(imports, job.document_id)).state == JobState.SUCCEEDED
