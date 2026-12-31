"""Store the source file, version and extracted evidence under the same access rule."""

from alembic import op

revision = "0001"
down_revision = None

TABLES = ("policy_families", "documents", "document_files", "sections", "passages")


def upgrade() -> None:
    op.execute("CREATE TYPE persona AS ENUM ('employee', 'manager', 'hr_security')")
    op.execute("""
        CREATE TABLE policy_families (
            family_key text PRIMARY KEY CHECK (family_key ~ '^[a-z][a-z0-9-]{1,63}$'),
            min_role persona NOT NULL,
            UNIQUE (family_key, min_role)
        )
    """)
    op.execute("""
        CREATE TABLE documents (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            family_key text NOT NULL,
            min_role persona NOT NULL,
            title text NOT NULL CHECK (length(title) BETWEEN 1 AND 160),
            code text NOT NULL CHECK (code ~ '^[A-Z]{2,6}-[0-9]{2,6}$'),
            department text NOT NULL CHECK (department IN ('hr','finance','it','security','engineering')),
            version integer NOT NULL CHECK (version > 0),
            status text NOT NULL CHECK (status IN ('draft','active','superseded','archived')),
            effective_from date NOT NULL,
            source_type text NOT NULL CHECK (source_type IN ('pdf','markdown')),
            file_sha256 text NOT NULL CHECK (file_sha256 ~ '^[0-9a-f]{64}$'),
            page_count integer NOT NULL CHECK (page_count BETWEEN 1 AND 40),
            created_at timestamptz NOT NULL DEFAULT now(),
            UNIQUE (family_key, version),
            UNIQUE (id, file_sha256),
            FOREIGN KEY (family_key, min_role) REFERENCES policy_families(family_key, min_role)
        )
    """)
    op.execute(
        "CREATE UNIQUE INDEX one_active_per_family ON documents(family_key) WHERE status = 'active'"
    )
    op.execute("""
        CREATE TABLE document_files (
            document_id uuid PRIMARY KEY,
            content bytea NOT NULL CHECK (octet_length(content) BETWEEN 1 AND 10485760),
            file_sha256 text GENERATED ALWAYS AS (encode(sha256(content), 'hex')) STORED,
            FOREIGN KEY (document_id, file_sha256) REFERENCES documents(id, file_sha256) ON DELETE CASCADE
        )
    """)
    op.execute("""
        CREATE TABLE sections (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            document_id uuid NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
            section_path text NOT NULL CHECK (length(section_path) > 0),
            heading text NOT NULL,
            content text NOT NULL,
            ordinal integer NOT NULL CHECK (ordinal >= 0),
            UNIQUE (document_id, section_path),
            UNIQUE (document_id, ordinal)
        )
    """)
    op.execute("""
        CREATE TABLE passages (
            id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
            section_id uuid NOT NULL REFERENCES sections(id) ON DELETE CASCADE,
            ordinal integer NOT NULL CHECK (ordinal >= 0),
            kind text NOT NULL CHECK (kind IN ('paragraph', 'table_row')),
            header text NOT NULL,
            content text NOT NULL CHECK (length(content) > 0),
            page integer NOT NULL CHECK (page BETWEEN 1 AND 40),
            bounds jsonb CHECK (jsonb_typeof(bounds) = 'array' AND jsonb_array_length(bounds) = 4),
            tsv tsvector GENERATED ALWAYS AS (
                setweight(to_tsvector('english', header), 'B') ||
                setweight(to_tsvector('english', content), 'A')
            ) STORED,
            UNIQUE (section_id, ordinal)
        )
    """)
    op.execute("CREATE INDEX passages_keywords ON passages USING gin(tsv)")

    for table in TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(f"GRANT SELECT, INSERT, UPDATE ON {table} TO citevault_worker")
        op.execute(
            f"CREATE POLICY ingest ON {table} FOR ALL TO citevault_worker USING (true) WITH CHECK (true)"
        )
        if table != "policy_families":
            op.execute(f"GRANT SELECT ON {table} TO citevault_app")

    op.execute("""
        CREATE POLICY read_documents ON documents FOR SELECT TO citevault_app USING (
            min_role <= CASE current_setting('app.persona', true)
                WHEN 'employee' THEN 'employee'::persona
                WHEN 'manager' THEN 'manager'::persona
                WHEN 'hr_security' THEN 'hr_security'::persona
            END
            AND effective_from <= CURRENT_DATE
            AND (status = 'active' OR
                (status = 'superseded' AND current_setting('app.history', true) = 'on'))
        )
    """)
    for child in ("document_files", "sections"):
        op.execute(f"""
            CREATE POLICY read_by_document ON {child} FOR SELECT TO citevault_app
            USING (EXISTS (SELECT 1 FROM documents d WHERE d.id = {child}.document_id))
        """)
    op.execute("""
        CREATE POLICY read_by_section ON passages FOR SELECT TO citevault_app
        USING (EXISTS (SELECT 1 FROM sections s WHERE s.id = passages.section_id))
    """)


def downgrade() -> None:
    for table in reversed(TABLES):
        op.execute(f"DROP TABLE {table}")
    op.execute("DROP TYPE persona")
