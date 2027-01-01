"""Build and query a synthetic pgvector index under the real read policy in a test schema."""

from collections.abc import Mapping, Sequence
from enum import StrEnum
from itertools import batched, pairwise
from time import perf_counter_ns
from typing import Any
from uuid import UUID

import numpy as np
from numpy.typing import NDArray
from pydantic import Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from citevault.adapters.db.disposable import TestSchema
from citevault.domain.search import Contract

K = 25
_INDEX = "lab_cosine"
_DISTANCE = "embedding <=> CAST(CAST(:values AS real[]) AS vector(768))"
_EXPLAIN = "EXPLAIN (ANALYZE, BUFFERS, TIMING OFF, FORMAT JSON) "


class Search(StrEnum):
    EXACT = "exact"
    DEFAULT = "off_40"
    ITERATIVE = "strict_40"
    WIDER = "strict_160"
    RELAXED = "relaxed_160"
    RESORT = "relaxed_160_pool_100"


class Server(Contract):
    postgres: str
    pgvector: str
    shared_buffers: str
    work_mem: str
    maintenance_work_mem: str
    scan_limit: int
    scan_mem_multiplier: float
    parallel_maintenance_workers: int
    effective_cache_size: str
    random_page_cost: float
    vector_table_bytes: int


class Build(Contract):
    elapsed_ms: int = Field(ge=0)
    bytes: int = Field(gt=0)


class Node(Contract):
    """Allowlist the structural fields. Order and filter expressions can contain inputs."""

    operation: str
    relation: str | None = None
    index: str | None = None
    rows: int = Field(ge=0)
    loops: int = Field(ge=0)
    removed: int = Field(ge=0)
    children: tuple["Node", ...]

    @property
    def graph(self) -> bool:
        return self.index == _INDEX or any(c.graph for c in self.children)


class Probe(Contract):
    ids: tuple[int, ...]
    execution_us: int = Field(ge=0)
    hits: int = Field(ge=0)
    reads: int = Field(ge=0)
    graph: bool
    plan: Node | None = None


async def populate(
    schema: TestSchema,
    conn: AsyncConnection,
    *,
    per_document: int,
    order: Sequence[int],
    vectors: NDArray[np.float32],
) -> None:
    await schema.verify(conn)
    if await conn.scalar(text("SELECT count(*) FROM policy_families")) != 0:
        raise RuntimeError("The study requires an empty schema")
    if vectors.shape != (100 * per_document, 768) or sorted(order) != list(
        range(1, len(vectors) + 1)
    ):
        raise ValueError("Expected one vector per synthetic passage")
    await conn.exec_driver_sql("""
        INSERT INTO policy_families
        SELECT 'lab-' || n,
            (CASE WHEN n=1 THEN 'employee' WHEN n<=10 THEN 'manager' ELSE 'hr_security' END)::persona
        FROM generate_series(1,100) n
    """)
    await conn.exec_driver_sql("""
        INSERT INTO documents(
            family_key,min_role,title,code,department,version,status,effective_from,
            source_type,file_sha256,page_count
        ) SELECT family_key,min_role,'Scale sample','DB-0001','it',1,'active','2020-01-01',
            'markdown',repeat('0',64),1 FROM policy_families
    """)
    await conn.exec_driver_sql("""
        INSERT INTO sections(document_id,section_path,heading,content,ordinal)
        SELECT id,'1.1','Sample','Sample',1 FROM documents
    """)
    await conn.execute(
        text("""
        INSERT INTO passages(id,section_id,ordinal,kind,header,content,page,bounds)
        SELECT lpad(to_hex((split_part(d.family_key,'-',2)::int-1)*:size + n),32,'0')::uuid,
            s.id,n,'paragraph','Sample','Sample',1,null
        FROM sections s JOIN documents d ON d.id=s.document_id
        CROSS JOIN generate_series(1,CAST(:size AS int)) n
    """),
        {"size": per_document},
    )
    insert = text("""
        INSERT INTO passage_vectors(passage_id,model,input_sha256,embedding)
        VALUES (:id,'synthetic',repeat('0',64),CAST(CAST(:values AS real[]) AS vector(768)))
    """)
    for batch in batched(order, 256):
        await conn.execute(
            insert, [{"id": UUID(int=i), "values": vectors[i - 1].tolist()} for i in batch]
        )


async def prepare(schema: TestSchema, conn: AsyncConnection) -> Server:
    await schema.verify(conn)
    await conn.exec_driver_sql("SELECT vector_dims('[1]'::vector)")
    for table in ("documents", "sections", "passages", "passage_vectors"):
        await conn.exec_driver_sql(f"ANALYZE {table}")
    result = await conn.exec_driver_sql("""
        SELECT current_setting('server_version') AS postgres, extversion AS pgvector,
            current_setting('shared_buffers') AS shared_buffers,
            current_setting('work_mem') AS work_mem,
            current_setting('maintenance_work_mem') AS maintenance_work_mem,
            current_setting('hnsw.max_scan_tuples') AS scan_limit,
            current_setting('hnsw.scan_mem_multiplier') AS scan_mem_multiplier,
            current_setting('max_parallel_maintenance_workers') AS parallel_maintenance_workers,
            current_setting('effective_cache_size') AS effective_cache_size,
            current_setting('random_page_cost') AS random_page_cost,
            pg_table_size('passage_vectors') AS vector_table_bytes
        FROM pg_extension WHERE extname='vector'
    """)
    return Server.model_validate(result.mappings().one())


async def index(schema: TestSchema, conn: AsyncConnection) -> Build:
    await schema.verify(conn)
    await conn.exec_driver_sql(f"DROP INDEX IF EXISTS {schema.name}.{_INDEX}")
    start = perf_counter_ns()
    await conn.exec_driver_sql(f"""
        CREATE INDEX {_INDEX} ON passage_vectors USING hnsw (embedding vector_cosine_ops)
        WITH (m=16, ef_construction=64)
    """)
    duration = perf_counter_ns() - start
    size = await conn.scalar(text(f"SELECT pg_relation_size('{_INDEX}')"))
    return Build(elapsed_ms=round(duration / 1e6), bytes=size)


async def check_visible(schema: TestSchema, conn: AsyncConnection, count: int) -> None:
    await schema.verify(conn)
    if not await conn.scalar(
        text("""
        SELECT current_setting('enable_seqscan')::boolean
            AND current_setting('enable_indexscan')::boolean
    """)
    ):
        raise RuntimeError("Run with sequential and index scans enabled")
    ids = await conn.scalars(text("SELECT passage_id FROM passage_vectors"))
    if sorted(row.int for row in ids) != list(range(1, count + 1)):
        raise RuntimeError("The SQL reader's visible population differs from the intended cohort")


def _node(data: Mapping[str, Any]) -> Node:
    return Node(
        operation=data["Node Type"],
        relation=data.get("Relation Name"),
        index=data.get("Index Name"),
        rows=data["Actual Rows"],
        loops=data["Actual Loops"],
        removed=data.get("Rows Removed by Filter", 0),
        children=tuple(_node(child) for child in data.get("Plans", ())),
    )


def _query(method: Search) -> str:
    ordering = f"1 - ({_DISTANCE}) DESC, passage_id" if method is Search.EXACT else "distance"
    limit = 4 * K if method is Search.RESORT else K
    statement = f"""
        SELECT passage_id, {_DISTANCE} AS distance
        FROM passage_vectors WHERE model='synthetic'
        ORDER BY {ordering} LIMIT {limit}
    """
    if method in {Search.RELAXED, Search.RESORT}:
        # PostgreSQL 17 needs an expression to request a fresh sort of the materialized rows.
        return f"""
            WITH candidates AS MATERIALIZED ({statement})
            SELECT passage_id,distance FROM candidates
            ORDER BY distance + 0, passage_id LIMIT {K}
        """
    return statement


async def search(
    conn: AsyncConnection, method: Search, query: list[float], *, save_plan: bool
) -> Probe:
    match method:
        case Search.ITERATIVE | Search.WIDER:
            iterative = "strict_order"
        case Search.RELAXED | Search.RESORT:
            iterative = "relaxed_order"
        case _:
            iterative = "off"
    width = "40" if method in {Search.EXACT, Search.DEFAULT, Search.ITERATIVE} else "160"
    await conn.execute(
        text("""
        SELECT set_config('hnsw.iterative_scan',:scan,true),set_config('hnsw.ef_search',:width,true)
    """),
        {"scan": iterative, "width": width},
    )
    statement = _query(method)
    params = {"values": query}
    rows = (await conn.execute(text(statement), params)).all()
    result = (await conn.execute(text(_EXPLAIN + statement), params)).scalar_one()[0]
    root = result["Plan"]
    plan = _node(root)
    if plan.rows != len(rows):
        raise RuntimeError("Query and analyzed plan have different cardinalities")
    if any(left.distance > right.distance for left, right in pairwise(rows)):
        raise RuntimeError("Distances were returned out of order")
    return Probe(
        ids=tuple(row.passage_id.int for row in rows),
        execution_us=round(result["Execution Time"] * 1000),
        hits=root["Shared Hit Blocks"],
        reads=root["Shared Read Blocks"],
        graph=plan.graph,
        plan=plan if save_plan else None,
    )
