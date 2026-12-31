"""Accumulate streaming text and metrics without logging request or response content."""

from collections.abc import AsyncGenerator
from contextlib import aclosing
from datetime import UTC, datetime
from time import perf_counter
from typing import Literal, Self

from pydantic import Field, model_validator

from citevault.domain.assistance import RunInfo
from citevault.domain.generation import Delta, Generator, Prompt, Usage
from citevault.domain.search import Contract
from citevault.rag.prompts import key_for_prompt


class IncompleteGeneration(Exception):
    """The provider did not return a complete, attributable answer."""


class Completion(Contract):
    prompt_sha256: str = Field(pattern=r"^[a-f0-9]{64}$")
    model_version: str
    started_utc: datetime
    first_ms: float = Field(ge=0)
    duration_ms: float = Field(ge=0)
    usage: Usage
    chunks: tuple[int, ...]
    text: str = Field(min_length=1, max_length=24000)

    @model_validator(mode="after")
    def check_parts(self) -> Self:
        if sum(self.chunks) != len(self.text) or any(length < 1 for length in self.chunks):
            raise ValueError("Invalid recorded chunks")
        if self.first_ms > self.duration_ms:
            raise ValueError("Invalid first-token time")
        return self

    def info(self, mode: Literal["recorded", "live"]) -> RunInfo:
        return RunInfo(
            mode=mode,
            model=self.model_version,
            started_utc=self.started_utc,
            usage=self.usage,
            first_ms=self.first_ms,
            duration_ms=self.duration_ms,
        )


async def stream_completion(model: Generator, prompt: Prompt) -> AsyncGenerator[Delta | Completion]:
    chunks = []
    usage = None
    stop = None
    versions = set()
    first = None
    size = 0
    start = perf_counter()
    now = datetime.now(UTC)
    async for delta in model.generate(prompt):
        if delta.ready:
            # Exclude deliberate pacing before the API request.
            start = perf_counter()
            now = datetime.now(UTC)
            continue
        if delta.text:
            if first is None:
                first = 1000 * (perf_counter() - start)
            size += len(delta.text)
            if size > 24000 or stop:
                raise IncompleteGeneration()
            chunks.append(delta.text)
            yield delta
        if delta.model_version:
            versions.add(delta.model_version)
        if delta.usage:
            usage = delta.usage
        if delta.stop:
            stop = delta.stop
    elapsed = 1000 * (perf_counter() - start)
    if first is None or stop != "STOP" or len(versions) != 1 or usage is None:
        raise IncompleteGeneration()
    yield Completion(
        prompt_sha256=key_for_prompt(prompt),
        model_version=versions.pop(),
        started_utc=now,
        first_ms=round(first, 2),
        duration_ms=round(elapsed, 2),
        usage=usage,
        chunks=tuple(map(len, chunks)),
        text="".join(chunks),
    )


async def recorded_completion(response: Completion) -> AsyncGenerator[Delta | Completion]:
    offset = 0
    for length in response.chunks:
        yield Delta(response.text[offset : offset + length])
        offset += length
    yield response


async def complete(model: Generator, prompt: Prompt) -> Completion:
    async with aclosing(stream_completion(model, prompt)) as parts:
        async for part in parts:
            if isinstance(part, Completion):
                return part
    raise IncompleteGeneration()
