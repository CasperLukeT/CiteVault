"""Run the same probes on independently constructed graphs, retaining every neighbor list."""

import random
import sys
from datetime import UTC, datetime
from itertools import product
from platform import machine, system

import numpy as np
from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.disposable import TestSchema, disposable_schema
from citevault.adapters.db.session import read_scope
from citevault.adapters.db.vector_lab import (
    Build,
    Probe,
    Search,
    Server,
    check_visible,
    index,
    populate,
    prepare,
    search,
)
from citevault.core.config import ReaderSettings, WorkerSettings
from citevault.domain.policy import Persona
from citevault.domain.search import Contract
from citevault.evaluation.scale.workload import (
    BUILD_COUNT,
    PER_DOCUMENT,
    QUERIES,
    SEED,
    VISIBLE,
    Workload,
    insertion_order,
)


class Trial(Contract):
    role: Persona
    query: int
    method: Search
    result: Probe


class Round(Contract):
    build: Build
    trials: tuple[Trial, ...]


class Experiment(Contract):
    schema_version: int = 1
    started_utc: datetime
    platform: str
    numpy: str
    server: Server
    input_sha256: str
    seed: int
    rounds: tuple[Round, ...]


async def _warm(schema: TestSchema, reader: AsyncEngine, data: Workload) -> None:
    for role, docs in VISIBLE.items():
        async with read_scope(reader, role) as conn:
            await check_visible(schema, conn, docs * PER_DOCUMENT)
            for method in Search:
                await search(conn, method, data.queries[0].tolist(), save_plan=False)


async def measure(data: Workload) -> Experiment:
    started = datetime.now(UTC)
    rounds: list[Round] = []
    rng = random.Random(SEED)
    async with disposable_schema() as schema:
        worker = schema.engine(WorkerSettings(), timeout=120)
        owner = schema.engine(schema.settings, timeout=300)
        reader = schema.engine(ReaderSettings())
        async with worker.begin() as conn:
            await populate(
                schema,
                conn,
                per_document=PER_DOCUMENT,
                vectors=data.rows,
                order=insertion_order(len(data.rows)),
            )
        async with owner.begin() as conn:
            server = await prepare(schema, conn)
        for i in range(BUILD_COUNT):
            async with owner.begin() as conn:
                graph = await index(schema, conn)
            await _warm(schema, reader, data)
            trials: list[Trial] = []
            pairs = list(product(Persona, range(QUERIES)))
            rng.shuffle(pairs)
            for role, q in pairs:
                methods = list(Search)
                rng.shuffle(methods)
                async with read_scope(reader, role) as conn:
                    for m in methods:
                        probe = await search(conn, m, data.queries[q].tolist(), save_plan=q == 0)
                        trials.append(Trial(role=role, query=q, method=m, result=probe))
            rounds.append(Round(build=graph, trials=tuple(trials)))
            print(f"Graph {i + 1}/{BUILD_COUNT}: {len(trials)} probes", file=sys.stderr, flush=True)
    return Experiment(
        started_utc=started,
        platform=f"{system()} {machine()}",
        numpy=np.__version__,
        server=server,
        input_sha256=data.digest,
        seed=SEED,
        rounds=tuple(rounds),
    )
