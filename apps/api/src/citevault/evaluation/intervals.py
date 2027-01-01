"""Check row selection and verbatim but inapplicable citations separately."""

import asyncio
import csv
from collections import Counter
from collections.abc import Mapping, Sequence
from typing import Literal

from pydantic import TypeAdapter

from citevault.adapters.db.session import engine_for
from citevault.application.assistance import OfflineReader, assistance
from citevault.application.query import local_models
from citevault.application.retrieval import retrieve
from citevault.core.config import AppSettings
from citevault.domain.events import SearchTrace, VerificationEvent
from citevault.domain.generation import Claim, Draft
from citevault.domain.policy import Persona
from citevault.domain.search import Answer, Contract, PassageMatch, Question
from citevault.domain.verification import Issue
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import EVAL, key_for
from citevault.rag.evidence import answer_from
from citevault.rag.fusion import CANDIDATES
from citevault.rag.incremental import Preview
from citevault.rag.inspection import rank_editions
from citevault.rag.ranking import SECTION_BUDGET
from citevault.rag.verification import verify, without_category_check

PROBES = EVAL / "intervals" / "probes.csv"


class Probe(Contract):
    id: str
    family: Literal["purchase-approvals", "paid-absence"]
    role: Persona
    question: str
    required_row: str

    @property
    def restricted(self) -> bool:
        return self.role == Persona.EMPLOYEE and self.family == "purchase-approvals"


def probes(library: Mapping[str, PassageMatch]) -> list[Probe]:
    with PROBES.open(encoding="utf-8", newline="") as file:
        items = TypeAdapter(list[Probe]).validate_python(list(csv.DictReader(file)))
    unique = {(p.role, p.question) for p in items}
    if not items or len(unique) != len(items) or len({p.id for p in items}) != len(items):
        raise ValueError("Check probe IDs and duplicate requests")
    for p in items:
        if p.required_row:
            row = library[p.required_row]
            if (
                row.kind != "table_row"
                or row.document.family != p.family
                or not p.role.permits(row.document.min_role)
            ):
                raise ValueError(f"{p.id}: check label and access")
    return items


def check_claims(bank: Sequence[Probe], library: Mapping[str, PassageMatch]) -> Counter[str]:
    """Fix the evidence, then simulate a model choosing each possible table row."""
    counts: Counter[str] = Counter()
    for item in bank:
        if item.restricted:
            continue
        page = [
            p
            for p in library.values()
            if p.document.family == item.family
            and p.section_path in {"1.0", "1.1"}
            and item.role.permits(p.document.min_role)
        ]
        request = Question(question=item.question)
        for slot, hit in enumerate(page, 1):
            if hit.kind != "table_row":
                continue
            claim = Claim(source=slot, quote=hit.content, statement=hit.content)
            draft = Draft(decision="answer", claims=(claim,))
            # No expense-category rows occur in these fixtures. Disabling semantic
            # table checks isolates the original exact-quotation requirement.
            literal = without_category_check(request, draft, page)
            checked = verify(request, draft, page)
            if not literal.answer.evidence or checked.valid_references != 1:
                raise ValueError(f"{item.id}: expected a real, verbatim row")
            preview = Preview(page, request.question)
            payload = draft.model_dump_json()
            shown = [
                part
                for start in range(0, len(payload), 9)
                for part in preview.append(payload[start : start + 9])
            ]
            expected = item.required_row == key_for(hit)
            if shown != ([claim] if expected else []) or bool(checked.answer.evidence) != expected:
                raise ValueError(f"{item.id}: unexpected acceptance for {key_for(hit)}")
            if not expected and [r.reason for r in checked.rejected] != [Issue.INTERVAL_MISMATCH]:
                raise ValueError(f"{item.id}: refusal for an unrelated reason")
            label = "matching" if expected else "wrong" if item.required_row else "control"
            counts[label] += 1
    return counts


async def read(
    question: Question, trace: SearchTrace, extraction: Answer, reader: OfflineReader
) -> Answer:
    final = None
    async for event in assistance(question, trace, extraction, None, None, reader=reader):
        if isinstance(event, VerificationEvent):
            final = event.result
    if not final:
        raise ValueError("Missing answer")
    return final


async def measure(bank: Sequence[Probe]) -> Counter[str]:
    settings = AppSettings()
    if settings.db_name != "citevault_study":
        raise ValueError("Use the isolated citevault_study database")
    engine = engine_for(settings)
    model = local_models().reranker
    counts: Counter[str] = Counter()
    try:
        for item in bank:
            q = Question(question=item.question)
            branches = await retrieve(engine, item.role, q, None)
            [ranked] = rank_editions(q, branches, model)
            trace = SearchTrace(
                persona=item.role,
                embedding="unavailable",
                limit=CANDIDATES,
                sections_per_search=SECTION_BUDGET,
                ranking=(ranked.trace,),
            )
            if any(
                not item.role.permits(p.source.document.min_role) for p in ranked.trace.passages
            ):
                raise ValueError(f"{item.id}: search escaped its role")
            extraction = answer_from(q, [ranked.context])
            previous = await read(q, trace, extraction, "wording")
            current = await read(q, trace, extraction, "current")
            cited = [key_for(e.source) for e in current.evidence]
            if not set(cited) <= {key_for(p) for p in ranked.context}:
                raise ValueError(f"{item.id}: citation outside selected evidence")
            if not item.required_row:
                if current.status != "abstained" or cited or previous.evidence:
                    raise ValueError(f"{item.id}: unexpected advice outside the standard rule")
                counts["restricted" if item.restricted else "control"] += 1
                continue
            counts["standard"] += 1
            counts["previous"] += any(
                key_for(e.source) == item.required_row for e in previous.evidence
            )
            for hit in ranked.trace.passages:
                if key_for(hit.source) == item.required_row:
                    counts["keyword"] += hit.fts_rank == 1
                    counts["reranker"] += hit.rerank_rank == 1
            context = [item.required_row, item.family + "/1/1.1/0", item.family + "/1/1.0/0"]
            if current.status != "linked" or cited != context:
                raise ValueError(f"{item.id}: missing row or conditions")
            counts["current"] += 1
    finally:
        await engine.dispose()
    return counts


def main() -> None:
    library = sources()
    bank = probes(library)
    claims = check_claims(bank, library)
    print(
        f"Verbatim drafts: {claims['matching']} matching accepted, "
        f"{claims['wrong']} wrong rows and {claims['control']} control rows blocked in preview and final"
    )
    counts = asyncio.run(measure(bank))
    n = counts["standard"]
    print(f"Required row first: keyword {counts['keyword']}/{n}, reranker {counts['reranker']}/{n}")
    print(
        f"Local answers: wording {counts['previous']}/{n}, table and both conditions {counts['current']}/{n}. "
        f"Withheld: {counts['control']} outside scope, {counts['restricted']} outside role."
    )


if __name__ == "__main__":
    main()
