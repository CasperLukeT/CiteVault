"""Separate draft submission from publication and fence work with renewable leases."""

from alembic import op

revision = "0004"
down_revision = "0003"

_HR = "(current_setting('app.persona',true) = 'hr_security' AND current_setting('app.upload',true) = 'on')"
_DOCUMENT_FIELDS = "id,family_key,min_role,title,code,department,version,status,effective_from,source_type,file_sha256,page_count"
_JOB_FIELDS = "id,document_id,request_hash,state,stage,progress,attempts,max_attempts,next_attempt_at,created_at,updated_at,problem,embed_requested,vector_count"


def upgrade() -> None:
    op.execute("""
        CREATE TABLE ingestion_jobs (
            id uuid PRIMARY KEY,
            document_id uuid NOT NULL UNIQUE REFERENCES documents(id),
            request_hash text NOT NULL CHECK (request_hash ~ '^[0-9a-f]{64}$'),
            state text NOT NULL DEFAULT 'queued'
                CHECK (state IN ('queued','running','succeeded','failed','obsolete')),
            stage text NOT NULL DEFAULT 'waiting'
                CHECK (stage IN ('waiting','reading','embedding','publishing','done','failed')),
            progress integer NOT NULL DEFAULT 0 CHECK (progress BETWEEN 0 AND 100),
            attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0),
            max_attempts integer NOT NULL DEFAULT 3 CHECK (max_attempts BETWEEN 1 AND 5),
            next_attempt_at timestamptz NOT NULL DEFAULT statement_timestamp(),
            lease_token uuid,
            lease_expires_at timestamptz,
            created_at timestamptz NOT NULL DEFAULT statement_timestamp(),
            updated_at timestamptz NOT NULL DEFAULT statement_timestamp(),
            problem text CHECK (problem IN ('invalid_document','parse_timeout','provider_unavailable',
                'embedding_disabled','lease_expired','write_failed','internal_error')),
            embed_requested boolean NOT NULL DEFAULT false,
            vector_count integer NOT NULL DEFAULT 0 CHECK (vector_count >= 0),
            CHECK (attempts <= max_attempts),
            CHECK ((state='running') = (lease_token IS NOT NULL)),
            CHECK ((state='running') = (lease_expires_at IS NOT NULL)),
            CHECK ((state='queued' AND stage='waiting' AND progress=0 AND attempts<max_attempts) OR
                   (state='running' AND stage IN ('reading','embedding','publishing') AND progress BETWEEN 1 AND 99 AND attempts>0) OR
                   (state IN ('succeeded','obsolete') AND stage='done' AND progress=100 AND problem IS NULL) OR
                   (state='failed' AND stage='failed' AND progress<100 AND problem IS NOT NULL))
        )
    """)
    op.execute(
        "CREATE INDEX ingestion_ready ON ingestion_jobs(next_attempt_at,created_at) WHERE state='queued'"
    )
    op.execute(
        "CREATE INDEX ingestion_expired ON ingestion_jobs(lease_expires_at) WHERE state='running'"
    )
    op.execute("""
        CREATE TABLE embedding_cache (
            model text NOT NULL,
            input_sha256 text NOT NULL CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
            embedding vector(768) NOT NULL CHECK (abs(vector_norm(embedding)-1)<0.0001),
            PRIMARY KEY(model,input_sha256)
        )
    """)
    for table in ("ingestion_jobs", "embedding_cache"):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY worker_access ON {table} FOR ALL TO citevault_worker USING(true) WITH CHECK(true)"
        )
    op.execute("GRANT SELECT, INSERT ON embedding_cache TO citevault_worker")
    op.execute(
        "GRANT SELECT, UPDATE(state,stage,progress,attempts,next_attempt_at,lease_token,lease_expires_at,updated_at,problem,vector_count) ON ingestion_jobs TO citevault_worker"
    )

    # Intake may lock a family row but cannot change any column in it.
    op.execute("GRANT SELECT, INSERT, UPDATE(family_key) ON policy_families TO citevault_intake")
    op.execute(
        f"CREATE POLICY intake_read ON policy_families FOR SELECT TO citevault_intake USING ({_HR})"
    )
    op.execute(
        f"CREATE POLICY intake_create ON policy_families FOR INSERT TO citevault_intake WITH CHECK ({_HR})"
    )
    op.execute(
        f"CREATE POLICY intake_lock ON policy_families FOR UPDATE TO citevault_intake USING ({_HR}) WITH CHECK (false)"
    )
    op.execute(
        f"GRANT SELECT({_DOCUMENT_FIELDS}), INSERT({_DOCUMENT_FIELDS}) ON documents TO citevault_intake"
    )
    op.execute(
        f"CREATE POLICY intake_read ON documents FOR SELECT TO citevault_intake USING ({_HR})"
    )
    op.execute(f"""CREATE POLICY intake_create ON documents FOR INSERT TO citevault_intake
        WITH CHECK ({_HR} AND status='draft' AND effective_from <= CURRENT_DATE)
    """)
    op.execute("GRANT INSERT(document_id,content) ON document_files TO citevault_intake")
    op.execute(f"""CREATE POLICY intake_create ON document_files FOR INSERT TO citevault_intake
        WITH CHECK ({_HR} AND EXISTS (SELECT 1 FROM documents d WHERE d.id=document_files.document_id AND d.status='draft'))
    """)
    op.execute(
        f"GRANT SELECT({_JOB_FIELDS}), INSERT(id,document_id,request_hash,embed_requested) ON ingestion_jobs TO citevault_intake"
    )
    op.execute(
        f"CREATE POLICY intake_read ON ingestion_jobs FOR SELECT TO citevault_intake USING ({_HR})"
    )
    op.execute(f"""CREATE POLICY intake_create ON ingestion_jobs FOR INSERT TO citevault_intake
        WITH CHECK ({_HR} AND state='queued' AND attempts=0
            AND EXISTS (SELECT 1 FROM documents d WHERE d.id=ingestion_jobs.document_id AND d.status='draft'))
    """)


def downgrade() -> None:
    for table in ("document_files", "documents", "policy_families"):
        op.execute(f"DROP POLICY intake_create ON {table}")
    for table in ("documents", "policy_families"):
        op.execute(f"DROP POLICY intake_read ON {table}")
    op.execute("DROP POLICY intake_lock ON policy_families")
    op.execute("REVOKE INSERT(document_id,content) ON document_files FROM citevault_intake")
    op.execute(
        f"REVOKE SELECT({_DOCUMENT_FIELDS}),INSERT({_DOCUMENT_FIELDS}) ON documents FROM citevault_intake"
    )
    op.execute("REVOKE SELECT,INSERT,UPDATE(family_key) ON policy_families FROM citevault_intake")
    op.execute("DROP TABLE embedding_cache")
    op.execute("DROP TABLE ingestion_jobs")
