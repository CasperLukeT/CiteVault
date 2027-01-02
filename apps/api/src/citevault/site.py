"""Audit the deployable static files after Next.js has finished copying public assets."""

import hashlib
import json
import os
import re
from collections.abc import Mapping, Sequence
from pathlib import Path

from dotenv import dotenv_values

from citevault.core.config import ROOT
from citevault.domain.policy import Persona
from citevault.seed import editions, source

WEB = ROOT / "apps" / "web"
KEYS = (
    "POSTGRES_PASSWORD",
    "CITEVAULT_APP_PASSWORD",
    "CITEVAULT_OWNER_PASSWORD",
    "CITEVAULT_WORKER_PASSWORD",
    "CITEVAULT_INTAKE_PASSWORD",
    "CITEVAULT_AUDIT_PASSWORD",
    "CITEVAULT_SESSION_SECRET",
    "CITEVAULT_GEMINI_API_KEY",
)
_PAGES = {"index.html", "watch/index.html", "404.html", "404/index.html", "_not-found/index.html"}
TOUR_ASSETS = ("cover.webp", "share.png", "claim.png", "walkthrough.mp4", "walkthrough.webm")
_FRAMEWORK = re.compile(
    r"(?:_next/static/[\w./-]+\.(?:js|css|woff2|svg)"
    r"|(?:(?:_not-found|watch)/)?(?:__next\.[\w./-]+|index)\.txt|icon\.svg)"
)
_PRIVATE = re.compile(
    rb"AIza[A-Za-z0-9_-]{33,}|github_pat_[A-Za-z0-9_]{25,}|gh[pousr]_[A-Za-z0-9]{25,}"
    rb"|-{5}BEGIN (?:[A-Z0-9]+ )*PRIVATE KEY-{5}"
    rb"|CITEVAULT_(?:[A-Z_]*PASSWORD|SESSION_SECRET|GEMINI_API_KEY)"
)


def credentials() -> list[bytes]:
    local = dotenv_values(ROOT / ".env", interpolate=False)
    return [value.encode() for key in KEYS for value in (os.getenv(key), local.get(key)) if value]


def claim_files(root: Path) -> dict[str, bytes]:
    directory = root / "data/claims/editions"
    index = (directory / "index.json").read_bytes()
    files = {"claims/index.json": index}
    for issue in json.loads(index):
        name = issue["file"]
        if not re.fullmatch(r"[a-z0-9-]+\.pdf", name) or "claims/" + name in files:
            raise ValueError("Invalid manual filename")
        data = (directory / name).read_bytes()
        if hashlib.sha256(data).hexdigest() != issue["sha256"]:
            raise ValueError("Published manual differs from the indexed PDF")
        files["claims/" + name] = data
    return files


def inputs() -> dict[str, bytes]:
    expected = {
        f"demo/{doc.document_id}.{doc.source_type.suffix}": source(doc) for doc in editions()
    }
    for role in Persona:
        name = f"demo/{role.value}.json"
        expected[name] = (WEB / "public" / name).read_bytes()
    for name in ("pdfjs/LICENSE.txt", "pdfjs/pdf.worker.min.mjs"):
        expected[name] = (WEB / "public" / name).read_bytes()
    expected["study.json"] = (ROOT / "data/eval/study.json").read_bytes()
    expected["follow-up.json"] = (ROOT / "data/eval/transfer/reader.json").read_bytes()
    expected["scale.json"] = (ROOT / "data/eval/scale/reader.json").read_bytes()
    for asset in TOUR_ASSETS:
        expected["watch/" + asset] = (ROOT / "docs/walkthrough" / asset).read_bytes()
    expected.update(claim_files(ROOT))
    return expected


def audit(
    directory: Path, expected: Mapping[str, bytes], secrets: Sequence[bytes]
) -> dict[str, str]:
    if directory.is_symlink() or not directory.is_dir():
        raise ValueError("Expected a local static build directory.")
    hashes = {}
    for path in sorted(directory.rglob("*")):
        if path.is_symlink():
            raise ValueError("The public site cannot contain symbolic links.")
        if path.is_dir():
            continue
        name = path.relative_to(directory).as_posix()
        if name == "build.json":
            continue  # replaced with the verified inventory below
        if not path.is_file() or (
            name not in expected and name not in _PAGES and not _FRAMEWORK.fullmatch(name)
        ):
            raise ValueError("Unexpected public file. Check the build and public directory.")
        data = path.read_bytes()
        if _PRIVATE.search(data) or any(token and token in data for token in secrets):
            raise ValueError("Possible credential in the public build. Publication stopped.")
        if name in expected and data != expected[name]:
            raise ValueError(f"Public asset differs from the verified input at {name}")
        if name in _PAGES and b'http-equiv="Content-Security-Policy"' not in data:
            raise ValueError("Static page is missing its content security policy.")
        if name == "watch/index.html" and b"media-src 'self';" not in data:
            raise ValueError("The walkthrough must load media from this site only.")
        hashes[name] = hashlib.sha256(data).hexdigest()
    if (_PAGES | set(expected)) - hashes.keys():
        raise ValueError("Incomplete site. A page, recording, study or source is missing.")
    return hashes


def main() -> None:
    directory = WEB / "out"
    files = audit(directory, inputs(), credentials())
    revision = os.getenv("GITHUB_SHA")
    if revision is not None and not re.fullmatch(r"[a-f0-9]{40}", revision):
        raise ValueError("Invalid source revision.")
    inventory = {"commit": revision, "sha256": files}
    (directory / "build.json").write_text(
        json.dumps(inventory, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n"
    )
    print(f"Checked {len(files)} public files and wrote build.json.")


if __name__ == "__main__":
    main()
