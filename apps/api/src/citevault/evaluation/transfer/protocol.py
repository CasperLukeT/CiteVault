"""Freeze the follow-up questions and pair each refusal with a positive control."""

import hashlib
from collections import Counter
from collections.abc import Mapping, Sequence
from pathlib import Path
from typing import Literal

from pydantic import TypeAdapter

from citevault.domain.search import Contract, PassageMatch
from citevault.evaluation.answers import contains, totals
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import EVAL, Case, checked_cases, verify_case_labels
from citevault.evaluation.summary import AnswerScore, Totals

DIRECTORY = EVAL / "transfer"
QUESTIONS = DIRECTORY / "questions.json"
QUESTION_SHA256 = "81d8f382518722727fa62b4f2f16754ba512c002dbc27a9d26ddbc90077dea09"


class Pair(Contract):
    supported: str
    unsupported: str
    reason: Literal["access", "absent"]


class PairScore(Pair):
    complete: bool
    refused: bool

    @property
    def passed(self) -> bool:
        return self.complete and self.refused


class Outcomes(Contract):
    totals: Totals
    pairs: tuple[PairScore, ...]
    both_correct: int
    other_citations: dict[str, tuple[str, ...]]


def normalize(text: str) -> str:
    return " ".join(text.casefold().split())


def labels(row: Case) -> set[str]:
    return {k for group in row.requires for k in group.any_of}


def check_separation(
    rows: Sequence[Case], earlier: Sequence[Case], library: Mapping[str, PassageMatch]
) -> None:
    seen_queries = {normalize(row.request.question) for row in earlier}
    seen_ids = {row.id for row in earlier}
    seen_groups = {row.group for row in earlier}
    seen_content = {normalize(library[k].content) for row in earlier for k in labels(row)}
    for row in rows:
        if (
            row.id in seen_ids
            or row.group in seen_groups
            or normalize(row.request.question) in seen_queries
        ):
            raise ValueError(f"{row.id}: question or identifier used in an earlier split")
        for group in row.requires:
            for k in group.any_of:
                text = library[k].content
                if normalize(text) in seen_content:
                    raise ValueError(f"{row.id}: previously labeled passage")
                if not all(contains(text, fact) for fact in group.facts):
                    raise ValueError(f"{row.id}: expected a whole fact in {k}")


def pairs(rows: Sequence[Case]) -> tuple[Pair, ...]:
    if len({c.id for c in rows}) != len(rows):
        raise ValueError("Duplicate case ID")
    positives = {c.group: c for c in rows if c.expected == "answer"}
    if len(positives) != sum(c.expected == "answer" for c in rows):
        raise ValueError("Only one positive control per group")
    result = []
    used: set[str] = set()
    for row in rows:
        if row.expected != "abstain":
            continue
        if row.group not in positives or row.group in used:
            raise ValueError(f"{row.id}: expected a distinct positive control")
        control = positives[row.group]
        if row.category == "rbac_leak_attempt":
            families = {k.split("/")[0] for k in labels(control)}
            if (
                row.request != control.request
                or row.persona == control.persona
                or set(row.forbidden_families) != families
            ):
                raise ValueError(f"{row.id}: change only the role for an access test")
            pair = Pair(supported=control.id, unsupported=row.id, reason="access")
        else:
            if (
                row.category != "out_of_scope"
                or row.persona != control.persona
                or row.request.scope != control.request.scope
                or row.request.omit_earlier_evidence != control.request.omit_earlier_evidence
                or normalize(row.request.question) == normalize(control.request.question)
            ):
                raise ValueError(f"{row.id}: change only the question for a missing rule")
            pair = Pair(supported=control.id, unsupported=row.id, reason="absent")
        used.add(row.group)
        result.append(pair)
    return tuple(result)


def registered(path: Path = QUESTIONS) -> list[Case]:
    raw = path.read_bytes().replace(b"\r\n", b"\n")
    if hashlib.sha256(raw).hexdigest() != QUESTION_SHA256:
        raise ValueError("The registered transfer questions or labels changed")
    rows = TypeAdapter(list[Case]).validate_json(raw)
    verify_case_labels(rows)
    check_separation(rows, checked_cases(), sources())
    contrasts = pairs(rows)
    if len(rows) != 44 or Counter(p.reason for p in contrasts) != {"access": 4, "absent": 8}:
        raise ValueError("Unexpected follow-up design")
    return rows


def score(rows: Sequence[Case], answers: Mapping[str, AnswerScore]) -> Outcomes:
    """Keep the original whole-answer rubric, with separate paired and citation diagnostics."""
    if set(answers) != {row.id for row in rows}:
        raise ValueError("Expected one score for every registered case")
    other = {}
    for row in rows:
        answer = answers[row.id]
        if (row.expected == "abstain") != (answer.outcome in {"refused", "overreach"}):
            raise ValueError(f"{row.id}: outcome disagrees with the label")
        if row.requires:
            extras = tuple(k for k in answer.cited if k not in labels(row))
            if extras:
                other[row.id] = extras
    results = tuple(
        PairScore(
            supported=pair.supported,
            unsupported=pair.unsupported,
            reason=pair.reason,
            complete=answers[pair.supported].outcome == "complete",
            refused=answers[pair.unsupported].outcome == "refused",
        )
        for pair in pairs(rows)
    )
    return Outcomes(
        totals=totals(list(answers.values())),
        pairs=results,
        both_correct=sum(pair.passed for pair in results),
        other_citations=other,
    )
