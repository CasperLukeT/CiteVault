"""A cited interval needs the whole scale and both statements that define its use."""

import re
from collections.abc import Sequence
from dataclasses import dataclass

from citevault.domain.assistance import TableKind, TableLookup
from citevault.domain.search import PassageMatch
from citevault.rag.intervals import interval, lookup, table_kind


@dataclass(frozen=True)
class Conditions:
    heading: str
    instruction: str
    scope: str


# An unfamiliar eligibility clause needs a fresh review. The rows, cutoffs
# and all values in the answer come from the reader's search results.
CONDITIONS: dict[TableKind, Conditions] = {
    "purchase": Conditions(
        "Approval matrix",
        "Use the purchase total in USD. The approving manager must be independent of the requester.",
        "These limits apply to the total purchase price including tax and delivery. "
        "A series of orders for the same project counts as one commitment.",
    ),
    "service": Conditions(
        "Annual entitlement",
        "Service is measured on January 1. Part-time entitlements follow contracted weekly hours.",
        "Allotments below apply to full-time staff for a complete calendar year. "
        "People Operations prorates a partial year using days of employment.",
    ),
}


@dataclass(frozen=True)
class TableMatch:
    point: TableLookup
    row: PassageMatch
    instruction: PassageMatch
    scope: PassageMatch


def _complete_rows(
    sources: Sequence[PassageMatch], kind: TableKind
) -> tuple[PassageMatch, ...] | None:
    choices = [p for p in sources if p.kind == "table_row" and table_kind(p.content) == kind]
    if not choices:
        return None
    first = choices[0]
    rows = sorted(
        (p for p in sources if p.section_id == first.section_id and p.kind == "table_row"),
        key=lambda p: p.ordinal,
    )
    if len(choices) != len(rows) or any(p.section_id != first.section_id for p in choices):
        return None

    # No gaps, overlaps, early open-ended ranges, mixed editions or unlabeled rows.
    start: int | None = 1 if kind == "purchase" else 0
    for ordinal, row in enumerate(rows, 1):
        band = interval(row.content)
        if (
            band is None
            or band.kind != kind
            or band.start != start
            or row.ordinal != ordinal
            or row.document != first.document
            or row.heading != CONDITIONS[kind].heading
            or row.section_path != first.section_path
            or row.page != first.page
            or row.bounds is None
        ):
            return None
        start = band.stop
    return tuple(rows) if start is None else None


def select_interval(point: TableLookup, sources: Sequence[PassageMatch]) -> TableMatch | None:
    rows = _complete_rows(sources, point.kind)
    if not rows:
        return None
    chosen = next((p for p in rows if (band := interval(p.content)) and band.includes(point)), None)
    if chosen is None:
        return None
    expected = CONDITIONS[point.kind]
    same_page = [p for p in sources if p.document == chosen.document and p.page == chosen.page]
    instructions = [
        p for p in same_page if p.section_id == chosen.section_id and p.kind != "table_row"
    ]
    intro_path = chosen.section_path.split(".")[0] + ".0"
    intro = [p for p in same_page if p.section_path == intro_path]
    if len(instructions) != 1 or len(intro) != 1:
        return None
    instruction, scope = instructions[0], intro[0]
    if (
        instruction.content != expected.instruction
        or scope.content != expected.scope
        or instruction.heading != expected.heading
        or instruction.section_path != chosen.section_path
        or scope.section_id == chosen.section_id
        or any(p.ordinal or p.kind != "paragraph" or p.bounds is None for p in (scope, instruction))
    ):
        return None
    return TableMatch(point, chosen, instruction, scope)


def _literal_question(question: str, hit: PassageMatch) -> bool:
    # A reader may name a complete band instead of presenting a single amount.
    # Require the actual label and check any policy code against the cited file.
    label = hit.content.partition(" | ")[0].partition(": ")[2].lower()
    text = " ".join(question.lower().split())
    if not label or text.count(label) != 1 or interval(hit.content) is None:
        return False
    rest = text.replace(label, " ").replace(hit.document.code.lower(), " ")
    if re.search(r"[^a-z .?,]", rest):
        return False
    terms = set(re.findall("[a-z]+", rest))
    common = set("a an and band for in is lists of the what which who".split())
    if table_kind(hit.content) == "purchase":
        keys = {"approver", "approves", "evidence"}
        return bool(terms & keys) and terms <= common | keys
    return bool(terms & {"leave", "notice"}) and terms <= common | {
        "annual",
        "leave",
        "notice",
        "period",
        "standard",
    }


def supports_row(question: str, hit: PassageMatch, sources: Sequence[PassageMatch]) -> bool:
    if hit.kind != "table_row":
        return True
    point = lookup(question)
    if point is None:
        return table_kind(hit.content) is None or _literal_question(question, hit)
    chosen = select_interval(point, sources)
    return chosen is not None and chosen.row == hit
