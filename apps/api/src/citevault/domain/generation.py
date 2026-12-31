"""Structured model output, independent of the model SDK and HTTP transport."""

from collections.abc import AsyncIterator
from dataclasses import dataclass
from typing import Literal, Protocol

from pydantic import Field

from citevault.domain.search import Contract

MODEL = "gemini-3.5-flash-lite"


class Claim(Contract):
    source: int = Field(ge=1)
    quote: str = Field(min_length=1, max_length=1600)
    statement: str = Field(min_length=1, max_length=700)


class Draft(Contract):
    decision: Literal["answer", "partial", "abstain"]
    claims: tuple[Claim, ...] = Field(max_length=6)


class Rewrite(Contract):
    question: str = Field(min_length=2, max_length=600)


class Usage(Contract):
    input_tokens: int = Field(ge=0)
    output_tokens: int = Field(ge=0)
    total_tokens: int = Field(ge=0)


class Prompt(Contract):
    model: str
    system: str
    payload: str
    output_schema: str
    max_tokens: int


@dataclass(frozen=True)
class Delta:
    text: str
    model_version: str | None = None
    usage: Usage | None = None
    stop: str | None = None
    ready: bool = False


class Generator(Protocol):
    def generate(self, prompt: Prompt) -> AsyncIterator[Delta]: ...
