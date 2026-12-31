"""A short-lived parser process with a clean environment and a wall-clock deadline."""

import asyncio
import os
import sys
import tempfile
from contextlib import suppress
from typing import Literal

from pydantic import TypeAdapter, ValidationError

from citevault.core.config import ROOT
from citevault.domain.evidence import ParsedFile
from citevault.domain.ingestion import MAX_BYTES, MAX_MARKDOWN, MAX_PAGES, InvalidUpload
from citevault.domain.policy import SourceType
from citevault.worker.models import ARTIFACTS

_RESULT = TypeAdapter(ParsedFile)
type Operation = Literal["inspect", "extract", "docling"]


def child_environment(directory: str) -> dict[str, str]:
    base = {
        k: os.environ[k]
        for k in ("SYSTEMROOT", "WINDIR", "SYSTEMDRIVE", "COMSPEC", "LANG", "LC_ALL", "PATH")
        if k in os.environ
    }
    return {
        **base,
        "TMPDIR": directory,
        "TEMP": directory,
        "TMP": directory,
        "HOME": directory,
        "USERPROFILE": directory,
        "HF_HOME": directory,
        "HF_HUB_OFFLINE": "1",
        "TRANSFORMERS_OFFLINE": "1",
        "HF_HUB_DISABLE_TELEMETRY": "1",
        "DO_NOT_TRACK": "1",
        "TOKENIZERS_PARALLELISM": "false",
        "OMP_NUM_THREADS": "2",
        "OPENBLAS_NUM_THREADS": "1",
        "MKL_NUM_THREADS": "2",
        "CITEVAULT_ROOT": str(ROOT),
        "CITEVAULT_MODEL_DIR": str(ARTIFACTS.parent),
    }


async def _execute(operation: Operation, kind: SourceType, content: bytes, seconds: float) -> bytes:
    limit = MAX_MARKDOWN if kind == SourceType.MARKDOWN else MAX_BYTES
    if not 0 < len(content) <= limit:
        raise InvalidUpload("Empty or oversized file.")
    with tempfile.TemporaryDirectory(prefix="citevault-") as directory:
        process = await asyncio.create_subprocess_exec(
            sys.executable,
            "-I",
            "-m",
            "citevault.worker.sandbox",
            operation,
            kind.value,
            cwd=directory,
            env=child_environment(directory),
            stdin=asyncio.subprocess.PIPE,
            stdout=asyncio.subprocess.PIPE,
            stderr=asyncio.subprocess.DEVNULL,
        )
        try:
            async with asyncio.timeout(seconds):
                result, _ = await process.communicate(content)
        finally:
            if process.returncode is None:
                with suppress(ProcessLookupError):
                    process.kill()
                await process.wait()
        if process.returncode or not result or len(result) > 8 * 1024 * 1024:
            raise InvalidUpload("The file could not be read as a supported text document.")
        return result


async def inspect_upload(kind: SourceType, content: bytes, seconds: float = 12) -> int:
    raw = await _execute("inspect", kind, content, seconds)
    if len(raw) > 2 or not raw.isdigit() or not 1 <= int(raw) <= MAX_PAGES:
        raise InvalidUpload("Unexpected page count.")
    return int(raw)


async def extract(
    kind: SourceType, content: bytes, seconds: float, *, docling: bool = False
) -> ParsedFile:
    operation: Operation = "docling" if docling and kind == SourceType.PDF else "extract"
    raw = await _execute(operation, kind, content, seconds)
    try:
        return _RESULT.validate_json(raw)
    except ValidationError:
        raise InvalidUpload("Unexpected extraction result.") from None
