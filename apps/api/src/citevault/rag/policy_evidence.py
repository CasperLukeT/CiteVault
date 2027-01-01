"""Read bounded policy structures from the current search, independently of model prose.

These checks have no access to examples, case identifiers or the document store.
A weak search still cannot send passages to a model.
"""

import re
from collections.abc import Sequence
from dataclasses import dataclass

from citevault.domain.assistance import EvidenceRule, Gate, TableLookup
from citevault.domain.events import SearchTrace
from citevault.domain.policy import DocumentStatus
from citevault.domain.search import Answer, Compare, Evidence, PassageMatch, Question
from citevault.rag.edition_scope import EDITION
from citevault.rag.evidence import amount_in, describe
from citevault.rag.guardrails import MAX_CONTEXT_CHARACTERS, assess, signals
from citevault.rag.interval_evidence import TableMatch, select_interval, supports_row
from citevault.rag.intervals import lookup, table_kind
from citevault.rag.prompts import ordered_sources
from citevault.rag.verification import check_scope, unsafe_excerpt


@dataclass(frozen=True)
class Resolution:
    rule: EvidenceRule
    answer: Answer
    table_lookup: TableLookup | None = None


_CONNECTORS = frozenset(
    "a an and are can could current do for from get how i in is it me my of on per please "
    "policy show the to under we what which would".split()
)


def _terms(text: str) -> set[str]:
    return set(re.findall(r"[^\W_]+", text.casefold())) - _CONNECTORS


_LODGING = {"hotel", "hotels", "accommodation", "lodging"}
_ABROAD = {"abroad", "overseas", "international"}
_CAP = {"limit", "maximum", "cap", "much"}
_CURRENCY = {"$": "usd", "€": "eur", "£": "gbp"}


def _nightly_cap(text: str, selected: Sequence[PassageMatch]) -> Answer | None:
    words = _terms(text)
    if not words & _CAP or not words & _LODGING:
        return None
    international = bool(words & _ABROAD)
    if international == ("domestic" in words):
        return None
    category = "International lodging" if international else "Domestic lodging"
    # Match the entire category and every qualifier. A more specific item,
    # other currency, unstated geography or conflicting period is not a match.
    rows = [
        Evidence(index=1, source=source, amount=amount)
        for source in selected
        if (amount := amount_in(source)) and amount.category == category
    ]
    if len(rows) != 1:
        return None
    row = rows[0]
    amount = row.amount
    assert amount is not None
    if amount.period != "Per night":
        return None
    residual = (
        words
        - _CAP
        - _ABROAD
        - _LODGING
        - {
            "domestic",
            "night",
            "nightly",
            "reimbursed",
            "reimbursement",
            "expense",
            "business",
            "travel",
            amount.currency.casefold(),
        }
    )
    if residual or any(
        sign in text and code != amount.currency.casefold() for sign, code in _CURRENCY.items()
    ):
        return None
    return Answer(
        status="verified",
        answer=describe(row) + " The cap alone does not establish eligibility.",
        evidence=(row,),
    )


_ABSENCE = re.compile(
    r"Type of absence: (?P<subject>[^|]+) \| Allowance: [1-9]\d* (?:working |calendar )?"
    r"(?P<unit>day|hour)s? \| Send request to: [^|]+"
)
_FREQUENCY = re.compile(
    r"The listed allowance is per (?P<period>event|incident|case|year|month|week|day)\.", re.I
)


def _wrong_unit(words: set[str], unit: str) -> bool:
    return any(
        name != unit and (name in words or name + "s" in words)
        for name in ("hour", "day", "week", "month", "year")
    )


def unsupported_allowance(text: str, base: Answer) -> bool:
    """A matching absence row alone cannot establish an annual total or a unit conversion."""
    if base.status != "linked":
        return False
    for evidence in base.evidence:
        row = _ABSENCE.fullmatch(evidence.source.content)
        if not row:
            continue
        period = re.search(r"\bper\s+[\w-]+", text, re.I)
        if period and period[0].casefold() not in base.answer.casefold():
            return True
        remaining = text.replace(period[0], "") if period else text
        words = _terms(remaining)
        if words & {"annually", "annual", "yearly", "monthly", "weekly"} or _wrong_unit(
            words, row["unit"]
        ):
            return True
    return False


def _allowance(text: str, selected: Sequence[PassageMatch], base: Answer) -> Answer | None:
    words = _terms(text)
    if not re.search(r"\bper\b", text, re.I):
        return None
    rows = []
    for source in selected:
        if source.kind != "table_row" or not source.bounds:
            continue
        row = _ABSENCE.fullmatch(source.content)
        if row and re.search(r"\b" + re.escape(row["subject"]) + r"\b", text, re.I):
            rows.append((source, row["subject"], row["unit"]))
    if len(rows) != 1:
        return None
    hit, subject, unit = rows[0]
    # The introductory sentence has to belong to this particular table.
    prose = [
        p
        for p in selected
        if p.document.id == hit.document.id
        and p.section_id == hit.section_id
        and p.kind == "paragraph"
    ]
    if len(prose) != 1 or prose[0].ordinal >= hit.ordinal:
        return None
    note = prose[0]
    if len(base.evidence) > 1 or any(
        e.source.passage_id not in {hit.passage_id, note.passage_id} for e in base.evidence
    ):
        return None
    phrases = re.split(r"(?<=[.!?])\s+", note.content)
    matches = [m for phrase in phrases if (m := _FREQUENCY.fullmatch(phrase))]
    if len(matches) != 1 or len(re.findall(r"\bper\b", note.content, re.I)) != 1:
        return None
    rule = matches[0]
    period = rule["period"].casefold()
    requested = re.findall(r"\bper ([\w-]+)", text.casefold())
    if requested != [period] or _wrong_unit(words - {period}, unit):
        return None
    if "paid" in words and "paid" not in _terms(hit.heading):
        return None
    if "special" in words and "special" not in _terms(hit.heading):
        return None
    if (
        words
        - _terms(subject)
        - {
            period,
            "time",
            "take",
            "paid",
            "special",
            "leave",
            "allowance",
            "much",
            "many",
            "days",
            "hours",
            "who",
            "handles",
            "request",
            "send",
            "where",
        }
    ):
        return None
    return Answer(
        status="linked",
        answer=f"{hit.content} [1] {rule[0]} [2]",
        evidence=(Evidence(index=1, source=hit), Evidence(index=2, source=note)),
    )


_FILING = re.compile(r"Filing (?:a|an|the) (?P<object>[a-z]+)", re.I)
_WINDOW = re.compile(
    r"(?:Attach [\w -]+ and )?(?:submit|file) (?:a|an|the) (?P<object>[a-z]+) "
    r"(?:to [\w -]+ )?within (?P<count>[1-9]\d{0,3}) "
    r"(?:(?:working|business|calendar) )?(?:days?|hours?) of [\w -]+\.",
    re.I,
)


def _deadline(
    text: str, selected: Sequence[PassageMatch], version: int
) -> tuple[PassageMatch, str, str] | None:
    words = _terms(text)
    if not words & {"deadline", "deadlines"}:
        return None
    edition = [p for p in selected if p.document.version == version]
    # The subject must occur in a filing heading and its sentence. Context
    # such as "home office" must be in the selected headings of this edition.
    scope = words - {
        "compare",
        "deadline",
        "deadlines",
        "filing",
        "two",
        "both",
        "versions",
        "between",
    }
    matches = []
    for source in edition:
        heading = _FILING.fullmatch(source.heading)
        if not heading or heading["object"].casefold() not in scope or source.kind != "paragraph":
            continue
        topic = _terms(source.document.title + " " + source.heading)
        for passage in edition:
            if (
                passage.document.id == source.document.id
                and passage.section_path.split(".")[0] == source.section_path.split(".")[0]
            ):
                topic.update(_terms(passage.heading))
        if "expenses" in topic:
            topic.add("expense")
        if scope - topic:
            continue
        for sentence in re.split(r"(?<=[.!?])\s+", source.content):
            if not re.search(r"\bwithin\b", sentence, re.I):
                continue
            window = _WINDOW.fullmatch(sentence)
            if not window or window["object"].casefold() != heading["object"].casefold():
                return None
            start, end = window.span("count")
            matches.append((source, sentence, sentence[:start] + "#" + sentence[end:]))
    return matches[0] if len(matches) == 1 else None


def _comparison(text: str, scope: Compare, selected: Sequence[PassageMatch]) -> Answer | None:
    left = _deadline(text, selected, scope.earlier)
    right = _deadline(text, selected, scope.later)
    if left is None or right is None:
        return None
    a, old, pattern = left
    b, new, other = right
    if (
        pattern != other
        or a.document.id == b.document.id
        or (a.document.title, a.heading, a.section_path)
        != (b.document.title, b.heading, b.section_path)
    ):
        return None
    return Answer(
        status="linked",
        answer=f"v{scope.earlier} · {old} [1] v{scope.later} · {new} [2]",
        evidence=(Evidence(index=1, source=a), Evidence(index=2, source=b)),
    )


def _read_table(match: TableMatch) -> Resolution:
    evidence = tuple(
        Evidence(index=i, source=p)
        for i, p in enumerate((match.row, match.instruction, match.scope), 1)
    )
    scope = (
        "Standard purchase only, using the full project total."
        if match.point.kind == "purchase"
        else "For full-time staff working a complete calendar year."
    )
    return Resolution(
        EvidenceRule.TABLE_INTERVAL,
        Answer(
            status="linked",
            answer=scope + " " + " ".join(describe(e) for e in evidence),
            evidence=evidence,
        ),
        match.point,
    )


def _interval(text: str, selected: Sequence[PassageMatch], base: Answer) -> Resolution | None:
    point = lookup(text)
    if point and (match := select_interval(point, selected)):
        return _read_table(match)
    # Never reveal a hidden table by distinguishing it from an unknown one.
    if (point and any(table_kind(p.content) == point.kind for p in selected)) or any(
        not supports_row(text, item.source, selected) for item in base.evidence
    ):
        return Resolution(
            EvidenceRule.UNCONFIRMED_INTERVAL,
            Answer(
                status="abstained",
                answer="I couldn't match the question to a single policy range and its conditions.",
                evidence=(),
            ),
        )
    return None


def resolve(
    request: Question, trace: SearchTrace, base: Answer, *, check_tables: bool = False
) -> Resolution | None:
    """Only add inspectable evidence. Never overwrite a computed or partial comparison."""
    if request.omit_earlier_evidence or base.status not in {"linked", "abstained"}:
        return None
    flags = signals(request, trace)
    if flags or assess(request, trace, flags) not in {Gate.READY, Gate.WEAK}:
        return None
    selected = ordered_sources(request, trace, include_weak=True)
    check_scope(request, selected)
    if (
        not selected
        or sum(len(s.content) for s in selected) > MAX_CONTEXT_CHARACTERS
        or any(
            p.document.status not in {DocumentStatus.ACTIVE, DocumentStatus.SUPERSEDED}
            or unsafe_excerpt(p.content)
            or unsafe_excerpt(p.heading)
            for p in selected
        )
    ):
        return None
    if check_tables and not isinstance(request.scope, Compare):
        if result := _interval(request.question, selected, base):
            return result
    text = EDITION.sub(" ", request.question)
    if re.search(r"[^\w\s?.!,£€$-]", text) or unsafe_excerpt(text):
        return None
    if isinstance(request.scope, Compare):
        if not base.evidence and (answer := _comparison(text, request.scope, selected)):
            return Resolution(EvidenceRule.MATCHED_DEADLINES, answer)
    elif not base.evidence and (answer := _nightly_cap(text, selected)):
        return Resolution(EvidenceRule.LODGING, answer)
    elif answer := _allowance(text, selected, base):
        return Resolution(EvidenceRule.ALLOWANCE_PERIOD, answer)
    return None
