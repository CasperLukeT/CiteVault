"""Annotate only inputs that cannot be scored as a single labeled passage."""

from typing import Self
from uuid import UUID

from pydantic import Field, model_validator

from citevault.domain.search import Contract


class QuestionTooLong(ValueError):
    """The question leaves too little room for policy text."""


class RankWindow(Contract):
    """One-based position and half-open Unicode offsets in the original passage."""

    index: int = Field(ge=1)
    count: int = Field(ge=1)
    start: int = Field(ge=0)
    end: int = Field(ge=1)
    label_included: bool

    @model_validator(mode="after")
    def check_range(self) -> Self:
        if self.index > self.count or self.end <= self.start:
            raise ValueError("Invalid passage window")
        return self


class WindowScores(dict[UUID, float]):
    """Per-call details travel with the scores, never on a shared model instance."""

    def __init__(self) -> None:
        super().__init__()
        self.windows: dict[UUID, RankWindow] = {}
