"""The audit connection has no access to the policy library or stored traces."""

from dataclasses import asdict
from datetime import datetime
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.domain.diagnostics import QueryTrace


async def reserve_live(engine: AsyncEngine, trace_id: UUID, limit: int) -> bool:
    if limit <= 0:
        return False
    async with engine.begin() as conn:
        # Count in a second statement, after the previous reservation has committed.
        # PostgreSQL READ COMMITTED gives this statement a fresh snapshot.
        await conn.exec_driver_sql("SELECT pg_advisory_xact_lock(318412,1)")
        accepted = await conn.scalar(
            text("""
            INSERT INTO live_admissions(id)
            SELECT :id WHERE (
                SELECT count(*) FROM live_admissions
                WHERE utc_day=(statement_timestamp() AT TIME ZONE 'UTC')::date
            ) < :cap
            RETURNING utc_day
        """),
            {"id": trace_id, "cap": limit},
        )
    return accepted is not None


async def append_trace(engine: AsyncEngine, trace: QueryTrace) -> None:
    fields = asdict(trace)
    del fields["_start"]
    async with engine.begin() as conn:
        await conn.execute(
            text("""
            INSERT INTO query_traces (
                id,persona,channel,scope,outcome,gate,embedding,generation,rewritten,
                input_flag,source_flag,candidates,selected,citations,rejected_claims,
                reported_live_tokens,elapsed_ms
            ) VALUES (
                :id,:persona,:channel,:scope,:outcome,:gate,:embedding,:generation,:rewritten,
                :input_flag,:source_flag,:candidates,:selected,:citations,:rejected_claims,
                :reported_live_tokens,:elapsed_ms
            )
        """),
            fields,
        )


async def summary(
    owner: AsyncEngine, since: datetime, trace_id: UUID | None
) -> list[dict[str, object]]:
    async with owner.begin() as conn:
        await conn.exec_driver_sql("SET TRANSACTION READ ONLY")
        if trace_id:
            query = await conn.execute(
                text("SELECT * FROM query_traces WHERE id=:id"), {"id": trace_id}
            )
        else:
            query = await conn.execute(
                text("""
                SELECT outcome,coalesce(generation,'none') AS generation,
                       count(*) AS requests, sum(reported_live_tokens) AS reported_live_tokens,
                       percentile_disc(0.5) WITHIN GROUP (ORDER BY elapsed_ms) AS p50_ms,
                       percentile_disc(0.95) WITHIN GROUP (ORDER BY elapsed_ms) AS p95_ms
                FROM query_traces WHERE created_at>=:since
                GROUP BY outcome,generation ORDER BY outcome,generation
            """),
                {"since": since},
            )
        return [dict(row) for row in query.mappings()]
