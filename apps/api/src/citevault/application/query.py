from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.library import keyword_search
from citevault.adapters.db.session import read_scope
from citevault.domain.policy import Persona
from citevault.domain.search import Answer, Current, Question
from citevault.rag.evidence import answer_from


async def query(engine: AsyncEngine, persona: Persona, request: Question) -> Answer:
    history = not isinstance(request.scope, Current)
    async with read_scope(engine, persona, history=history) as conn:
        rankings = [
            await keyword_search(
                conn, request.question, family=request.scope.family, version=version
            )
            for version in request.versions
        ]
    if request.omit_earlier_evidence:
        rankings[0] = []
    return answer_from(request, rankings)
