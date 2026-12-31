from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.sse import EventSourceResponse

from citevault.adapters.db.library import document_file, documents, family_by_id
from citevault.adapters.db.session import check_database, engine_for, read_scope
from citevault.api.auth import DemoSession, SessionCookie
from citevault.api.stream import safe_stream
from citevault.application.query import events, inspect_query
from citevault.core.config import AppSettings
from citevault.domain.events import StreamEvent
from citevault.domain.policy import Persona, SourceType
from citevault.domain.search import Answer, Document, Question
from citevault.evaluation.summary import StudySummary, latest


def create_app(settings: AppSettings | None = None) -> FastAPI:
    config = settings or AppSettings()
    engine = engine_for(config)
    sessions = SessionCookie(config.session_secret.get_secret_value())
    persona = Annotated[Persona, Depends(sessions.read)]

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        try:
            yield
        finally:
            await engine.dispose()

    app = FastAPI(title="CiteVault", version="0.1.0", lifespan=lifespan, servers=[{"url": "/"}])
    api = APIRouter(prefix="/api/v1")

    @app.middleware("http")
    async def privacy(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        response = await call_next(request)
        response.headers["Cache-Control"] = "private, no-cache, no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        return response

    @api.get("/health")
    async def health() -> dict[str, str]:
        await check_database(engine)
        return {"status": "ok"}

    @api.get("/evals/latest")
    def public_evaluation() -> StudySummary:
        return latest()

    @api.post("/demo/session")
    async def choose_session(
        request: Request, response: Response, session: DemoSession
    ) -> DemoSession:
        sessions.issue(request, response, session)
        return session

    @api.get("/demo/session")
    async def current_session(role: persona) -> DemoSession:
        return DemoSession(persona=role)

    @api.get("/documents")
    async def library(role: persona, include_superseded: bool = False) -> list[Document]:
        async with read_scope(engine, role, history=include_superseded) as conn:
            return await documents(conn)

    @api.get("/documents/{document_id}/file", response_class=Response)
    async def file(document_id: UUID, role: persona) -> Response:
        async with read_scope(engine, role, history=True) as conn:
            item = await document_file(conn, document_id)
        if item is None:
            raise HTTPException(404, "Document not found.")
        doc = item.document
        mime = "application/pdf" if doc.source_type == SourceType.PDF else "text/plain"
        return Response(
            item.content,
            media_type=mime,
            headers={
                "Content-Disposition": f'inline; filename="{doc.file_sha256}.{doc.source_type.suffix}"'
            },
        )

    @api.get("/documents/{document_id}/versions")
    async def versions(document_id: UUID, role: persona) -> list[Document]:
        async with read_scope(engine, role, history=True) as conn:
            family = await family_by_id(conn, document_id)
            if family is None:
                raise HTTPException(404, "Document not found.")
            return await documents(conn, family)

    @api.post("/query")
    async def answer(payload: Question, role: persona) -> Answer:
        return (await inspect_query(engine, role, payload)).result

    @api.post("/query/stream", response_class=EventSourceResponse)
    async def stream(
        payload: Question, role: persona, request: Request
    ) -> AsyncIterator[StreamEvent]:
        async for message in safe_stream(events(engine, role, payload), request.is_disconnected):
            yield message

    app.include_router(api)
    return app
