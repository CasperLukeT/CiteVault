from dataclasses import dataclass
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.engine import RowMapping
from sqlalchemy.ext.asyncio import AsyncConnection

from citevault.domain.embedding import MODEL, Vector
from citevault.domain.search import Document, PassageMatch

_DOCUMENT_COLUMNS = """
    d.id, d.family_key AS family, d.title, d.code, d.department, d.min_role,
    d.version, d.status, d.effective_from, d.page_count, d.source_type, d.file_sha256
"""

_PASSAGE_COLUMNS = f"""
    {_DOCUMENT_COLUMNS}, p.id AS passage_id, s.id AS section_id, s.section_path,
    s.heading, p.kind, p.content, p.ordinal, p.page, p.bounds
"""
_SCOPE = """
    (CAST(:family AS text) IS NULL OR d.family_key = :family)
    AND (
        (CAST(:version AS integer) IS NULL AND
            (d.status='active' OR (:history AND d.status='superseded')))
        OR d.version = :version
    )
"""


@dataclass(frozen=True)
class DocumentFile:
    document: Document
    content: bytes


def _document(row: RowMapping) -> Document:
    return Document.model_validate({key: row[key] for key in Document.model_fields})


def _passage(row: RowMapping) -> PassageMatch:
    return PassageMatch.model_validate(
        {
            "document": _document(row),
            **{k: row[k] for k in PassageMatch.model_fields if k in row},
        }
    )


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
    cover_density: bool = False,
    include_superseded: bool = False,
) -> list[PassageMatch]:
    # Reuse PostgreSQL's lexemes so punctuation cannot inject query operators.
    rank_function = "ts_rank_cd" if cover_density else "ts_rank"
    result = await conn.execute(
        text(f"""
            WITH tokens AS (
                SELECT unnest(tsvector_to_array(to_tsvector('english', :question))) AS token
            ), query AS (
                SELECT string_agg(quote_literal(token), ' | ' ORDER BY token)::tsquery AS terms FROM tokens
            )
            SELECT {_PASSAGE_COLUMNS}, {rank_function}(p.tsv, q.terms, 32) AS fts_score
            FROM passages p
            JOIN sections s ON p.section_id = s.id
            JOIN documents d ON s.document_id = d.id
            CROSS JOIN query q
            WHERE p.tsv @@ q.terms
              AND {_SCOPE}
            ORDER BY fts_score DESC, d.family_key, d.version DESC, s.ordinal, p.ordinal
            LIMIT :limit
        """),
        {
            "question": question,
            "family": family,
            "version": version,
            "limit": limit,
            "history": include_superseded,
        },
    )
    return [_passage(row) for row in result.mappings()]


async def dense_search(
    conn: AsyncConnection,
    vector: Vector,
    *,
    family: str | None,
    version: int | None,
    limit: int = 25,
    include_superseded: bool = False,
) -> list[PassageMatch]:
    # Exact cosine distance is the reference for a library of this size.
    result = await conn.execute(
        text(f"""
        SELECT {_PASSAGE_COLUMNS},
            1 - (v.embedding <=> CAST(CAST(:values AS real[]) AS vector(768))) AS dense_score
        FROM passage_vectors v
        JOIN passages p ON p.id=v.passage_id
        JOIN sections s ON p.section_id=s.id
        JOIN documents d ON d.id=s.document_id
        WHERE v.model=:model AND {_SCOPE}
        ORDER BY dense_score DESC,d.family_key,d.version DESC,s.ordinal,p.ordinal
        LIMIT :limit
    """),
        {
            "model": MODEL,
            "values": list(vector),
            "history": include_superseded,
            "family": family,
            "version": version,
            "limit": limit,
        },
    )
    return [_passage(row) for row in result.mappings()]


async def parent_passages(
    conn: AsyncConnection,
    sections: set[UUID],
    *,
    family: str | None,
    version: int | None,
    include_superseded: bool = False,
) -> dict[UUID, list[PassageMatch]]:
    if not sections:
        return {}
    rows = await conn.execute(
        text(f"""
        SELECT {_PASSAGE_COLUMNS}
        FROM passages p JOIN sections s ON p.section_id=s.id
        JOIN documents d ON d.id=s.document_id
        WHERE p.section_id=ANY(CAST(:sections AS uuid[])) AND {_SCOPE}
        ORDER BY s.id,p.ordinal
    """),
        {
            "sections": list(sections),
            "family": family,
            "version": version,
            "history": include_superseded,
        },
    )
    result: dict[UUID, list[PassageMatch]] = {}
    for row in rows.mappings():
        match = _passage(row)
        result.setdefault(match.section_id, []).append(match)
    return result


async def policy_section(
    conn: AsyncConnection, document_id: UUID, section_query: str
) -> list[PassageMatch]:
    """An exact path takes precedence. A repeated heading is ambiguous across split sections."""
    rows = (
        await conn.execute(
            text("""
        SELECT s.id,s.section_path FROM sections s
        WHERE s.document_id=:doc
          AND (s.section_path=:query OR lower(s.heading)=lower(:query))
        ORDER BY (s.section_path=:query) DESC,s.ordinal
        LIMIT 2
    """),
            {"doc": document_id, "query": section_query},
        )
    ).all()
    if not rows or (len(rows) > 1 and rows[0].section_path != section_query):
        return []
    key = rows[0].id
    groups = await parent_passages(conn, {key}, family=None, version=None, include_superseded=True)
    return groups.get(key, [])
