from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection

from citevault.domain.search import Document, PassageMatch

_DOCUMENT_COLUMNS = """
    d.id, d.family_key AS family, d.title, d.code, d.department, d.min_role,
    d.version, d.status, d.effective_from, d.page_count, d.source_type, d.file_sha256
"""


@dataclass(frozen=True)
class DocumentFile:
    document: Document
    content: bytes


def _document(row: RowMapping) -> Document:
    return Document.model_validate({key: row[key] for key in Document.model_fields})


async def documents(conn: AsyncConnection, family: str | None = None) -> list[Document]:
    result = await conn.execute(
        text(f"""
            SELECT {_DOCUMENT_COLUMNS} FROM documents d
            WHERE (CAST(:family AS text) IS NULL OR d.family_key = :family)
            ORDER BY d.title, d.family_key, d.version DESC
        """),
        {"family": family},
    )
    return [_document(row) for row in result.mappings()]


async def document_file(conn: AsyncConnection, document_id: UUID) -> DocumentFile | None:
    result = await conn.execute(
        text(f"""
            SELECT {_DOCUMENT_COLUMNS}, f.content FROM documents d
            JOIN document_files f ON f.document_id=d.id WHERE d.id=:doc
        """),
        {"doc": document_id},
    )
    row = result.mappings().one_or_none()
    return DocumentFile(_document(row), row["content"]) if row else None


async def family_by_id(conn: AsyncConnection, document_id: UUID) -> str | None:
    result = await conn.scalar(
        text("SELECT family_key FROM documents WHERE id=:id"), {"id": document_id}
    )
    return str(result) if result is not None else None


async def keyword_search(
    conn: AsyncConnection,
    question: str,
    *,
    family: str | None,
    version: int | None,
    limit: int = 25,
) -> list[PassageMatch]:
    # Reuse PostgreSQL's lexemes so punctuation cannot inject query operators.
    result = await conn.execute(
        text(f"""
            WITH tokens AS (
                SELECT unnest(tsvector_to_array(to_tsvector('english', :question))) AS token
            ), query AS (
                SELECT string_agg(quote_literal(token), ' | ' ORDER BY token)::tsquery AS terms FROM tokens
            )
            SELECT {_DOCUMENT_COLUMNS}, p.id AS passage_id, s.id AS section_id, s.section_path,
                   s.heading, p.kind, p.content, p.ordinal, p.page, p.bounds,
                   ts_rank(p.tsv, q.terms, 32) AS fts_score
            FROM passages p
            JOIN sections s ON p.section_id = s.id
            JOIN documents d ON s.document_id = d.id
            CROSS JOIN query q
            WHERE p.tsv @@ q.terms
              AND (CAST(:family AS text) IS NULL OR d.family_key = :family)
              AND ((CAST(:version AS integer) IS NULL AND d.status = 'active') OR d.version = :version)
            ORDER BY fts_score DESC, d.family_key, d.version DESC, s.ordinal, p.ordinal
            LIMIT :limit
        """),
        {"question": question, "family": family, "version": version, "limit": limit},
    )
    return [
        PassageMatch.model_validate(
            {
                "document": _document(row),
                **{k: row[k] for k in PassageMatch.model_fields if k != "document"},
            }
        )
        for row in result.mappings()
    ]
