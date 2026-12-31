"""Commit v2 between the actual keyword and cosine reads of a single user query."""

import pytest
from isolated import ImportDatabase
from sqlalchemy.ext.asyncio import AsyncConnection

from citevault.adapters.db.library import keyword_search
from citevault.adapters.db.publication import publish, save_draft
from citevault.adapters.db.vectors import passage_inputs, store_vectors
from citevault.adapters.llm.fixtures import FixtureProvider
from citevault.adapters.parsing import parse_public_source
from citevault.application import retrieval
from citevault.domain.embedding import EmbeddingInput
from citevault.domain.evidence import Edition
from citevault.domain.policy import DocumentStatus, Persona
from citevault.domain.search import Current, PassageMatch, Question
from citevault.seed import editions, source


@pytest.mark.integration
async def test_publication_between_sql_reads_cannot_mix_editions(
    imports: ImportDatabase, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider = FixtureProvider.load()
    old, new = [doc for doc in editions() if doc.family == "remote-work"]
    question = Question(
        question="What is the current monthly remote-work allowance?",
        scope=Current(family=old.family),
    )
    query = provider.lookup(EmbeddingInput.question(question.question))

    async def activate(doc: Edition) -> None:
        data = source(doc)
        parsed = parse_public_source(doc.source_type, data)
        async with imports.worker.begin() as writer:
            assert await save_draft(writer, doc, parsed.pages, data)
            assert await publish(writer, doc.document_id, parsed) == DocumentStatus.ACTIVE
            assert await store_vectors(writer, passage_inputs(doc, parsed), provider.vectors) > 0

    await activate(old)
    promoted = False

    async def cutover(
        conn: AsyncConnection,
        question: str,
        *,
        family: str | None,
        version: int | None,
        include_superseded: bool,
    ) -> list[PassageMatch]:
        nonlocal promoted
        hits = await keyword_search(
            conn, question, family=family, version=version, include_superseded=include_superseded
        )
        if not promoted:
            assert hits[0].document.id == old.document_id
            await activate(new)
            promoted = True
        return hits

    # Only the timing is controlled. Both reads and the promotion use real connections.
    monkeypatch.setattr(retrieval, "keyword_search", cutover)
    for expected in [old, new]:
        [branch] = await retrieval.retrieve(imports.reader, Persona.EMPLOYEE, question, query)
        assert promoted
        for rows in (
            branch.hits.fts,
            branch.hits.dense,
            [row for group in branch.parents.values() for row in group],
        ):
            assert rows
            assert {row.document.id for row in rows} == {expected.document_id}
            assert all(row.document.status == DocumentStatus.ACTIVE for row in rows)
