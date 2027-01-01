"""Bind recorded SQL inputs to the frozen handbook, vectors and question order."""

import hashlib
from collections.abc import Sequence
from datetime import datetime
from pathlib import Path
from typing import Annotated

from pydantic import Field

from citevault.adapters.llm.fixtures import DIRECTORY as FIXTURE_ROOT
from citevault.adapters.llm.fixtures import FixtureProvider
from citevault.adapters.llm.flashrank import REVISION
from citevault.domain.embedding import EmbeddingInput
from citevault.domain.search import Contract
from citevault.evaluation.dataset import Case
from citevault.evaluation.transfer.protocol import QUESTION_SHA256
from citevault.evaluation.transfer.search import SearchRecord
from citevault.rag.prompts import digest
from citevault.seed import LIBRARY

FIXTURES = FIXTURE_ROOT / "transfer"
SEARCH = FIXTURES / "search.json"
ANSWERS = FIXTURES / "generations.json"
HANDBOOK_SHA256 = "f99e1a7dfc72644900169dfa71c227be066d335da276060d679cf4ae22663d9f"
type Digest = Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]


def normalized_digest(path: Path) -> str:
    return hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).hexdigest()


def queries(bank: Sequence[Case]) -> list[EmbeddingInput]:
    return list(dict.fromkeys(EmbeddingInput.question(c.request.question) for c in bank))


def vectors(bank: Sequence[Case], root: Path = FIXTURES) -> FixtureProvider:
    recorded = FixtureProvider.load(root)
    if {q.key for q in queries(bank)} != set(recorded.vectors):
        raise ValueError("Query matrix does not match the registered questions")
    if recorded.vectors.keys() & FixtureProvider.load().vectors.keys():
        raise ValueError("A follow-up question is already recorded in the default reader")
    return recorded


def check_handbook() -> None:
    if normalized_digest(LIBRARY / "manifest.json") != HANDBOOK_SHA256:
        raise ValueError("The study uses a fixed synthetic handbook")


def input_digest(root: Path = FIXTURES) -> str:
    check_handbook()
    return digest(
        {
            "questions": QUESTION_SHA256,
            "handbook": HANDBOOK_SHA256,
            "ranker": REVISION,
            "documents": normalized_digest(FIXTURE_ROOT / "embeddings.json"),
            "queries": normalized_digest(root / "embeddings.json"),
        }
    )


class Archive(Contract):
    started_utc: datetime
    platform: str
    inputs: Digest
    rows: tuple[SearchRecord, ...]

    def validate_bank(self, bank: Sequence[Case], root: Path = FIXTURES) -> None:
        vectors(bank, root)
        if self.inputs != input_digest(root):
            raise ValueError("The recorded ranking inputs changed")
        if [r.id for r in self.rows] != [c.id for c in bank]:
            raise ValueError("Expected one search per question in registration order")


def read_search(bank: Sequence[Case]) -> Archive:
    snapshot = Archive.model_validate_json(SEARCH.read_bytes())
    snapshot.validate_bank(bank)
    return snapshot
