import asyncio
from collections.abc import AsyncGenerator

from citevault.api.stream import safe_stream
from citevault.domain.events import DoneEvent, Event, StepEvent


async def connected() -> bool:
    return False


async def test_stream_redacts_errors_and_finishes() -> None:
    async def broken() -> AsyncGenerator[Event]:
        yield StepEvent(node="retrieve", status="started")
        raise ValueError("unpublished policy text")

    events = [msg async for msg in safe_stream(broken(), connected)]
    assert [m.root.type for m in events] == ["step", "error", "done"]
    assert all("unpublished" not in m.model_dump_json() for m in events)


async def test_cancelled_consumer_closes_pending_generator() -> None:
    in_flight = asyncio.Event()
    closed = asyncio.Event()

    async def waiting() -> AsyncGenerator[Event]:
        try:
            in_flight.set()
            await asyncio.Event().wait()
            yield DoneEvent()
        finally:
            closed.set()

    async def consume() -> None:
        async for _ in safe_stream(waiting(), connected):
            raise AssertionError("A disconnected consumer received an event")

    task = asyncio.create_task(consume())
    await asyncio.wait_for(in_flight.wait(), 1)
    task.cancel()
    outcome = await asyncio.gather(task, return_exceptions=True)
    assert isinstance(outcome[0], asyncio.CancelledError)
    assert closed.is_set()


async def test_disconnect_before_sending_closes_source() -> None:
    closed = asyncio.Event()

    async def active() -> AsyncGenerator[Event]:
        try:
            yield StepEvent(node="rerank", status="started")
        finally:
            closed.set()

    async def gone() -> bool:
        return True

    assert not [item async for item in safe_stream(active(), gone)]
    assert closed.is_set()
