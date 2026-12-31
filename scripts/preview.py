"""Serve the local replay under the Pages prefix, including seekable video."""

import mimetypes
import os
from pathlib import Path

import uvicorn
from starlette.applications import Starlette
from starlette.routing import Mount
from starlette.staticfiles import StaticFiles

OUTPUT = Path(__file__).resolve().parents[1] / "apps/web/out"
PREFIX = os.environ.get("CITEVAULT_BASE_PATH", "").rstrip("/")


def main() -> None:
    if not (OUTPUT / "index.html").is_file():
        raise SystemExit("Build the replay before starting the preview")
    for suffix, mime in {
        ".mjs": "text/javascript",
        ".webp": "image/webp",
        ".mp4": "video/mp4",
        ".webm": "video/webm",
    }.items():
        mimetypes.add_type(mime, suffix)
    # FileResponse handles byte ranges for chapter jumps. Serve only the export,
    # never the project directory or any of the application's API routes.
    files = StaticFiles(directory=OUTPUT, html=True)
    site = Starlette(routes=[Mount(PREFIX or "/", app=files)])
    uvicorn.run(
        site,
        host="127.0.0.1",
        port=int(os.environ.get("PREVIEW_PORT", "4173")),
        # Seeking cancels byte-range requests. The Windows proactor reports
        # resets from those closed sockets as unhandled shutdown errors.
        loop="asyncio:SelectorEventLoop" if os.name == "nt" else "auto",
        access_log=False,
        proxy_headers=False,
    )


if __name__ == "__main__":
    main()
