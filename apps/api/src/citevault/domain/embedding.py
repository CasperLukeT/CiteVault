from collections.abc import Sequence
from dataclasses import dataclass
from hashlib import sha256
from math import hypot, isfinite
from typing import Protocol

MODEL = "gemini-embedding-2"
DIMENSIONS = 768
FORMAT = "northstar-v1"
type Vector = tuple[float, ...]


@dataclass(frozen=True, slots=True)
class EmbeddingInput:
    text: str

    @classmethod
    def document(cls, header: str, content: str) -> "EmbeddingInput":
        return cls(f"title: {header} | text: {content}")

    @classmethod
    def question(cls, question: str) -> "EmbeddingInput":
        return cls(f"task: question answering | query: {question.strip()}")

    @property
    def key(self) -> str:
        data = f"{MODEL}\0{DIMENSIONS}\0{FORMAT}\0{self.text}"
        return sha256(data.encode("utf-8")).hexdigest()


def normalize(values: Sequence[float]) -> Vector:
    if len(values) != DIMENSIONS:
        raise ValueError(f"Expected {DIMENSIONS} dimensions")
    length = hypot(*values)
    if not isfinite(length) or length < 1e-12:
        raise ValueError("Invalid embedding")
    return tuple(value / length for value in values)


class Embedder(Protocol):
    async def embed(self, batch: Sequence[EmbeddingInput]) -> list[Vector]: ...
