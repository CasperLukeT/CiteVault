"""Bound work before retrieval and persist a minimal summary when processing ends."""

import asyncio
import math
from collections import deque
from collections.abc import AsyncGenerator
from contextlib import aclosing
from dataclasses import dataclass
from time import monotonic

import anyio
import structlog
from fastapi import HTTPException, Request
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.diagnostics import append_trace, reserve_live
from citevault.domain.diagnostics import QueryTrace
from citevault.domain.events import (
    DoneEvent,
    FailureEvent,
    StreamEvent,
    TraceEvent,
    VerificationEvent,
)
from citevault.domain.search import Question

log = structlog.get_logger(__name__)


@dataclass(frozen=True)
class StreamRequest:
    payload: Question
    trace: QueryTrace
    external: bool


class RequestWindow:
    """One event loop per API worker. Never trust a client-supplied forwarding header here."""

    def __init__(self, maximum: int) -> None:
        self.maximum = maximum
        self.windows: dict[str, deque[float]] = {}

    def admit(self, peer: str, now: float) -> int:
        window = self.windows.get(peer)
        if window is None:
            if len(self.windows) >= 1024:
                self.windows = {k: v for k, v in self.windows.items() if v[-1] > now - 60}
                if len(self.windows) >= 1024:
                    return 60
            window = self.windows[peer] = deque()
        while window and window[0] <= now - 60:
            window.popleft()
        if len(window) >= self.maximum:
            return max(1, math.ceil(window[0] + 60 - now))
        window.append(now)
        return 0

    def check(self, request: Request) -> None:
        peer = request.client.host if request.client else "unknown"
        wait = self.admit(peer, monotonic())
        if wait:
            raise HTTPException(
                429, "Search limit reached. Try again shortly.", headers={"Retry-After": str(wait)}
            )


async def admit_live(engine: AsyncEngine | None, trace: QueryTrace, limit: int) -> None:
    if engine is None:
        raise HTTPException(503, "The live search budget is unavailable.")
    try:
        async with asyncio.timeout(2):
            admitted = await reserve_live(engine, trace.id, limit)
    except (TimeoutError, OSError, SQLAlchemyError):
        raise HTTPException(503, "The live search budget is unavailable.") from None
    if not admitted:
        raise HTTPException(
            429, "The daily live search limit has been reached. Use offline search."
        )


async def record(engine: AsyncEngine | None, trace: QueryTrace) -> None:
    if engine is None:
        return
    trace.finish()
    try:
        with anyio.move_on_after(1, shield=True) as deadline:
            await append_trace(engine, trace)
        if deadline.cancelled_caught:
            log.warning("trace_write_timeout", trace_id=str(trace.id))
    except (TimeoutError, OSError, SQLAlchemyError) as error:
        log.warning("trace_write_failed", trace_id=str(trace.id), category=type(error).__name__)


async def observe(
    stream: AsyncGenerator[StreamEvent], engine: AsyncEngine | None, trace: QueryTrace
) -> AsyncGenerator[StreamEvent]:
    complete = False
    try:
        async with aclosing(stream):
            async for frame in stream:
                event = frame.root
                if isinstance(event, TraceEvent):
                    trace.retrieved(event.trace)
                    frame = StreamEvent(TraceEvent(trace=event.trace, trace_id=trace.id))
                elif isinstance(event, VerificationEvent):
                    trace.verified(event.result, event.review)
                elif isinstance(event, FailureEvent):
                    trace.failed(event)
                elif isinstance(event, DoneEvent):
                    complete = True
                    await record(engine, trace)
                yield frame
    finally:
        if not complete:
            trace.outcome = "interrupted"
            await record(engine, trace)
