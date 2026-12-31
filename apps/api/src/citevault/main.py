import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import AsyncExitStack, asynccontextmanager
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.sse import EventSourceResponse
from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.library import document_file, documents, family_by_id
from citevault.adapters.db.session import DatabaseLogin, check_database, engine_for, read_scope
from citevault.adapters.llm.gemini import open_gemini
from citevault.adapters.llm.recordings import Recordings
from citevault.api.auth import CurrentSession, DemoSession, SessionCookie
from citevault.api.consent import Capabilities, is_local, require_opt_in
from citevault.api.stream import safe_stream
from citevault.api.uploads import UPLOAD_CONTRACT, Intake, register_contract
from citevault.application.query import LiveProvider, events, inspect_query
from citevault.core.config import AppSettings, GeminiSettings, IntakeSettings
from citevault.domain.events import StreamEvent
from citevault.domain.ingestion import ImportStatus
from citevault.domain.policy import Department, Persona, SourceType
from citevault.domain.search import Answer, Document, Question
from citevault.evaluation.summary import AnswerCase, StudySummary, latest, published_answers


def create_app(
    settings: AppSettings | None = None,
    *,
    build_engine: Callable[[DatabaseLogin], AsyncEngine] = engine_for,
) -> FastAPI:
    config = settings or AppSettings()
    engine = build_engine(config)
    intake_db = (
        build_engine(
            IntakeSettings(db_host=config.db_host, db_port=config.db_port, db_name=config.db_name),
        )
        if config.allow_upload and config.db_name != "citevault_study"
        else None
    )
    intake = Intake(intake_db, config.worker_embeddings)
    sessions = SessionCookie(config.session_secret.get_secret_value())
    persona = Annotated[Persona, Depends(sessions.read)]
    provider: LiveProvider | None = None
    records: Recordings

    @asynccontextmanager
    async def lifespan(_: FastAPI) -> AsyncIterator[None]:
        nonlocal provider, records
        async with AsyncExitStack() as stack:
            stack.push_async_callback(engine.dispose)
            if intake_db is not None:
                stack.push_async_callback(intake_db.dispose)
            records = await asyncio.to_thread(Recordings.load)
            if config.enable_live:
                provider = await stack.enter_async_context(open_gemini(GeminiSettings()))
            yield
            provider = None

    def opt_in(request: Request, live: bool = False) -> bool:
        if live:
            require_opt_in(request, provider is not None)
        return live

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

    @api.get("/evals/answers/{case_id}")
    def public_sample(case_id: str) -> AnswerCase:
        """One synthetic study result, separate from the persona-scoped query API."""
        sample = published_answers().get(case_id)
        if sample is None:
            raise HTTPException(404, "Unknown evaluation case.")
        return sample

    @api.post("/demo/session")
    async def choose_session(
        request: Request, response: Response, session: DemoSession
    ) -> DemoSession:
        sessions.issue(request, response, session)
        return session

    @api.get("/demo/session")
    async def current_session(request: Request, role: persona) -> CurrentSession:
        return CurrentSession(persona=role, allow_upload=intake.permitted(request, role))

    @api.get("/demo/capabilities")
    async def capabilities(request: Request, role: persona) -> Capabilities:
        permitted = intake.permitted(request, role)
        return Capabilities(
            live=provider is not None and is_local(request),
            upload=permitted,
            upload_embeddings=permitted and intake.embeddings,
        )

    @api.get("/documents")
    async def library(
        role: persona,
        response: Response,
        include_superseded: bool = False,
        department: Department | None = None,
    ) -> list[Document]:
        async with read_scope(engine, role, history=include_superseded) as conn:
            visible = await documents(conn)
        filtered = [doc for doc in visible if department is None or doc.department == department]
        response.headers["X-Accessible-Count"] = str(len(filtered))
        return filtered

    @api.post("/documents", status_code=202, openapi_extra=UPLOAD_CONTRACT)
    async def submit_document(request: Request, role: persona) -> ImportStatus:
        """Create a draft from a PDF or UTF-8 Markdown file with X-CiteVault-Upload set to confirm."""
        return await intake.upload(request, role)

    @api.get("/documents/{document_id}/status")
    async def import_status(document_id: UUID, request: Request, role: persona) -> ImportStatus:
        return await intake.progress(request, role, document_id)

    @api.get("/imports")
    async def recent_imports(request: Request, role: persona) -> list[ImportStatus]:
        return await intake.history(request, role)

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
        return (await inspect_query(engine, role, payload, records=records)).result

    @api.post("/query/stream", response_class=EventSourceResponse)
    async def stream(
        payload: Question,
        role: persona,
        request: Request,
        external: Annotated[bool, Depends(opt_in)],
    ) -> AsyncIterator[StreamEvent]:
        source = events(engine, role, payload, records=records, live=provider if external else None)
        async for message in safe_stream(source, request.is_disconnected):
            yield message

    app.include_router(api)
    register_contract(app)
    return app
