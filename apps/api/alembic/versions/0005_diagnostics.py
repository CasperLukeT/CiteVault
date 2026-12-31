"""Store operational counts separately from the library and serialize daily live admissions."""

from alembic import op

revision = "0005"
down_revision = "0004"


def upgrade() -> None:
    op.execute("""
        CREATE TABLE query_traces (
            id uuid PRIMARY KEY,
            created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
            persona persona NOT NULL,
            channel text NOT NULL CHECK (channel IN ('json','stream')),
            scope text NOT NULL CHECK (scope IN ('current','version','compare')),
            outcome text NOT NULL CHECK (outcome IN (
                'verified','linked','partial','abstained','interrupted','provider_unavailable',
                'rate_limited','internal_error'
            )),
            gate text CHECK (gate IN ('ready','partial','blocked','weak','conflict','too_long')),
            embedding text CHECK (embedding IN ('live','recorded','unavailable')),
            generation text CHECK (generation IN ('live','recorded')),
            rewritten boolean NOT NULL,
            input_flag boolean NOT NULL,
            source_flag boolean NOT NULL,
            candidates integer NOT NULL CHECK (candidates >= 0),
            selected integer NOT NULL CHECK (selected BETWEEN 0 AND candidates),
            citations integer NOT NULL CHECK (citations >= 0),
            rejected_claims integer NOT NULL CHECK (rejected_claims >= 0),
            reported_live_tokens integer NOT NULL CHECK (reported_live_tokens >= 0),
            elapsed_ms integer NOT NULL CHECK (elapsed_ms >= 0)
        )
    """)
    op.execute("CREATE INDEX traces_created_at ON query_traces(created_at DESC)")
    op.execute("""
        CREATE TABLE live_admissions (
            id uuid PRIMARY KEY,
            utc_day date NOT NULL DEFAULT (statement_timestamp() AT TIME ZONE 'UTC')::date
        )
    """)
    op.execute("CREATE INDEX admissions_day ON live_admissions(utc_day)")
    for table in ("query_traces", "live_admissions"):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY review_counts ON {table} FOR SELECT TO citevault_owner USING (true)"
        )
    op.execute("""
        GRANT INSERT (id,persona,channel,scope,outcome,gate,embedding,generation,rewritten,
            input_flag,source_flag,candidates,selected,citations,rejected_claims,reported_live_tokens,
            elapsed_ms) ON query_traces TO citevault_audit
    """)
    op.execute(
        "CREATE POLICY append_trace ON query_traces FOR INSERT TO citevault_audit WITH CHECK (true)"
    )
    op.execute("GRANT INSERT(id),SELECT(utc_day) ON live_admissions TO citevault_audit")
    today = "utc_day=(statement_timestamp() AT TIME ZONE 'UTC')::date"
    op.execute(
        f"CREATE POLICY count_today ON live_admissions FOR SELECT TO citevault_audit USING ({today})"
    )
    op.execute(
        f"CREATE POLICY admit_today ON live_admissions FOR INSERT TO citevault_audit WITH CHECK ({today})"
    )


def downgrade() -> None:
    op.execute("DROP TABLE live_admissions")
    op.execute("DROP TABLE query_traces")
