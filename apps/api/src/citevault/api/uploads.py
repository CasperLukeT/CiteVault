"""Authorize before reading the form. Bound the raw body even without Content-Length."""

import asyncio
from collections.abc import AsyncGenerator
from uuid import UUID

from fastapi import FastAPI, HTTPException, Request
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncEngine
from starlette.datastructures import UploadFile
from starlette.formparsers import MultiPartException, MultiPartParser

from citevault.adapters.db.intake import intake_scope, recent, status, submit
from citevault.api.consent import is_local, require_opt_in
from citevault.domain.ingestion import (
    MAX_BYTES,
    MAX_MARKDOWN,
    Conflict,
    ImportStatus,
    InvalidUpload,
    Submission,
)
from citevault.domain.policy import Persona, SourceType
from citevault.worker.process import inspect_upload

_MAX_BODY = MAX_BYTES + 32768
_BODY_ERROR = "Submit one policy file and valid policy metadata."
_MISSING = "Import not found."

# Manual parsing prevents FastAPI from buffering a multipart request before authorization.
UPLOAD_CONTRACT = {
    "requestBody": {
        "required": True,
        "content": {
            "multipart/form-data": {
                "schema": {
                    "type": "object",
                    "required": ["metadata", "file"],
                    "properties": {
                        "metadata": {"$ref": "#/components/schemas/Submission"},
                        "file": {"type": "string", "format": "binary"},
                    },
                },
                "encoding": {"metadata": {"contentType": "application/json"}},
            }
        },
    },
}


def register_contract(app: FastAPI) -> None:
    schema = Submission.model_json_schema(ref_template="#/components/schemas/{model}")
    components = app.openapi()["components"]["schemas"]
    for name, value in schema.pop("$defs", {}).items():
        components.setdefault(name, value)
    components["Submission"] = schema


async def _limited_body(request: Request) -> AsyncGenerator[bytes, None]:
    total = 0
    async for chunk in request.stream():
        total += len(chunk)
        if total > _MAX_BODY:
            raise HTTPException(413, "Upload exceeds 10 MiB.")
        yield chunk


async def read_form(request: Request) -> tuple[Submission, bytes]:
    lengths = request.headers.getlist("content-length")
    if lengths:
        length = lengths[0]
        if len(lengths) > 1 or not length.isascii() or not length.isdigit() or len(length) > 18:
            raise HTTPException(400, "Invalid upload length.")
        if int(length) > _MAX_BODY:
            raise HTTPException(413, "Upload exceeds 10 MiB.")
    mime = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if mime != "multipart/form-data":
        raise HTTPException(415, "Use multipart form data.")
    parser = MultiPartParser(
        request.headers, _limited_body(request), max_files=1, max_fields=1, max_part_size=8192
    )
    try:
        form = await parser.parse()
    except (MultiPartException, ValueError, LookupError):
        raise HTTPException(422, _BODY_ERROR) from None
    try:
        meta, file = form.get("metadata"), form.get("file")
        if not isinstance(meta, str) or not isinstance(file, UploadFile):
            raise HTTPException(422, _BODY_ERROR)
        try:
            submission = Submission.model_validate_json(meta, strict=True)
        except ValidationError:
            raise HTTPException(422, _BODY_ERROR) from None
        markdown = submission.source_type == SourceType.MARKDOWN
        limit = MAX_MARKDOWN if markdown else MAX_BYTES
        if file.size and file.size > limit:
            raise HTTPException(
                413, "Markdown exceeds 1 MiB." if markdown else "PDF exceeds 10 MiB."
            )
        data = await file.read(limit + 1)
        if len(data) > limit:
            raise HTTPException(413, "The document exceeds its size limit.")
        return submission, data
    finally:
        await form.close()


class Intake:
    def __init__(self, engine: AsyncEngine | None, embeddings: bool):
        self.engine = engine
        self.embeddings = embeddings
        self.slots = asyncio.Semaphore(2)

    def permitted(self, request: Request, role: Persona) -> bool:
        return self.engine is not None and role == Persona.HR_SECURITY and is_local(request)

    async def upload(self, request: Request, role: Persona) -> ImportStatus:
        if (
            self.engine is None
            or not self.permitted(request, role)
            or request.headers.getlist("x-citevault-upload") != ["confirm"]
        ):
            raise HTTPException(
                403, "Uploads require a local HR & Security session and confirmation."
            )
        try:
            async with asyncio.timeout(45), self.slots:
                meta, data = await read_form(request)
                if meta.embed_requested:
                    require_opt_in(request, self.embeddings)
                pages = await inspect_upload(meta.source_type, data)
                return await submit(self.engine, role, meta, pages, data)
        except TimeoutError:
            raise HTTPException(
                408, "The upload timed out. Retry with the same request ID."
            ) from None
        except InvalidUpload as exc:
            raise HTTPException(422, str(exc)) from None
        except Conflict as exc:
            raise HTTPException(409, str(exc)) from None

    async def progress(self, request: Request, role: Persona, document_id: UUID) -> ImportStatus:
        if self.engine is None or not self.permitted(request, role):
            raise HTTPException(404, _MISSING)
        async with intake_scope(self.engine, role) as conn:
            row = await status(conn, document_id)
        if row is None:
            raise HTTPException(404, _MISSING)
        return row

    async def history(self, request: Request, role: Persona) -> list[ImportStatus]:
        if self.engine is None or not self.permitted(request, role):
            raise HTTPException(404, _MISSING)
        async with intake_scope(self.engine, role) as conn:
            return await recent(conn)
