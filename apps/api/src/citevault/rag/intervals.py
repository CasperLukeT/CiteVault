"""Read two English policy table formats. All intervals are [start, stop)."""

import re
from dataclasses import dataclass

from citevault.domain.assistance import TableKind, TableLookup


@dataclass(frozen=True)
class Interval:
    kind: TableKind
    start: int
    stop: int | None

    def includes(self, lookup: TableLookup) -> bool:
        return (
            self.kind == lookup.kind
            and self.start <= lookup.units
            and (self.stop is None or lookup.units < self.stop)
        )


# Reject malformed thousands groups and extra precision instead of rounding.
_NUMBER = r"(?:[1-9][0-9]{0,2}(?:,[0-9]{3}){1,3}|0|[1-9][0-9]{0,11})(?:\.[0-9]{1,2})?"
_MONEY = re.compile(rf"(?<!\w)(?:USD\s*|\$\s*)(?P<number>{_NUMBER})(?![\w]|[,.][0-9])", re.I)
_SMALL = "zero one two three four five six seven eight nine ten eleven twelve".split()
_YEARS = re.compile(
    r"\b(?P<number>0|[1-9][0-9]?|" + "|".join(_SMALL) + r")\s+(?:completed )?years?\b", re.I
)


def cents(number: str) -> int:
    whole, _, fraction = number.replace(",", "").partition(".")
    return int(whole) * 100 + int(fraction.ljust(2, "0"))


_COMMON = frozenset(
    "a an and apply applies can do does exactly for get have how i in is it me my need of "
    "on our please show the this to we what which who will with would".split()
)
_ORDER = frozenset(
    "approval approvals approve approved approves approver band by evidence many matrix needed "
    "order price project purchase quote quotes required single standard supporting total".split()
)
_SERVICE = frozenset(
    "allowance am annual continuous days entitlement get leave much notice paid period service "
    "standard working".split()
)


def _qualifiers(rest: str, kind: TableKind) -> bool:
    # Consume entire qualifiers. An isolated 'tax', a second number or 'part-time'
    # cannot be discarded when checking the scope of a question.
    if kind == "purchase":
        rest = re.sub(
            r"\b(?:including|includes|inclusive of|with) (?:all )?tax(?:es)? and delivery\b",
            " ",
            rest,
        )
        rest = re.sub(r"\bone[- ]off\b", " ", rest)
    else:
        rest = re.sub(r"\b(?:on|as of) (?:january 1(?:st)?|1 january)\b", " ", rest)
        rest = re.sub(r"\b(?:a )?(?:full|complete) (?:calendar )?year\b", " ", rest)
        rest = re.sub(r"\bfull[- ]time\b", " ", rest.replace("\u2019", "'").replace("i'm", "i am"))
    if re.search(r"[^a-z .?,]", rest):
        return False
    words = set(re.findall("[a-z]+", rest))
    if kind == "purchase":
        return (
            bool(words & {"order", "purchase"})
            and bool(
                words
                & {"approval", "approve", "approves", "approver", "approved", "evidence", "quotes"}
            )
            and words <= _COMMON | _ORDER
        )
    return "service" in words and "leave" in words and words <= _COMMON | _SERVICE


def lookup(question: str) -> TableLookup | None:
    text = question
    amounts = list(_MONEY.finditer(text))
    years = list(_YEARS.finditer(text))
    if len(amounts) + len(years) != 1:
        return None
    match = (amounts or years)[0]
    kind: TableKind = "purchase" if amounts else "service"
    if kind == "service":
        # A future horizon ("in five years") or a leave duration is not service.
        before, after = text[: match.start()], text[match.end() :]
        if re.search(r"\bin\s+$", before, re.I) or not (
            re.match(r"\s+(?:of\s+)?(?:continuous\s+)?service\b", after, re.I)
            or re.search(r"\bservice\s+(?:is\s+|of\s+)?$", before, re.I)
        ):
            return None
    rest = text[: match.start()] + " " + text[match.end() :]
    if len(match[0]) > 40 or not _qualifiers(" ".join(rest.lower().split()), kind):
        return None
    number = match["number"].lower()
    if kind == "purchase":
        value = cents(number)
        if value == 0:
            return None
    else:
        value = _SMALL.index(number) if number in _SMALL else int(number)
    return TableLookup(kind=kind, units=value, literal=match[0])


# A range belongs to its header. A limit, period or value in a different
# column cannot turn a nearby row into a match.
_LABEL = r"[A-Za-z]+(?:[ -][A-Za-z]+){0,4}"
_CONDITION = re.compile(
    r"\b(?:except|only|unless|if|when|plus|requires?|excluding|without|pending)\b", re.I
)
_PURCHASE = re.compile(
    rf"Purchase total: (?:(?:Up to USD (?P<cap>{_NUMBER}))|Over USD (?P<lower>{_NUMBER})(?: to USD (?P<upper>{_NUMBER}))?)"
    rf" \| Approver: {_LABEL} \| Evidence needed: {_LABEL}"
)
_SERVICE_ROW = re.compile(
    r"Continuous service: (?:(?:(?P<lower>[1-9][0-9]?) to )?[Ll]ess than (?P<upper>[1-9][0-9]?) years"
    r"|(?P<last>[1-9][0-9]?) years or longer)"
    r" \| Annual leave: [1-9][0-9]* working days \| Standard notice: [1-9][0-9]* working days"
)


def table_kind(content: str) -> TableKind | None:
    label = content.partition(":")[0].strip().lower()
    if label == "purchase total":
        return "purchase"
    if label == "continuous service":
        return "service"
    return None


def interval(content: str) -> Interval | None:
    start: int
    stop: int | None
    if row := _PURCHASE.fullmatch(content):
        if _CONDITION.search(content):
            return None
        start = cents(row["lower"]) + 1 if row["lower"] else 1
        limit = row["cap"] or row["upper"]
        stop = cents(limit) + 1 if limit else None
        kind: TableKind = "purchase"
    elif row := _SERVICE_ROW.fullmatch(content):
        start = int(row["lower"] or row["last"] or 0)
        stop = int(row["upper"]) if row["upper"] else None
        kind = "service"
    else:
        return None
    if stop is not None and stop <= start:
        return None
    return Interval(kind, start, stop)
