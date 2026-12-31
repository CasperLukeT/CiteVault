"""Store passage embeddings with the same visibility as their source passage."""

from alembic import op

revision = "0003"
down_revision = "0002"


def upgrade() -> None:
    op.execute("""
        CREATE TABLE passage_vectors (
            passage_id uuid NOT NULL REFERENCES passages(id) ON DELETE CASCADE,
            model text NOT NULL,
            input_sha256 text NOT NULL CHECK (input_sha256 ~ '^[0-9a-f]{64}$'),
            embedding vector(768) NOT NULL CHECK (abs(vector_norm(embedding) - 1) < 0.0001),
            PRIMARY KEY (passage_id, model)
        )
    """)
    op.execute("CREATE INDEX vector_input ON passage_vectors (model, input_sha256)")
    op.execute("ALTER TABLE passage_vectors ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE passage_vectors FORCE ROW LEVEL SECURITY")
    op.execute("GRANT SELECT, INSERT ON passage_vectors TO citevault_worker")
    op.execute("GRANT SELECT ON passage_vectors TO citevault_app")
    op.execute("""
        CREATE POLICY ingest_vectors ON passage_vectors FOR ALL TO citevault_worker
        USING (true) WITH CHECK (true)
    """)
    op.execute("""
        CREATE POLICY read_by_passage ON passage_vectors FOR SELECT TO citevault_app
        USING (EXISTS (SELECT 1 FROM passages p WHERE p.id = passage_vectors.passage_id))
    """)


def downgrade() -> None:
    op.execute("DROP TABLE passage_vectors")
