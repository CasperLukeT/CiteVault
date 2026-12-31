"""A rewrite supplies search terms only. It never replaces the original question for answering."""

import re

from pydantic import ValidationError

from citevault.domain.assistance import Gate, RunInfo
from citevault.domain.events import RewriteInfo, SearchTrace
from citevault.domain.generation import Rewrite
from citevault.domain.search import Answer, Question
from citevault.rag.guardrails import assess, best, mentions_instructions, scope_conflict, signals

_NUMBERS = re.compile(r"\d+(?:[.,:]\d+)*")
_EDITION = re.compile(r"\b(?:v|version\s*)(\d+)\b", re.I)


def eligible(question: Question, trace: SearchTrace, extraction: Answer) -> bool:
    return (
        not question.omit_earlier_evidence
        and extraction.status != "verified"
        and any(c.selected for b in trace.ranking for c in b.passages)
        and assess(question, trace, signals(question, trace)) == Gate.WEAK
    )


def revised(question: Question, text: str) -> Question | None:
    try:
        phrase = Rewrite.model_validate_json(text).question
        revised = Question(
            question=phrase,
            scope=question.scope,
            omit_earlier_evidence=question.omit_earlier_evidence,
        )
    except ValidationError:
        return None
    original = question.question
    if (
        phrase.casefold() == original.casefold()
        or _NUMBERS.findall(phrase) != _NUMBERS.findall(original)
        or _EDITION.findall(phrase) != _EDITION.findall(original)
        or mentions_instructions(phrase)
        or scope_conflict(revised)
        or re.search(r"https?://|[<>{}\n\r]", phrase, re.I)
    ):
        return None
    return revised


def audit(
    original: Question,
    trace: SearchTrace,
    text: str,
    run: RunInfo,
) -> RewriteInfo:
    item = revised(original, text)
    return RewriteInfo(
        run=run,
        used=item is not None,
        search_text=item.question if item else None,
        initial_scores=tuple(best(b) for b in trace.ranking),
    )
