from collections.abc import Collection, Mapping

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from citevault.adapters.db.jobs import lock_lease
from citevault.domain.embedding import MODEL, Vector
from citevault.domain.ingestion import Lease


async def _lookup(conn: AsyncConnection, keys: Collection[str]) -> dict[str, Vector]:
    if not keys:
        return {}
    # Reuse frozen seed vectors too. Never expose this unscoped lookup to search.
    rows = await conn.execute(
        text("""
        SELECT DISTINCT ON(input_sha256) input_sha256,embedding::real[] FROM (
            SELECT input_sha256,embedding,0 AS priority FROM embedding_cache
            WHERE model=:model AND input_sha256=ANY(CAST(:keys AS text[]))
            UNION ALL
            SELECT input_sha256,embedding,1 AS priority FROM passage_vectors
            WHERE model=:model AND input_sha256=ANY(CAST(:keys AS text[]))
        ) AS matches ORDER BY input_sha256,priority
    """),
        {"model": MODEL, "keys": list(keys)},
    )
    return {row.input_sha256: tuple(row.embedding) for row in rows}


async def cached(engine: AsyncEngine, keys: Collection[str]) -> dict[str, Vector]:
    async with engine.connect() as conn:
        return await _lookup(conn, keys)


async def remember(
    engine: AsyncEngine, lease: Lease, values: Mapping[str, Vector]
) -> dict[str, Vector]:
    if not values:
        return {}
    async with engine.begin() as conn:
        await lock_lease(conn, lease)
        await conn.execute(
            text("""
            INSERT INTO embedding_cache (model,input_sha256,embedding)
            VALUES (:model,:key,CAST(CAST(:values AS real[]) AS vector(768)))
            ON CONFLICT DO NOTHING
        """),
            [{"model": MODEL, "key": key, "values": list(values[key])} for key in sorted(values)],
        )
        # Two jobs may have identical content. Use the same stored vector in both.
        result = await _lookup(conn, values.keys())
        await lock_lease(conn, lease)
        return result
