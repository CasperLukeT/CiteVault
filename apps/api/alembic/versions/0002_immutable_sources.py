"""A publisher may transition a draft, never edit evidence in place."""

from alembic import op

revision = "0002"
down_revision = "0001"

SOURCE_TABLES = "policy_families, documents, document_files, sections, passages"


def upgrade() -> None:
    op.execute(f"REVOKE UPDATE ON {SOURCE_TABLES} FROM citevault_worker")
    op.execute("GRANT UPDATE (status) ON documents TO citevault_worker")
    # SELECT FOR UPDATE requires UPDATE on at least one column. The composite
    # foreign key prevents changing the key of a family that has editions.
    op.execute("GRANT UPDATE (family_key) ON policy_families TO citevault_worker")


def downgrade() -> None:
    op.execute("REVOKE UPDATE (status) ON documents FROM citevault_worker")
    op.execute("REVOKE UPDATE (family_key) ON policy_families FROM citevault_worker")
    op.execute(f"GRANT UPDATE ON {SOURCE_TABLES} TO citevault_worker")
