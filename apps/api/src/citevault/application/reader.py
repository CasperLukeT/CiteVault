"""Read the same scoped library as the web app. Never call a remote model from a tool."""

import asyncio
import re
from collections.abc import Sequence
from dataclasses import dataclass

from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.library import policy_section
from citevault.adapters.db.session import read_scope
from citevault.adapters.llm.fixtures import MissingVector
from citevault.application.query import local_models
from citevault.application.retrieval import retrieve
from citevault.domain.embedding import EmbeddingInput
from citevault.domain.policy import Persona
from citevault.domain.reranking import QuestionTooLong
from citevault.domain.search import PassageMatch, Question
from citevault.domain.tools import (
    Excerpt,
    GetSection,
    PolicySection,
    Reference,
    SearchHit,
    SearchPolicies,
    SearchResults,
)
from citevault.rag.fusion import Cut
from citevault.rag.guardrails import MIN_SCORE, mentions_instructions
from citevault.rag.ranking import SECTION_BUDGET, rerank, unique_sections

_ATTACHMENT = re.compile(r"untrusted attachment|!\[|<\s*(?:img|iframe|script)\b", re.I)


def suitable(rows: Sequence[PassageMatch]) -> bool:
    # Filter the entire section. A match must be safe to follow through the second tool.
    if not rows:
        return False
    first = rows[0]
    fields = [first.document.title, first.heading, *(row.content for row in rows)]
    return not any(mentions_instructions(value) or _ATTACHMENT.search(value) for value in fields)


@dataclass(frozen=True)
class PolicyReader:
    engine: AsyncEngine
    persona: Persona

    async def search(self, args: SearchPolicies) -> SearchResults:
        request = Question(question=args.query)
        models = await asyncio.to_thread(local_models)
        if not models.reranker.supports(args.query):
            raise QuestionTooLong()
        try:
            vector = models.fixtures.lookup(EmbeddingInput.question(args.query))
        except MissingVector:
            vector = None
        [branch] = await retrieve(
            self.engine, self.persona, request, vector, include_superseded=args.include_superseded
        )
        ranking = await asyncio.to_thread(rerank, args.query, branch, Cut.STANDARD, models.reranker)
        hits = []
        for match in unique_sections(ranking.rows):
            score = ranking.scores[match.passage_id]
            if score < MIN_SCORE:
                break
            if not suitable(branch.parents[match.section_id]):
                continue
            hits.append(
                SearchHit(
                    source=Reference.from_match(match),
                    match=Excerpt.from_match(match),
                    rerank_score=score,
                )
            )
            if len(hits) == SECTION_BUDGET:
                break
        return SearchResults(
            retrieval="hybrid" if vector is not None else "keyword",
            include_superseded=args.include_superseded,
            hits=tuple(hits),
        )

    async def section(self, args: GetSection) -> PolicySection | None:
        # An immutable document ID is an explicit edition choice. RLS still filters the file.
        async with read_scope(self.engine, self.persona, history=True) as conn:
            rows = await policy_section(conn, args.document_id, args.section_query)
        if not suitable(rows):
            return None
        return PolicySection(
            source=Reference.from_match(rows[0]),
            passages=tuple(Excerpt.from_match(row) for row in rows),
        )
