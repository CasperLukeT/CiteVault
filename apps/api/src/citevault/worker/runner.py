"""Lease one job at a time. Never hold a PostgreSQL connection while waiting on a parser or model."""

import argparse
import asyncio
from collections.abc import Awaitable, Callable
from contextlib import AsyncExitStack
from dataclasses import dataclass
from importlib.util import find_spec
from pathlib import Path

import structlog
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.jobs import claim, fail, finish, renew, source
from citevault.adapters.db.session import engine_for
from citevault.adapters.db.vectors import passage_inputs
from citevault.adapters.llm.gemini import ProviderUnavailable, open_gemini
from citevault.core.config import GeminiSettings, WorkerSettings
from citevault.domain.embedding import Embedder, Vector
from citevault.domain.evidence import Edition, ParsedFile
from citevault.domain.ingestion import InvalidUpload, JobState, Lease, LeaseLost, Problem, Stage
from citevault.worker.health import Heartbeat
from citevault.worker.indexing import index
from citevault.worker.models import installed
from citevault.worker.process import extract

log = structlog.get_logger(__name__)


@dataclass(frozen=True)
class Ready:
    edition: Edition
    parsed: ParsedFile
    vectors: dict[str, Vector] | None


async def with_heartbeat[T](
    operation: Awaitable[T], pulse: Callable[[], Awaitable[None]], every: float
) -> T:
    async def monitor() -> None:
        while True:
            await asyncio.sleep(every)
            await pulse()

    work = asyncio.ensure_future(operation)
    watch = asyncio.create_task(monitor())
    try:
        done, _ = await asyncio.wait((watch, work), return_when=asyncio.FIRST_COMPLETED)
        if watch in done:
            watch.result()
            raise LeaseLost
        return work.result()
    finally:
        watch.cancel()
        work.cancel()
        await asyncio.gather(watch, work, return_exceptions=True)


class Worker:
    def __init__(
        self,
        engine: AsyncEngine,
        settings: WorkerSettings,
        provider: Embedder | None = None,
        *,
        heartbeat: Heartbeat | None = None,
    ) -> None:
        self.engine = engine
        self.settings = settings
        self.seconds = settings.lease_seconds
        self.provider = provider if settings.worker_embeddings else None
        self.heartbeat = heartbeat

    async def _healthy(self) -> None:
        if self.heartbeat is not None:
            try:
                await self.heartbeat.pulse()
            except OSError:
                # Reporting must never change ownership or publication of a job.
                log.warning("worker_heartbeat_unavailable")

    async def _prepare(self, lease: Lease) -> Ready:
        file = await source(self.engine, lease)
        parsed = await extract(
            file.edition.source_type,
            file.content,
            self.settings.parse_timeout,
            docling=self.settings.worker_parser == "docling",
        )
        if file.pages != parsed.pages:
            raise InvalidUpload("Unexpected page count.")
        vectors = None
        if lease.embed_requested:
            if self.provider is None:
                raise RuntimeError("No embedding provider")
            items = passage_inputs(file.edition, parsed)
            vectors = await index(self.engine, lease, self.seconds, self.provider, items)
        return Ready(file.edition, parsed, vectors)

    async def _run(self, lease: Lease) -> JobState:
        async def extend() -> None:
            await renew(self.engine, lease, self.seconds)
            await self._healthy()

        if lease.embed_requested and not self.provider:
            return await fail(self.engine, lease, Problem.DISABLED, retry=False)
        try:
            result = await with_heartbeat(
                self._prepare(lease),
                extend,
                self.seconds / 4,
            )
            # No heartbeat competes for our job lock while publishing. A final deadline
            # check rolls everything back if this transaction outlives the fresh lease.
            await renew(self.engine, lease, self.seconds, stage=Stage.PUBLISHING, progress=90)
            return await finish(self.engine, lease, result.edition, result.parsed, result.vectors)
        except LeaseLost:
            raise
        except InvalidUpload:
            return await fail(self.engine, lease, Problem.INVALID, retry=False)
        except TimeoutError:
            return await fail(self.engine, lease, Problem.TIMEOUT, retry=True)
        except ProviderUnavailable:
            return await fail(self.engine, lease, Problem.PROVIDER, retry=True)
        except SQLAlchemyError:
            return await fail(self.engine, lease, Problem.WRITE, retry=True)
        except Exception as error:
            log.error("unexpected_worker_error", job=str(lease.id), category=type(error).__name__)
            return await fail(self.engine, lease, Problem.INTERNAL, retry=True)

    async def once(self) -> bool:
        lease = await claim(self.engine, self.seconds)
        await self._healthy()
        if lease is None:
            return False
        try:
            result = await self._run(lease)
            log.info("import_attempt", job=str(lease.id), attempt=lease.attempt, state=result.value)
        except LeaseLost:
            log.warning("import_lease_lost", job=str(lease.id), attempt=lease.attempt)
        return True

    async def serve(self) -> None:
        while True:
            try:
                if await self.once():
                    continue
            except (OSError, SQLAlchemyError, TimeoutError) as error:
                log.warning("import_database_unavailable", category=type(error).__name__)
            await asyncio.sleep(self.settings.poll_seconds)


async def main(once: bool, heartbeat: Path | None = None) -> None:
    settings = WorkerSettings()
    if settings.worker_parser == "docling" and (
        find_spec("docling") is None or not await asyncio.to_thread(installed)
    ):
        raise SystemExit("Install the optional worker dependencies and run make worker-models.")
    async with AsyncExitStack() as stack:
        engine = engine_for(settings, pool_size=2)
        stack.push_async_callback(engine.dispose)
        provider = None
        if settings.worker_embeddings:
            provider = await stack.enter_async_context(open_gemini(GeminiSettings()))
        worker = Worker(
            engine, settings, provider, heartbeat=Heartbeat(heartbeat) if heartbeat else None
        )
        log.info(
            "worker_started", parser=settings.worker_parser, embeddings=settings.worker_embeddings
        )
        if once:
            await worker.once()
        else:
            await worker.serve()


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--once", action="store_true", help="Process at most one ready job and exit"
    )
    parser.add_argument(
        "--heartbeat", type=Path, help="Touch this local file after successful queue operations."
    )
    args = parser.parse_args()
    try:
        asyncio.run(main(args.once, args.heartbeat))
    except KeyboardInterrupt:
        pass
