from dataclasses import dataclass
from time import perf_counter
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncConnection, AsyncEngine

from citevault.adapters.db.library import dense_search, keyword_search, parent_passages
from citevault.adapters.db.session import read_scope
from citevault.domain.embedding import Vector
from citevault.domain.policy import Persona
from citevault.domain.search import Current, PassageMatch, Question
from citevault.rag.fusion import Retrieval


@dataclass(frozen=True)
class Branch:
    version: int | None
    hits: Retrieval
    parents: dict[UUID, list[PassageMatch]]
    cover: list[PassageMatch]
    keyword_ms: float
    dense_ms: float
    cover_ms: float


async def _search(
    conn: AsyncConnection,
    request: Question,
    version: int | None,
    vector: Vector | None,
    *,
    evaluate: bool,
    include_superseded: bool,
) -> Branch:
    family = request.scope.family
    start = perf_counter()
    keywords = await keyword_search(
        conn,
        request.question,
        family=family,
        version=version,
        include_superseded=include_superseded,
    )
    lexical = perf_counter()
    dense = (
        await dense_search(
            conn, vector, family=family, version=version, include_superseded=include_superseded
        )
        if vector is not None
        else []
    )
    semantic = perf_counter()
    cover = (
        await keyword_search(
            conn,
            request.question,
            family=family,
            version=version,
            cover_density=True,
            include_superseded=include_superseded,
        )
        if evaluate
        else []
    )
    end = perf_counter()
    # Read the available parent rows in this same snapshot, then release the
    # connection before local scoring or remote inference begins.
    parents = await parent_passages(
        conn,
        {h.section_id for h in keywords + dense + cover},
        family=family,
        version=version,
        include_superseded=include_superseded,
    )
    return Branch(
        version,
        Retrieval(keywords, dense),
        parents,
        cover,
        1000 * (lexical - start),
        1000 * (semantic - lexical),
        1000 * (end - semantic),
    )


async def retrieve(
    engine: AsyncEngine,
    persona: Persona,
    request: Question,
    vector: Vector | None,
    *,
    evaluate: bool = False,
    include_superseded: bool = False,
) -> list[Branch]:
    specific = not isinstance(request.scope, Current)
    if specific and include_superseded:
        raise ValueError("An explicit edition cannot use unfiltered history")
    async with read_scope(engine, persona, history=specific or include_superseded) as conn:
        branches = []
        for i, version in enumerate(request.versions):
            if request.omit_earlier_evidence and i == 0:
                # The missing edition never reaches scoring, expanded context or diagnostics.
                branches.append(Branch(version, Retrieval([], []), {}, [], 0, 0, 0))
            else:
                branches.append(
                    await _search(
                        conn,
                        request,
                        version,
                        vector,
                        evaluate=evaluate,
                        include_superseded=include_superseded,
                    )
                )
        return branches
