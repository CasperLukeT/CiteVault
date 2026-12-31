from collections.abc import Mapping
from dataclasses import dataclass
from uuid import UUID, uuid5

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncConnection

from citevault.domain.embedding import MODEL, EmbeddingInput, Vector
from citevault.domain.evidence import Edition, ParsedFile


@dataclass(frozen=True)
class VectorInput:
    passage_id: UUID
    item: EmbeddingInput


def passage_inputs(edition: Edition, parsed: ParsedFile) -> list[VectorInput]:
    return [
        VectorInput(
            uuid5(uuid5(edition.document_id, section.path), str(ordinal)),
            EmbeddingInput.document(
                f"{edition.code} / {edition.title} / {section.heading}", passage.content
            ),
        )
        for section in parsed.sections
        for ordinal, passage in enumerate(section.passages)
    ]


async def store_vectors(
    conn: AsyncConnection, items: list[VectorInput], vectors: Mapping[str, Vector]
) -> int:
    """Insert immutable vectors, including an upgrade of already published files."""
    if not items:
        return 0
    existing = await conn.execute(
        text("""
        SELECT passage_id, input_sha256 FROM passage_vectors
        WHERE model=:model AND passage_id=ANY(CAST(:ids AS uuid[]))
    """),
        {"model": MODEL, "ids": [item.passage_id for item in items]},
    )
    keys = {row.passage_id: row.input_sha256 for row in existing}
    if any(
        entry.passage_id in keys and keys[entry.passage_id] != entry.item.key for entry in items
    ):
        raise ValueError("A published passage has a different embedding input")
    pending = [
        {
            "id": entry.passage_id,
            "model": MODEL,
            "digest": entry.item.key,
            "values": list(vectors[entry.item.key]),
        }
        for entry in items
        if entry.passage_id not in keys
    ]
    if pending:
        await conn.execute(
            text("""
            INSERT INTO passage_vectors(passage_id,model,input_sha256,embedding)
            VALUES (:id,:model,:digest,CAST(CAST(:values AS real[]) AS vector(768)))
        """),
            pending,
        )
    return len(pending)
