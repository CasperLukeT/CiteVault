"""Check the wording of a proposed local quotation without trying to infer its meaning."""

import re
from itertools import pairwise

from citevault.domain.search import PassageMatch
from citevault.rag.edition_scope import EDITION

# Keep negations, directions, quantities and short qualifiers such as HR, IT, UK and tax.
_GRAMMAR = frozenset(
    "a an and are as at be been being by can could did do does for from has have how i if in is "
    "may me might must my of on our it please should that the their them they this to was we were "
    "what when where which who whom will with would you your policy policies current latest "
    "apply about many much need needs".split()
)
_QUESTION = re.compile(
    r"\b(?:what (?:kind|type) of|what happens to|"
    r"(?:show|tell|give) me)\b",
    re.I,
)
_TOKEN = re.compile(r"\d+(?:[.,:/]\d+)+|[^\W_]+|[$£€¥%<>≤≥]")
_CONTRACTION = re.compile(r"['\u2019](?:s|m|re|d|ve|ll)\b", re.I)


def _forms(token: str) -> set[str]:
    """Allow simple English inflections. Keep approval distinct from approve."""
    forms = {token}
    if not token.isascii() or not token.isalpha() or len(token) < 4:
        return forms
    if token.endswith("s") and not token.endswith(("ss", "is", "us")):
        forms.add(token[:-1])
    if token.endswith(("ches", "shes", "xes", "sses", "zes")):
        forms.add(token[:-2])
    if token.endswith(("ies", "ied")):
        forms.add(token[:-3] + "y")
    for ending in ("ed", "ing"):
        if token.endswith(ending) and len(token) >= len(ending) + 3:
            stem = token[: -len(ending)]
            forms.update({stem, stem + "e"})
    return forms


_DURATION = re.compile(
    r"\b(?:how\s+long|how\s+soon|how\s+far\s+(?:ahead|in\s+advance)|"
    r"how\s+many(?=\s+(?:(?:calendar|business|working|consecutive|full|paid)\s+)?(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?)\b)|"
    r"(?<=response )time|(?<=waiting )time|(?<=processing )time)\b",
    re.I,
)
_TIME = re.compile(
    r"\b(?:seconds?|minutes?|hours?|days?|weeks?|months?|years?|noon|midnight|"
    r"\d{1,2}:\d{2}|by (?:\w+ \d{1,2}|\d{1,2} \w+))\b",
    re.I,
)


def _normalize(word: str) -> str:
    # Preserve department and country abbreviations that look like pronouns.
    return word if word in {"IT", "US"} else word.casefold()


def _terms(text: str) -> set[str]:
    return {f for word in _TOKEN.findall(text) for f in _forms(_normalize(word))}


_CLAUSES = re.compile(r"(?<=[?!.])\s+|\s+and\s+(?=(?:who|how|what|when|where|which)\b)", re.I)
_ADVANCE = re.compile(r"\bhow\s+far\s+(?:ahead|in\s+advance)\b", re.I)
_MONEY = re.compile(
    r"[$€£¥]|\b(?:(?:USD|EUR|GBP|JPY|CAD|AUD)|charges?|costs?|prices?|payments?|fees?)\b", re.I
)


def _unmatched(clause: str, heading: set[str], body: str) -> list[str]:
    words = heading | _terms(body)
    # Only use the cost verb in a claim question, never drop an 'expense' qualifier.
    if "claim" in words and re.search(r"\b(?:can|may|could) (?:I|we) expense\b", clause, re.I):
        words.add("expense")
    if _MONEY.search(body) and re.search(r"\bwhat amount\b", clause, re.I):
        words.add("amount")
    return [
        word
        for word in _TOKEN.findall(clause)
        if _normalize(word) not in _GRAMMAR and words.isdisjoint(_forms(_normalize(word)))
    ]


_ACTOR = re.compile(
    r"\b(?:do|does|did|can|may|must|should|will|would)\s+"
    r"(?:(?:the|my|our|a|an)\s+)?(?P<actor>[^\W\d_]+)\s+(?P<action>[^\W\d_]+)\b",
    re.I,
)


def _unlinked_action(clause: str, body: str) -> str | None:
    """Check a short actor/action phrase in reading order, e.g. 'does Finance submit'."""
    match = _ACTOR.search(clause)
    if not match:
        return None
    actor, action = map(_normalize, match.groups())
    if actor in _GRAMMAR or action in _GRAMMAR:
        return None
    subjects, verbs = _forms(actor), _forms(action)
    for sentence in re.split(r"(?<=[?!.])\s+", body):
        tokens = [_forms(_normalize(word)) for word in _TOKEN.findall(sentence)]
        if any(a & subjects and b & verbs for a, b in pairwise(tokens)):
            return None
    return clause[match.start("actor") : match.end("action")]


def _supported(clause: str, heading: set[str], body: str) -> list[str]:
    cleaned = _CONTRACTION.sub("", _QUESTION.sub(" ", EDITION.sub(" ", clause)))
    missing = _unmatched(_DURATION.sub(" ", cleaned), heading, body)
    if not missing and (action := _unlinked_action(clause, body)):
        return [action]
    return missing


_ITEM = re.compile(
    r"^[a-z]+\s+(?:a|an|the|your)\s+"
    r"(?P<item>[a-z-]+(?:\s+[a-z-]+){0,3}?)"
    r"(?:[.!]$|\s+(?:at least|within|before|by|after|no later than)\b)",
    re.I,
)
_WHEN = re.compile(r"^when\b", re.I)
_WHEN_CUE = re.compile(
    r"\b(?:before|after|once|until|upon|during|"
    r"(?:(?:by|on|no later than)\s+(?:(?:this|next)\s+)?|(?:each|every|next|this)\s+)"
    r"(?:mon|tues|wednes|thurs|fri|satur|sun)days?)\b",
    re.I,
)


def _item_for_pronoun(previous: str, sentence: str) -> set[str]:
    """Carry one item name across 'Request a … . Return it …', never a prior deadline."""
    if not re.match(r"^[a-z]+\s+it\b", sentence, re.I):
        return set()
    prior = _ITEM.match(previous)
    if not prior or re.search(r"\b(?:and|or|to|with|for|from|on|of)\b", previous, re.I):
        return set()
    return _terms(prior["item"])


def _check(clause: str, heading: set[str], body: str, single_sentence: bool) -> list[str]:
    duration = _DURATION.search(clause)
    when = _WHEN.search(clause)
    timed = bool(duration or when)
    if not timed:
        missing = _supported(clause, heading, body)
        if missing or not single_sentence:
            return missing

    # A paragraph can contain different subjects, limits and deadlines.
    windows = []
    sentences = re.split(r"(?<=[?!.])\s+", body)
    for i, sentence in enumerate(sentences):
        if timed and not _TIME.search(sentence) and not (when and _WHEN_CUE.search(sentence)):
            continue
        if _ADVANCE.search(clause) and not re.search(
            r"\b(?:before|ahead|advance|prior)\b", sentence, re.I
        ):
            continue
        item = _item_for_pronoun(sentences[i - 1], sentence) if i and timed else set()
        missing = _supported(clause, heading | item, sentence)
        if not missing:
            return []
        windows.append(missing)
    if not windows:
        return [duration[0] if duration else clause[:4]]
    return min(windows, key=len)


def uncovered(
    question: str, source: PassageMatch, *, single_sentence: bool = True
) -> tuple[str, ...]:
    """Return up to three examples from the question that this one source lacks."""
    title = _terms(source.document.title + " " + source.heading)
    missing: dict[str, str] = {}
    for clause in _CLAUSES.split(question):
        for word in _check(
            clause, title, source.content, single_sentence and source.kind == "paragraph"
        ):
            missing.setdefault(word.casefold(), word)
    return tuple(missing.values())[:3]


def matching_sentence(question: str, source: PassageMatch) -> str | None:
    """Offer a reading aid only if one complete sentence carries all the wording."""
    if source.kind != "paragraph":
        return None
    sentences = re.split(r"(?<=[?!.])\s+", source.content)
    if len(sentences) < 2:
        return None
    # Keep a condition or exception visible with the rest of its paragraph.
    if re.search(
        r"\b(?:except|unless|however|instead|subject to|only if|provided that)\b",
        source.content,
        re.I,
    ):
        return None
    best = None
    for sentence in sentences:
        if uncovered(question, source.model_copy(update={"content": sentence})):
            continue
        if best or source.content.count(sentence) != 1:
            return None
        best = sentence
    return best
