"""Check the requested day against policy history visible to the reader."""

from datetime import UTC, datetime

from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.library import documents
from citevault.adapters.db.session import read_scope
from citevault.domain.policy import Persona
from citevault.domain.search import Question, Specific
from citevault.rag.edition_scope import edition_on, needs_status, scope_conflict

NO_EDITION = (
    "I couldn't confirm this edition for the chosen day. Check the policy and day "
    "in Search by date."
)


async def catalog_conflict(
    engine: AsyncEngine, persona: Persona, request: Question, *, before_live: bool = False
) -> str | None:
    scope = request.scope
    day = scope.effective_on if isinstance(scope, Specific) else None
    if day is None and not (before_live and needs_status(request)):
        return None
    today = datetime.now(UTC).date()
    if day is not None and day > today:
        return "Choose today or an earlier day in Search by date. Future rules can change."
    async with read_scope(engine, persona, history=True) as conn:
        visible = await documents(conn, scope.family)
    if isinstance(scope, Specific) and day is not None:
        selected = edition_on(visible, scope.family, day, today=today)
        if selected is None or selected.version != scope.version:
            # Unknown, inaccessible, before the first edition and stale all look the same.
            return NO_EDITION
    return scope_conflict(request, visible)
