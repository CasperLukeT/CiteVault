"""Read a deterministic, model-specific matrix of public embedding fixtures."""

import hashlib
import math
import struct
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field

from citevault.core.config import ROOT
from citevault.domain.embedding import DIMENSIONS, FORMAT, MODEL, EmbeddingInput, Vector

DIRECTORY = ROOT / "data/fixtures"
_ROW = struct.Struct(f"<{DIMENSIONS}f")


class MissingVector(LookupError):
    """The input or the model changed. Never reuse an approximate key."""


class VectorManifest(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)
    model: str = MODEL
    format: str = FORMAT
    dimensions: int = DIMENSIONS
    encoding: Literal["float32-le"] = "float32-le"
    sha256: str = Field(pattern="^[0-9a-f]{64}$")
    keys: tuple[str, ...]


class FixtureProvider:
    def __init__(self, vectors: Mapping[str, Vector]) -> None:
        self.vectors = vectors

    def lookup(self, item: EmbeddingInput) -> Vector:
        try:
            return self.vectors[item.key]
        except KeyError:
            raise MissingVector("No recorded vector for this exact input") from None

    async def embed(self, batch: Sequence[EmbeddingInput]) -> list[Vector]:
        return [self.lookup(item) for item in batch]

    @classmethod
    def load(cls, directory: Path = DIRECTORY) -> "FixtureProvider":
        metadata = VectorManifest.model_validate_json((directory / "embeddings.json").read_bytes())
        if (metadata.model, metadata.dimensions, metadata.format) != (MODEL, DIMENSIONS, FORMAT):
            raise ValueError("Fixture model, dimensions or input format changed")
        raw = (directory / "embeddings.f32").read_bytes()
        if (
            len(raw) != _ROW.size * len(metadata.keys)
            or hashlib.sha256(raw).hexdigest() != metadata.sha256
        ):
            raise ValueError("Corrupt vector file")
        if tuple(sorted(set(metadata.keys))) != metadata.keys:
            raise ValueError("Fixture keys must be unique and sorted")
        vectors = {}
        for key, row in zip(metadata.keys, _ROW.iter_unpack(raw), strict=True):
            if not math.isclose(math.hypot(*row), 1, abs_tol=1e-5):
                raise ValueError("Invalid vector norm")
            vectors[key] = tuple(float(x) for x in row)
        return cls(vectors)

    def save(self, directory: Path = DIRECTORY) -> None:
        directory.mkdir(parents=True, exist_ok=True)
        keys = tuple(sorted(self.vectors))
        raw = b"".join(_ROW.pack(*self.vectors[key]) for key in keys)
        metadata = VectorManifest(sha256=hashlib.sha256(raw).hexdigest(), keys=keys)
        (directory / "embeddings.f32").write_bytes(raw)
        (directory / "embeddings.json").write_text(
            metadata.model_dump_json(indent=2) + "\n", encoding="utf-8", newline="\n"
        )
