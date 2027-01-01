"""Recognize clear edition conflicts without choosing a different scope on the user's behalf."""

import re
from collections.abc import Iterable
from datetime import date

from citevault.domain.policy import DocumentStatus
from citevault.domain.search import Compare, Current, Document, Question, Specific

EDITION = re.compile(r"\b(?:v|version|edition)\s*(\d+)\b", re.I)
_MONTH = (
    r"(?:Jan(?:uary)?|Feb(?:ruary)?|Mar(?:ch)?|Apr(?:il)?|May|Jun(?:e)?|Jul(?:y)?"
    r"|Aug(?:ust)?|Sept?(?:ember)?|Oct(?:ober)?|Nov(?:ember)?|Dec(?:ember)?)\.?"
)
_CALENDAR = re.compile(
    r"\b(?:[0-9]{4}[-/.][0-9]{1,2}[-/.][0-9]{1,2}|[0-9]{1,2}[-/.][0-9]{1,2}[-/.][0-9]{4}"
    rf"|{_MONTH}\s+[0-9]{{1,2}}(?:st|nd|rd|th)?,?\s+[0-9]{{4}}"
    rf"|[0-9]{{1,2}}(?:st|nd|rd|th)?\s+{_MONTH},?\s+[0-9]{{4}}"
    rf"|(?:as of|in|during|before|after|since|from|until|on)\s+(?:{_MONTH}\s+)?(?:19|20|21)[0-9]{{2}})\b",
    re.I,
)
# Restrict relative words to policy subjects. A previous receipt or a change
# window is not a request for an older edition or a version comparison.
_SUBJECT = (
    r"(?:(?!(?:for|under|is|was|with|in|of|my|affect)\b)[\w-]+\s+){0,4}"
    r"(?:polic(?:y|ies)|versions?|editions?|rules?|allowances?|amounts?|caps?|limits?|rates?|terms|deadlines?)\b"
)
_HISTORY = re.compile(
    r"\b(?:previous|earlier|prior|former|old|older|superseded)\s+"
    + _SUBJECT
    + r"|\b(?:previously|formerly|before (?:the |this )?(?:change(?! window)|update|revision))\b"
    r"|\b(?:allowance|amount|cap|limit|rate|deadline)\s+(?:before|earlier)\s*[?!.]*$",
    re.I,
)
_PRESENT = re.compile(
    r"\b(?:current|latest|active|newest)\s+" + _SUBJECT + r"|\b(?:currently|today|now)\b",
    re.I,
)
_CHANGE = re.compile(
    r"\b(?:how(?: much)?|what)\s+(?:did|has|have)\b[^?!.]*\b(?:change[ds]?|increase[ds]?|decrease[ds]?)"
    r"(?=\s*(?:[?!.]|$)|\s+(?:from|between|since|across|over|by)\b)"
    r"|\bwhat\s+(?:(?:has|have)\s+)?changed\b"
    r"|\b(?:both|two)\s+(?:editions|versions)\b"
    r"|\b(?:change|difference)\s+between\s+(?:the\s+)?(?:versions|editions)\b",
    re.I,
)


def edition_on(
    documents: Iterable[Document], family: str, day: date, *, today: date
) -> Document | None:
    """Resolve visible history by effective day, breaking same-day ties by version."""
    if day > today:
        return None
    eligible = (
        doc
        for doc in documents
        if doc.family == family
        and doc.status in (DocumentStatus.ACTIVE, DocumentStatus.SUPERSEDED)
        and doc.effective_from <= day
    )
    return max(eligible, key=lambda doc: (doc.effective_from, doc.version), default=None)


def needs_status(request: Question) -> bool:
    return not isinstance(request.scope, Current) and bool(
        _HISTORY.search(request.question) or _PRESENT.search(request.question)
    )


def scope_conflict(request: Question, documents: Iterable[Document] = ()) -> str | None:
    """Check the wording first, then the state of the explicitly chosen editions when available."""
    text = request.question
    if _CALENDAR.search(text):
        return (
            "Choose a policy and day in Search by date, then ask about the rule without the date. "
            "A date in the question can refer to a purchase, a deadline or an edition."
        )
    editions = {int(value) for value in EDITION.findall(text)}
    if not editions.issubset(request.versions):
        return "The question mentions an edition outside the selected scope. Choose the edition or comparison first."
    scope = request.scope
    if not isinstance(scope, Compare) and _CHANGE.search(text):
        return "A change needs evidence from two editions. Choose a version pair in Search scope."
    past = bool(_HISTORY.search(text))
    present = bool(_PRESENT.search(text))
    if past and present and not isinstance(scope, Compare):
        return "Choose two editions in Search scope to compare past and current rules."

    if past and isinstance(scope, Current):
        return (
            "This search covers only current policies. Choose an earlier edition in Search scope."
        )
    if isinstance(scope, Current) or not (past or present):
        return None

    for doc in documents:
        if doc.family != scope.family or doc.version not in request.versions:
            continue
        if isinstance(scope, Specific) and past and doc.status == DocumentStatus.ACTIVE:
            return "This edition is current. Choose an earlier edition in Search scope."
        if (
            present
            and doc.version == request.versions[-1]
            and doc.status == DocumentStatus.SUPERSEDED
        ):
            return "The selected scope does not include today's rule. Choose the current edition in Search scope."
    return None
