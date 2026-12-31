"""Join the measured results to the checked-in public corpus for the interactive report."""

from uuid import uuid5

from citevault.adapters.parsing import parse_public_source
from citevault.core.config import ROOT
from citevault.domain.policy import DocumentStatus, Persona
from citevault.domain.search import Contract, Document, Evidence, PassageMatch
from citevault.evaluation.dataset import EVAL, Case, Category, cases, checked_cases
from citevault.evaluation.markdown import update_readme
from citevault.evaluation.runner import Report, Result, describe, fingerprint
from citevault.evaluation.summary import StudySummary, Timings
from citevault.export import write_json
from citevault.rag.fusion import Cut
from citevault.seed import editions, source


class Outcome(Contract):
    complete: bool | None
    first: str | None
    found: tuple[bool, ...]


class StudyCase(Contract):
    id: str
    category: Category
    persona: Persona
    question: str
    evidence: tuple[Evidence, ...]
    outcomes: dict[str, Outcome]
    shared: int
    unique: int
    dropped: tuple[str, ...]


def sources() -> dict[str, PassageMatch]:
    documents = editions()
    rows = {}
    for e in documents:
        current = max(item.version for item in documents if item.family == e.family)
        material = parse_public_source(e.source_type, source(e))
        doc = Document(
            id=e.document_id,
            family=e.family,
            title=e.title,
            code=e.code,
            version=e.version,
            effective_from=e.effective_from,
            department=e.department,
            min_role=e.min_role,
            source_type=e.source_type,
            page_count=material.pages,
            file_sha256=e.sha256,
            status=DocumentStatus.ACTIVE if current == e.version else DocumentStatus.SUPERSEDED,
        )
        for section in material.sections:
            sid = uuid5(doc.id, section.path)
            for i, p in enumerate(section.passages):
                key = f"{e.family}/{e.version}/{section.path}/{i}"
                rows[key] = PassageMatch(
                    document=doc,
                    passage_id=uuid5(sid, str(i)),
                    section_id=sid,
                    section_path=section.path,
                    heading=section.heading,
                    kind=p.kind,
                    content=p.content,
                    ordinal=i,
                    page=p.page,
                    bounds=p.bounds,
                )
    return rows


def detail(case: Case, result: Result, library: dict[str, PassageMatch]) -> StudyCase:
    if case.id != result.id or case.group != result.group:
        raise ValueError("The study and the evaluation cases differ")
    evidence = tuple(
        Evidence(index=i, source=library[group.any_of[0]])
        for i, group in enumerate(case.requires, 1)
    )
    outcomes = {}
    for name, value in result.variants.items():
        first = value.context_rows[0] if value.context_rows else None
        found = tuple(any(k in value.context_rows for k in group.any_of) for group in case.requires)
        if found and all(found) != value.complete:
            raise ValueError("Context completeness differs from report")
        if any(not case.persona.permits(library[k].document.min_role) for k in value.context_rows):
            raise ValueError("Forbidden family in a recorded result")
        outcomes[name] = Outcome(complete=value.complete, first=first, found=found)
    return StudyCase(
        id=case.id,
        category=case.category,
        persona=case.persona,
        question=case.request.question,
        evidence=evidence,
        outcomes=outcomes,
        shared=result.candidates.shared,
        unique=result.candidates.unique,
        dropped=tuple(result.candidates.lost_ranks),
    )


def build() -> tuple[StudySummary, dict[str, object]]:
    checked_cases()
    records = cases("golden_dataset")
    report = Report.model_validate_json((EVAL / "retrieval_report.json").read_bytes())
    timings = Timings.model_validate_json((EVAL / "retrieval_timings.json").read_bytes())
    if report.input_sha256 != timings.input_sha256 or report.input_sha256 != fingerprint(
        "golden_dataset"
    ):
        raise ValueError("The benchmark inputs changed")
    if describe("golden_dataset", report.cases) != report:
        raise ValueError("The published summary does not match the recorded cases")
    library = sources()
    details = [
        detail(case, result, library) for case, result in zip(records, report.cases, strict=True)
    ]
    docs = editions()
    summary = StudySummary(
        total=len(records),
        answerable=sum(c.expected == "answer" for c in records),
        access_cases=sum(c.category == "rbac_leak_attempt" for c in records),
        forbidden_seen=sum(c.forbidden_seen for c in report.cases),
        losses_at_cut=sum(
            c.candidates.available is True and not c.candidates.retained[Cut.STANDARD]
            for c in report.cases
        ),
        keyword_first_removed=sum(c.candidates.keyword_first_removed for c in report.cases),
        dense_first_removed=sum(c.candidates.dense_first_removed for c in report.cases),
        passages=len(library),
        editions=len(docs),
        families=len({d.family for d in docs}),
        embedding_model=report.embedding_model,
        ranker_revision=report.ranker_revision,
        timings=timings,
        methods=report.summaries,
        comparisons=tuple(report.comparisons),
    )
    top_keys = {o.first for c in details for o in c.outcomes.values() if o.first}
    passages = {
        k: {
            "title": library[k].document.title,
            "version": library[k].document.version,
            "heading": library[k].heading,
            "content": library[k].content,
        }
        for k in sorted(top_keys)
    }
    return summary, {
        "summary": summary.model_dump(mode="json"),
        "passages": passages,
        "cases": [c.model_dump(mode="json") for c in details],
    }


if __name__ == "__main__":
    summary, study = build()
    write_json(EVAL / "latest_report.json", summary.model_dump(mode="json"))
    write_json(EVAL / "study.json", study)
    update_readme(ROOT / "README.md", summary)
