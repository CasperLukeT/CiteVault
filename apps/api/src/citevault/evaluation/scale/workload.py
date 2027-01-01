"""Perturb public passage vectors without copying any policy content into the test schema."""

import hashlib
from dataclasses import dataclass

import numpy as np
from numpy.typing import NDArray

from citevault.adapters.db.vectors import passage_inputs
from citevault.adapters.llm.fixtures import DIRECTORY, FixtureProvider
from citevault.adapters.parsing import parse_public_source
from citevault.domain.embedding import DIMENSIONS
from citevault.domain.policy import Persona
from citevault.seed import editions, source

SEED = 30127
DOCUMENTS = 100
PER_DOCUMENT = 134
BUILD_COUNT = 3
QUERIES = 40
VISIBLE = {Persona.EMPLOYEE: 1, Persona.MANAGER: 10, Persona.HR_SECURITY: DOCUMENTS}
type Matrix = NDArray[np.float32]


@dataclass(frozen=True)
class Workload:
    rows: Matrix
    queries: Matrix

    @property
    def digest(self) -> str:
        value = hashlib.sha256(self.rows.astype("<f4", copy=False).tobytes())
        value.update(self.queries.astype("<f4", copy=False).tobytes())
        return value.hexdigest()

    def cosine_scores(self) -> NDArray[np.float64]:
        """Independent full scan to check the SQL reference and distance order."""
        docs = self.rows.astype(np.float64)
        queries = self.queries.astype(np.float64)
        docs /= np.linalg.norm(docs, axis=1, keepdims=True)
        queries /= np.linalg.norm(queries, axis=1, keepdims=True)
        scores: NDArray[np.float64] = queries @ docs.T
        return scores


def workload() -> Workload:
    fixtures = FixtureProvider.load()
    keys = sorted(
        entry.item.key
        for edition in editions()
        for entry in passage_inputs(
            edition, parse_public_source(edition.source_type, source(edition))
        )
    )
    inputs = FixtureProvider.load(DIRECTORY / "transfer").vectors
    if len(keys) != PER_DOCUMENT or len(inputs) != QUERIES:
        raise ValueError("The study is tied to the archived passage and query pools")
    bases = np.array([fixtures.vectors[key] for key in keys], dtype=np.float64)
    queries = np.array([inputs[key] for key in sorted(inputs)], dtype=np.float32)
    rng = np.random.Generator(np.random.PCG64(SEED))
    corpus = np.empty((DOCUMENTS, PER_DOCUMENT, DIMENSIONS), dtype=np.float32)
    for document in corpus:
        jitter = rng.standard_normal(bases.shape)
        jitter /= np.linalg.norm(jitter, axis=1, keepdims=True)
        perturbed = bases + 0.3 * jitter
        document[:] = perturbed / np.linalg.norm(perturbed, axis=1, keepdims=True)
    return Workload(corpus.reshape(-1, DIMENSIONS), queries)


def insertion_order(size: int) -> list[int]:
    """Mix access levels in heap order before PostgreSQL builds the graph."""
    ids = list(range(1, size + 1))
    np.random.Generator(np.random.PCG64(SEED + 1)).shuffle(ids)
    return ids
