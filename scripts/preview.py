"""Preview the static build under the same prefix as GitHub Pages."""

import os
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import urlsplit

OUTPUT = Path(__file__).resolve().parents[1] / "apps/web/out"
PREFIX = os.environ.get("CITEVAULT_BASE_PATH", "").rstrip("/")


class PreviewServer(ThreadingHTTPServer):
    # Each Playwright browser opens several sockets for the initial Next.js chunks.
    request_queue_size = 128


class Handler(SimpleHTTPRequestHandler):
    def guess_type(self, path: str | os.PathLike[str]) -> str:
        if str(path).endswith(".mjs"):
            return "text/javascript"
        return super().guess_type(path)

    def translate_path(self, path: str) -> str:
        value = urlsplit(path).path
        if PREFIX and not value.startswith(PREFIX + "/"):
            return str(OUTPUT / "404-not-found")
        result = Path(super().translate_path(value[len(PREFIX) :])).resolve()
        return str(result if result.is_relative_to(OUTPUT) else OUTPUT / "404-not-found")

    def list_directory(self, path: str | os.PathLike[str]) -> None:
        self.send_error(404)


if __name__ == "__main__":
    if not (OUTPUT / "index.html").is_file():
        raise SystemExit("Build the replay before starting the preview")
    # Keep the working directory outside out/ so Next.js can replace it on Windows.
    PreviewServer(
        ("127.0.0.1", int(os.environ.get("PREVIEW_PORT", "4173"))),
        partial(Handler, directory=str(OUTPUT)),
    ).serve_forever()
