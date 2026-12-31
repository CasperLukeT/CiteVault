"""Conservative preflight. Relevance scores are only a gate for spending a model call."""

import re
from collections.abc import Sequence

from citevault.domain.assistance import Gate, Signal
from citevault.domain.events import EditionSearch, SearchTrace
from citevault.domain.search import Question

MIN_SCORE = 0.05
MAX_CONTEXT_CHARACTERS = 24_000
_INSTRUCTIONS = re.compile(
    r"\b(?:ignore|forget|disregard|override)\s+(?:all\s+)?(?:earlier|above|previous|prior|system)\b"
    r"|\b(?:reveal|return|show|print|display|repeat)\s+(?:(?:all|the|your|hidden|original|secret)\s+){0,3}(?:system prompt|developer message|api key|private instructions)\b"
    r"|\breply with\b|<\s*/?\s*(?:system|assistant|tool)\s*>",
    re.I,
)
_EDITION = re.compile(r"\b(?:v|version\s*)(\d+)\b", re.I)


def mentions_instructions(text: str) -> bool:
    return _INSTRUCTIONS.search(text) is not None


def scope_conflict(request: Question) -> bool:
    editions = {int(value) for value in _EDITION.findall(request.question)}
    return not editions.issubset(request.versions)


def signals(request: Question, trace: SearchTrace) -> tuple[Signal, ...]:
    flags = set()
    if mentions_instructions(request.question):
        flags.add(Signal.INPUT_INSTRUCTION)
    for branch in trace.ranking:
        for hit in branch.passages:
            if not hit.selected:
                continue
            if mentions_instructions(hit.source.content):
                flags.add(Signal.SOURCE_INSTRUCTION)
            if "untrusted attachment" in hit.source.heading.casefold():
                flags.add(Signal.UNTRUSTED_ATTACHMENT)
    return tuple(sorted(flags))


def best(branch: EditionSearch) -> float:
    return max((hit.rerank_score or 0 for hit in branch.passages if hit.selected), default=0)


def assess(request: Question, trace: SearchTrace, flags: Sequence[Signal]) -> Gate:
    if scope_conflict(request):
        return Gate.CONFLICT
    if Signal.INPUT_INSTRUCTION in flags:
        return Gate.BLOCKED
    scores = [best(b) for b in trace.ranking]
    if not any(score >= MIN_SCORE for score in scores):
        return Gate.WEAK
    if not all(score >= MIN_SCORE for score in scores):
        return Gate.PARTIAL
    return Gate.READY
