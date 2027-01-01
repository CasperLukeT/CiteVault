"""Verify references, excerpt integrity and table fields before displaying any model text."""

import re
from collections.abc import Sequence

from citevault.domain.generation import Claim, Draft
from citevault.domain.search import Answer, Compare, Evidence, PassageMatch, Question
from citevault.domain.verification import CheckedClaim, Issue, Rejection, Verification
from citevault.rag.edition_scope import EDITION
from citevault.rag.evidence import (
    NO_EVIDENCE,
    amount_in,
    compare_amounts,
    describe,
    expense_matches,
)
from citevault.rag.guardrails import mentions_instructions
from citevault.rag.interval_evidence import supports_row

_VALUE = re.compile(
    r"(?<!\w)(?:USD |EUR |GBP |[$£€])?\d+(?:[.,:]\d+)*(?:%|\b)"
    r"(?: (?:calendar |working |business |consecutive )?(?:minutes?|hours?|days?|weeks?|months?|years?|percent))?"
    r"|\b(?:january|february|march|april|may|june|july|august|september|october|november|december) \d{1,2}\b"
    r"|\b(?:one|two|three|four|five|six|seven|eight|nine|ten) (?:business |working )?(?:days?|hours?|weeks?|years?)\b",
    re.I,
)
_UNSAFE = re.compile(r"(?:https?://|<[^>]*>|\[[^\]]*\]|[\x00-\x08\x0b\x0c\x0e-\x1f])", re.I)


def unsafe_excerpt(text: str) -> bool:
    return mentions_instructions(text) or _UNSAFE.search(text) is not None


def issue(
    claim: Claim, hit: PassageMatch, question: str | None, sources: Sequence[PassageMatch]
) -> Issue | None:
    if (
        mentions_instructions(hit.content)
        or unsafe_excerpt(claim.statement)
        or "untrusted attachment" in hit.heading.casefold()
    ):
        return Issue.UNTRUSTED_CONTENT
    if claim.quote != hit.content and (
        hit.kind == "table_row" or claim.quote not in re.split(r"(?<=[.!?])\s+", hit.content)
    ):
        return Issue.QUOTE_MISMATCH
    if any(int(v) != hit.document.version for v in EDITION.findall(claim.statement)):
        return Issue.WRONG_EDITION
    if hit.kind == "table_row":
        # A valid [n] cannot justify a different amount, unit, period or category.
        if claim.statement != hit.content:
            return Issue.TABLE_MISMATCH
        if question is not None and amount_in(hit) and not expense_matches(question, hit):
            return Issue.CATEGORY_MISMATCH
        if question is not None and not supports_row(question, hit, sources):
            return Issue.INTERVAL_MISMATCH
        return None
    facts = {value.casefold() for value in _VALUE.findall(claim.quote)}
    if any(value.casefold() not in facts for value in _VALUE.findall(claim.statement)):
        return Issue.UNSUPPORTED_VALUE
    return None


def _check(
    request: Question, draft: Draft, sources: Sequence[PassageMatch], *, check_category: bool
) -> Verification:
    accepted: list[Evidence] = []
    checks: list[CheckedClaim] = []
    dropped: list[Rejection] = []
    linked = sum(c.source <= len(sources) for c in draft.claims)
    for i, claim in enumerate(draft.claims, 1):
        if claim.source > len(sources):
            dropped.append(Rejection(item=i, reason=Issue.INVALID_REFERENCE))
            continue
        hit = sources[claim.source - 1]
        problem = issue(claim, hit, request.question if check_category else None, sources)
        if draft.decision == "abstain":
            problem = Issue.INCONSISTENT_DECISION
        if any(
            c.source_slot == claim.source
            and (c.quote in claim.quote or claim.quote in c.quote or c.statement == claim.statement)
            for c in checks
        ):
            problem = Issue.DUPLICATE
        if problem:
            dropped.append(Rejection(item=i, reason=problem))
            continue
        # Two distinct sentences in one paragraph can support two claims.
        # Share the citation, preserving both links to the quoted sentences.
        evidence = next((e for e in accepted if e.source.passage_id == hit.passage_id), None)
        if evidence is None:
            evidence = Evidence(index=len(accepted) + 1, source=hit, amount=amount_in(hit))
            accepted.append(evidence)
        checks.append(
            CheckedClaim(
                source_slot=claim.source,
                citation=evidence.index,
                quote=claim.quote,
                statement=claim.statement,
                support="table"
                if hit.kind == "table_row"
                else "verbatim"
                if claim.statement == claim.quote
                else "linked",
            )
        )

    def report(answer: Answer) -> Verification:
        return Verification(
            answer=answer,
            claims=tuple(checks),
            rejected=tuple(dropped),
            submitted=len(draft.claims),
            valid_references=linked,
        )

    if not accepted:
        if draft.decision != "abstain" and not dropped:
            dropped.append(Rejection(item=0, reason=Issue.MISSING_EVIDENCE))
        return report(Answer(status="abstained", answer=NO_EVIDENCE, evidence=()))

    compare = isinstance(request.scope, Compare)
    if compare:
        editions = tuple(dict.fromkeys(e.source.document.version for e in accepted))
        if editions != request.versions:
            dropped.append(Rejection(item=0, reason=Issue.MISSING_EVIDENCE))
    partial = draft.decision == "partial" or bool(dropped)
    if all(e.amount for e in accepted) and not partial:
        if compare and len(accepted) == 2:
            summary = compare_amounts(tuple(accepted))
            if summary.difference is None:
                dropped.append(Rejection(item=0, reason=Issue.INCOMPARABLE))
            return report(summary)
        if not compare and len(accepted) == 1:
            return report(
                Answer(status="verified", answer=describe(accepted[0]), evidence=tuple(accepted))
            )

    parts = []
    for item in accepted:
        if item.amount:
            parts.append(describe(item))
        elif compare:
            # Keep each edition's statement tied to its own excerpt. Arithmetic
            # and cross-version claims are reserved for checked amount rows.
            parts.append(f"v{item.source.document.version} · {item.source.content} [{item.index}]")
        else:
            statements = " ".join(c.statement for c in checks if c.citation == item.index)
            parts.append(f"{statements} [{item.index}]")
    return report(
        Answer(
            status="partial" if partial else "linked",
            answer=" ".join(parts),
            evidence=tuple(accepted),
        )
    )


def check_scope(request: Question, sources: Sequence[PassageMatch]) -> None:
    if len({s.passage_id for s in sources}) != len(sources):
        raise ValueError("Duplicate prompt source")
    for source in sources:
        doc = source.document
        if request.scope.family is not None and doc.family != request.scope.family:
            raise ValueError("Source outside requested policy")
        if request.versions == (None,):
            if doc.status != "active":
                raise ValueError("Current scope cannot use superseded evidence")
        elif doc.version not in request.versions or (
            request.omit_earlier_evidence and doc.version == request.versions[0]
        ):
            raise ValueError("Source outside requested editions")


def verify(request: Question, draft: Draft, sources: Sequence[PassageMatch]) -> Verification:
    check_scope(request, sources)
    return _check(request, draft, sources, check_category=True)


def without_category_check(
    request: Question, draft: Draft, sources: Sequence[PassageMatch]
) -> Verification:
    """Offline ablation on the same scoped inputs, after normal verification."""
    check_scope(request, sources)
    return _check(request, draft, sources, check_category=False)
