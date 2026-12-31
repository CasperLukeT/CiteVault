"""Build the extractive answer from retrieved passages, keeping each edition independent."""

import re
from collections.abc import Sequence
from decimal import Decimal

from citevault.domain.search import (
    Amount,
    Answer,
    Compare,
    Difference,
    Evidence,
    PassageMatch,
    Question,
)
from citevault.rag.guardrails import mentions_instructions

_AMOUNT = re.compile(
    r"Expense category: (?P<category>[^|]+) \| Maximum: (?P<currency>[A-Z]{3}) "
    r"(?P<value>[0-9]{1,12}(?:\.[0-9]{1,2})?) \| Period: (?P<period>[^|]+)"
)
NO_EVIDENCE = "I couldn't find sufficient evidence in the policies available to you."
_COMMON = frozenset(
    "what from does with have when this that they many much which could should would where whom "
    "will there their your give tell show policy under please about current latest apply".split()
)
_LIMIT_TERMS = frozenset(
    "allowance limit limits cap maximum amount reimburse claim expense approved allowed figure "
    "reimbursement change changed changes difference compare previous earlier before after version "
    "versions between today dollars monthly yearly annual annually month year per paid receive".split()
)
_SHORT_WORDS = frozenset(
    "a an and are as at be by can did do for get has how i in is it me my of on or our the to us was we you".split()
)
_EDITION = re.compile(r"\b(?:v|version\s*)(\d+)\b", re.IGNORECASE)


def amount_in(match: PassageMatch) -> Amount | None:
    if match.kind != "table_row" or match.bounds is None:
        return None
    parsed = _AMOUNT.fullmatch(match.content)
    if parsed and any(not parsed[key].strip() for key in ("category", "period")):
        return None
    return Amount.model_validate(parsed.groupdict()) if parsed else None


def supports(evidence: Evidence, claim: Amount) -> bool:
    return amount_in(evidence.source) == claim


def _words(text: str) -> set[str]:
    return set(re.findall(r"[a-z0-9]+", text.casefold()))


def _terms(text: str) -> set[str]:
    return {word for word in _words(text) - _COMMON if len(word) > 3 or word.isdecimal()}


def expense_matches(question: str, match: PassageMatch) -> bool:
    # Short qualifiers such as "car" or "tax" are meaningful in an expense request.
    words = set(re.findall(r"[^\W_]+", _EDITION.sub(" ", question).casefold()))
    terms = words - _SHORT_WORDS - _COMMON
    amount = amount_in(match)
    if amount is None:
        return False
    if any(
        symbol in question and currency != amount.currency
        for symbol, currency in [("$", "USD"), ("€", "EUR"), ("£", "GBP")]
    ):
        return False
    if terms & {"month", "monthly"} and amount.period != "Per month":
        return False
    if terms & {"annual", "annually", "yearly", "year"} and amount.period != "Per year":
        return False
    # A general cap says nothing about eligibility for a more specific item.
    # Require the category and reject unexplained qualifiers on money questions.
    category = _words(amount.category)
    scope = _words(match.document.title + " " + amount.period) | {"policies", "both", "these"}
    return category <= words and not terms - category - _LIMIT_TERMS - scope - {
        amount.currency.casefold()
    }


def _relevant(question: str, match: PassageMatch) -> bool:
    if mentions_instructions(match.content) or "untrusted attachment" in match.heading.casefold():
        return False
    if amount_in(match) is not None:
        return expense_matches(question, match)
    terms = _terms(_EDITION.sub(" ", question))
    overlap = terms & _words(match.content + " " + match.heading)
    return len(overlap) >= 2 and len(overlap) * 3 >= len(terms) * 2


def amount_change(a: Evidence, b: Evidence) -> Difference | None:
    first, second = a.source.document, b.source.document
    if first.family != second.family or first.version >= second.version or first.id == second.id:
        return None
    left, right = a.amount, b.amount
    if left is None or right is None or not supports(a, left) or not supports(b, right):
        return None
    if (left.currency, left.category, left.period) != (
        right.currency,
        right.category,
        right.period,
    ):
        return None
    change = right.value - left.value
    ratio = (change * 100 / left.value).quantize(Decimal("0.1")) if left.value else None
    return Difference(change=change, percent=ratio)


def describe(evidence: Evidence) -> str:
    amount = evidence.amount
    doc = evidence.source.document
    if amount is None:
        return f"{evidence.source.content} [{evidence.index}]"
    return (
        f"{amount.category} in v{doc.version} is {amount.currency} {amount.value} "
        f"{amount.period.lower()} [{evidence.index}]."
    )


def answer_from(question: Question, candidates: Sequence[Sequence[PassageMatch]]) -> Answer:
    selected: list[Evidence] = []
    cited_versions = {int(v) for v in _EDITION.findall(question.question)}
    if cited_versions and not cited_versions.issubset(question.versions):
        return Answer(
            status="abstained",
            answer="The question mentions an edition outside the selected scope. Choose the edition or comparison first.",
            evidence=(),
        )
    expects_amount = any(
        amount_in(hit) is not None and _relevant(question.question, hit)
        for ranking in candidates
        for hit in ranking
    )
    for version, ranking in zip(question.versions, candidates, strict=True):
        for hit in ranking:
            doc = hit.document
            if question.scope.family is not None and doc.family != question.scope.family:
                continue
            if (version is None and doc.status != "active") or (
                version is not None and doc.version != version
            ):
                continue
            if expects_amount and amount_in(hit) is None:
                continue
            if _relevant(question.question, hit):
                selected.append(
                    Evidence(index=len(selected) + 1, source=hit, amount=amount_in(hit))
                )
                break
    evidence = tuple(selected)
    if not evidence:
        return Answer(status="abstained", answer=NO_EVIDENCE, evidence=())
    if not isinstance(question.scope, Compare):
        return Answer(
            status="verified" if evidence[0].amount else "linked",
            answer=describe(evidence[0]),
            evidence=evidence,
        )
    return compare_amounts(evidence)


def compare_amounts(evidence: tuple[Evidence, ...]) -> Answer:
    diff = amount_change(*evidence) if len(evidence) == 2 else None
    if diff is None:
        return Answer(
            status="partial",
            answer=" ".join(describe(e) for e in evidence)
            + " I can't verify a comparable figure for both versions.",
            evidence=evidence,
        )

    earlier, later = evidence
    assert earlier.amount and later.amount
    verb = "fell" if diff.change < 0 else "rose" if diff.change > 0 else "stayed unchanged"
    label = earlier.amount.category
    if diff.change == 0:
        summary = f"{label} {verb} at {earlier.amount.currency} {earlier.amount.value} {earlier.amount.period.lower()} [1] [2]."
    else:
        summary = (
            f"{label} {verb} from {earlier.amount.currency} {earlier.amount.value} "
            f"in v{earlier.source.document.version} [1] to {later.amount.currency} {later.amount.value} "
            f"in v{later.source.document.version} [2] ({later.amount.period.lower()})."
        )
    return Answer(status="verified", answer=summary, evidence=evidence, difference=diff)
