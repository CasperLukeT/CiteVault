"""Immutable request bindings for the public model-output fixtures."""

from pathlib import Path
from typing import Self

from pydantic import Field, model_validator

from citevault.application.generation import Completion
from citevault.core.config import ROOT
from citevault.domain.generation import Prompt
from citevault.domain.search import Contract
from citevault.rag.prompts import key_for_prompt

FILE = ROOT / "data/fixtures/generations.json"


class Recording(Contract):
    key: str = Field(pattern="^[0-9a-f]{64}$")
    label: str
    generation_sha256: str = Field(pattern="^[0-9a-f]{64}$")
    response: Completion
    failed_statuses: tuple[int, ...] = ()


class Recordings(Contract):
    entries: tuple[Recording, ...]

    @model_validator(mode="after")
    def check_keys(self) -> Self:
        if len(set(r.key for r in self.entries)) != len(self.entries):
            raise ValueError("Duplicate recording key")
        return self

    def find(self, key: str, prompt: Prompt) -> Recording | None:
        for record in self.entries:
            if record.key != key:
                continue
            response = record.response
            if (
                response.prompt_sha256 != key_for_prompt(prompt)
                or response.model_version != prompt.model
            ):
                raise ValueError("Recording does not match model and prompt")
            return record
        return None

    @classmethod
    def load(cls, path: Path = FILE) -> Self:
        return cls.model_validate_json(path.read_bytes())
