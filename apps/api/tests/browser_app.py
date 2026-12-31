"""Local Playwright server with a real, temporary library and a keyless worker."""

import argparse
import asyncio
import sys
from contextlib import suppress

import uvicorn
from isolated import isolated

from citevault.core.config import AppSettings, WorkerSettings
from citevault.main import create_app
from citevault.seed import seed
from citevault.worker.runner import Worker


class ManagedServer(uvicorn.Server):
    """Wait for the Playwright parent to close its pipe, including on Windows."""

    async def close_on_eof(self) -> None:
        await asyncio.to_thread(sys.stdin.buffer.readline)
        self.should_exit = True

    async def main_loop(self) -> None:
        # Uvicorn enters the serving loop only after binding the socket.
        print("CiteVault test library ready", flush=True)
        monitor = asyncio.create_task(self.close_on_eof())
        try:
            await super().main_loop()
        finally:
            monitor.cancel()
            with suppress(asyncio.CancelledError):
                await monitor


async def run(port: int, *, managed: bool = False) -> None:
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
        server_type = ManagedServer if managed else uvicorn.Server
        server = server_type(uvicorn.Config(app, host="127.0.0.1", port=port, access_log=False))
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
    parser.add_argument("--managed", action="store_true")
    args = parser.parse_args()
    try:
        asyncio.run(run(args.port, managed=args.managed))
    except KeyboardInterrupt:
        pass
