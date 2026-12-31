"""Local Playwright server with a real, temporary library and a keyless worker."""

import argparse
import asyncio
from contextlib import suppress

import uvicorn
from isolated import isolated

from citevault.core.config import AppSettings, WorkerSettings
from citevault.main import create_app
from citevault.seed import seed
from citevault.worker.runner import Worker


async def run(port: int) -> None:
    async with isolated() as db:
        await seed(db.worker)
        app = create_app(
            AppSettings(allow_upload=True, enable_live=False, worker_embeddings=False),
            build_engine=db.for_api,
        )
        runner = Worker(
            db.worker,
            WorkerSettings(worker_embeddings=False, poll_seconds=0.25, worker_parser="text"),
        )
        server = uvicorn.Server(uvicorn.Config(app, host="127.0.0.1", port=port, access_log=False))
        task = asyncio.create_task(runner.serve())
        try:
            await server.serve()
        finally:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8000)
    try:
        asyncio.run(run(parser.parse_args().port))
    except KeyboardInterrupt:
        pass
