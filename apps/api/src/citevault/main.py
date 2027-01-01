import asyncio
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import AsyncExitStack, aclosing, asynccontextmanager
from typing import Annotated
from uuid import UUID, uuid4

import structlog
from fastapi import APIRouter, Depends, FastAPI, HTTPException, Request, Response
from fastapi.sse import EventSourceResponse
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.library import document_file, documents, family_by_id
from citevault.adapters.db.session import (
    DatabaseLogin,
    ReaderUnavailable,
    check_database,
    engine_for,
    read_scope,
)
from citevault.adapters.llm.gemini import open_gemini
from citevault.adapters.llm.recordings import Recordings
from citevault.api import problems
from citevault.api.auth import CurrentSession, DemoSession, SessionCookie
from citevault.api.consent import Capabilities, is_local, require_opt_in
from citevault.api.diagnostics import RequestWindow, StreamRequest, admit_live, observe, record
from citevault.api.stream import safe_stream
from citevault.api.uploads import UPLOAD_CONTRACT, Intake, register_contract
from citevault.application.query import LiveProvider, events, inspect_query, local_models
from citevault.core.config import AppSettings, AuditSettings, GeminiSettings, IntakeSettings
from citevault.domain.diagnostics import QueryTrace
from citevault.domain.events import StreamEvent
from citevault.domain.ingestion import ImportStatus
from citevault.domain.policy import Department, Persona, SourceType
from citevault.domain.search import Answer, Document, Question
from citevault.evaluation.summary import AnswerCase, StudySummary, latest, published_answers
from citevault.rag.edition_scope import needs_status, scope_conflict
from citevault.rag.guardrails import mentions_instructions


def create_app(
    settings: AppSettings | None = None,
    *,
    build_engine: Callable[[DatabaseLogin], AsyncEngine] = engine_for,
) -> FastAPI:
    config = settings or AppSettings()
    if config.db_name == "citevault_study" and config.enable_live:
        raise ValueError("The study library is offline")
    engine = build_engine(config)
    window = RequestWindow(config.search_rpm)
    audit_db = (
        build_engine(
            AuditSettings(db_host=config.db_host, db_port=config.db_port, db_name=config.db_name)
        )
        if (config.record_traces or config.enable_live) and config.db_name != "citevault_study"
        else None
    )
    trace_db = audit_db if config.record_traces else None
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
            if audit_db is not None:
                stack.push_async_callback(audit_db.dispose)
            if intake_db is not None:
                stack.push_async_callback(intake_db.dispose)
            records = await asyncio.to_thread(Recordings.load)
            await asyncio.to_thread(local_models)
            if config.enable_live:
                provider = await stack.enter_async_context(open_gemini(GeminiSettings()))
            yield
            provider = None

    async def can_send(payload: Question, role: Persona) -> bool:
        if mentions_instructions(payload.question) or scope_conflict(payload):
            return False
        # The warmed, local tokenizer can decline before the daily live slot is reserved.
        if not local_models().reranker.supports(payload.question):
            return False
        if not needs_status(payload):
            return True
        # Reject a known conflict before spending a live slot or sending the question.
        # The answer and generation gates check the actual retrieval snapshot again.
        async with read_scope(engine, role, history=True) as conn:
            visible = await documents(conn, payload.scope.family)
        return scope_conflict(payload, visible) is None

    async def begin_stream(
        request: Request, response: Response, payload: Question, role: persona, live: bool = False
    ) -> StreamRequest:
        window.check(request)
        trace = QueryTrace(role, "stream", payload.scope.mode)
        if live:
            require_opt_in(request, provider is not None)
            if not await can_send(payload, role):
                live = False
            else:
                await admit_live(audit_db, trace, config.live_query_limit)
        response.headers["X-CiteVault-Trace-Id"] = str(trace.id)
        return StreamRequest(payload, trace, live)

    app = FastAPI(title="CiteVault", version="0.1.0", lifespan=lifespan, servers=[{"url": "/"}])
    problems.install(app)
    api = APIRouter(prefix="/api/v1", responses=problems.ERROR_RESPONSE)

    @app.middleware("http")
    async def privacy(
        request: Request, call_next: Callable[[Request], Awaitable[Response]]
    ) -> Response:
        request_id = str(uuid4())
        try:
            response = await call_next(request)
        except Exception as error:
            structlog.get_logger(__name__).error(
                "request_failed", request_id=request_id, category=type(error).__name__
            )
            if isinstance(error, (SQLAlchemyError, OSError, TimeoutError, ReaderUnavailable)):
                response = problems.problem(503, "The policy service is temporarily unavailable.")
            else:
                response = problems.problem(500, "The policy request could not be completed.")
        response.headers["X-Request-Id"] = request_id
        response.headers["Cache-Control"] = "private, no-cache, no-store"
        response.headers["X-Content-Type-Options"] = "nosniff"
        response.headers["Referrer-Policy"] = "no-referrer"
        response.headers["Cross-Origin-Resource-Policy"] = "same-origin"
        if request.url.path.startswith("/api/v1/"):
            response.headers["Content-Security-Policy"] = (
                "default-src 'none'; frame-ancestors 'none'; base-uri 'none'"
            )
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
    async def answer(
        payload: Question, role: persona, request: Request, response: Response
    ) -> Answer:
        window.check(request)
        trace = QueryTrace(role, "json", payload.scope.mode)
        response.headers["X-CiteVault-Trace-Id"] = str(trace.id)
        try:
            result = await inspect_query(engine, role, payload, records=records)
            trace.retrieved(result.trace)
            trace.verified(result.result, result.review)
            return result.result
        except Exception:
            trace.outcome = "internal_error"
            raise
        finally:
            await record(trace_db, trace)

    @api.post("/query/stream", response_class=EventSourceResponse)
    async def stream(
        query: Annotated[StreamRequest, Depends(begin_stream)],
        request: Request,
    ) -> AsyncIterator[StreamEvent]:
        source = events(
            engine,
            query.trace.persona,
            query.payload,
            records=records,
            live=provider if query.external else None,
        )
        frames = safe_stream(source, request.is_disconnected)
        async with aclosing(observe(frames, trace_db, query.trace)) as messages:
            async for message in messages:
                yield message

    app.include_router(api)
    register_contract(app)
    app.openapi()["components"]["schemas"]["RequestProblem"] = (
        problems.RequestProblem.model_json_schema()
    )
    return app
