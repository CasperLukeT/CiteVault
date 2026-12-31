"""Bind recorded calls to measured search inputs without requiring identical ONNX scores on every CPU."""

import asyncio
from collections.abc import Mapping

from citevault.adapters.db.session import engine_for
from citevault.application.query import inspect_query
from citevault.core.config import AppSettings
from citevault.domain.events import Candidate, EditionSearch, SearchTrace
from citevault.domain.search import Contract, PassageMatch
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import EVAL, Case, cases, key_for
from citevault.evaluation.runner import Report, Result, fingerprint
from citevault.export import write_json
from citevault.rag.fusion import CANDIDATES
from citevault.rag.prompts import prepare
from citevault.rag.ranking import SECTION_BUDGET

PATH = EVAL / "answer_inputs.json"


class Scores(Contract):
    retrieval_sha256: str
    selected: dict[str, dict[str, float | None]]


def rebuild(
    case: Case,
    result: Result,
    scores: Mapping[str, float | None],
    library: Mapping[str, PassageMatch],
) -> tuple[SearchTrace, list[list[PassageMatch]]]:
    """Recover the section and passage order of each edition before prompt serialization."""
    keys = result.variants["standard_parent"].context_rows
    if result.id != case.id or len(scores) != len(keys) or scores.keys() != set(keys):
        raise ValueError(f"{case.id}: recorded search does not match the ranked context")
    branches = []
    context = []
    for version in case.request.versions:
        rows = []
        candidates = []
        sections = set()
        for key in keys:
            p = library[key]
            if version is not None and p.document.version != version:
                continue
            if (
                (version is None and p.document.status != "active")
                or not case.persona.permits(p.document.min_role)
                or p.document.family in case.forbidden_families
                or (case.request.scope.family and p.document.family != case.request.scope.family)
            ):
                raise ValueError("Unexpected source in answer evaluation")
            direct = p.section_id not in sections
            sections.add(p.section_id)
            rows.append(p)
            candidates.append(
                Candidate(
                    source=p,
                    fts_rank=None,
                    dense_rank=None,
                    rrf_rank=None,
                    rrf_score=None,
                    rerank_rank=None,
                    rerank_score=scores[key],
                    selected="direct" if direct else "sibling",
                )
            )
        if len(sections) > SECTION_BUDGET // len(case.request.versions):
            raise ValueError("More sections than the prompt budget")
        context.append(rows)
        branches.append(EditionSearch(version=version, omitted=False, passages=tuple(candidates)))
    if sum(map(len, context)) != len(keys):
        raise ValueError("Context includes an unexpected edition")
    trace = SearchTrace(
        persona=case.persona,
        embedding="recorded",
        limit=CANDIDATES,
        sections_per_search=SECTION_BUDGET // len(branches),
        ranking=tuple(branches),
    )
    return trace, context


async def measure() -> Scores:
    report = Report.model_validate_json((EVAL / "retrieval_report.json").read_bytes())
    if report.input_sha256 != fingerprint("golden_dataset"):
        raise ValueError("Regenerate the retrieval study first")
    library = sources()
    engine = engine_for(AppSettings())
    selected = {}
    try:
        for case, result in zip(cases("golden_dataset"), report.cases, strict=True):
            actual = await inspect_query(engine, case.persona, case.request)
            scores = {
                key_for(c.source): c.rerank_score
                for branch in actual.trace.ranking
                for c in branch.passages
                if c.selected
            }
            trace, _ = rebuild(case, result, scores, library)
            expected = prepare(case.request, trace)
            measured = prepare(case.request, actual.trace)
            if expected.prompt != measured.prompt or expected.gate != measured.gate:
                raise ValueError(f"{case.id}: unexpected prompt with measured scores")
            selected[case.id] = scores
    finally:
        await engine.dispose()
    return Scores(retrieval_sha256=report.input_sha256, selected=selected)


if __name__ == "__main__":
    write_json(PATH, asyncio.run(measure()).model_dump(mode="json"))
