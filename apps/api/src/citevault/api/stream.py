"""Adapt application events to FastAPI's typed SSE response."""

from collections.abc import AsyncGenerator, AsyncIterator, Awaitable, Callable
from contextlib import aclosing

import structlog

from citevault.domain.events import DoneEvent, Event, FailureEvent, StreamEvent

log = structlog.get_logger(__name__)


async def safe_stream(
    source: AsyncGenerator[Event],
    disconnected: Callable[[], Awaitable[bool]],
) -> AsyncIterator[StreamEvent]:
    try:
        async with aclosing(source):
            async for event in source:
                if await disconnected():
                    return
                yield StreamEvent(event)
                if isinstance(event, DoneEvent):
                    return
        raise RuntimeError("The pipeline ended without a final event")
    except Exception as exc:
        # Never pass the provider response, raw question or SQL arguments to logs.
        log.warning("query_interrupted", error_type=type(exc).__name__)
        yield StreamEvent(
            FailureEvent(code="INTERNAL_ERROR", message="Search was interrupted. Try again.")
        )
        yield StreamEvent(DoneEvent())
