"""Build the small, public follow-up view without shipping raw prompts or rank lists."""

from collections.abc import Mapping, Sequence

from citevault.domain.search import PassageMatch
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import Case, Requirement, section_of
from citevault.evaluation.metrics import Observation
from citevault.evaluation.transfer.archive import Archive, read_search
from citevault.evaluation.transfer.evaluate import Results
from citevault.evaluation.transfer.protocol import DIRECTORY, labels, pairs, registered
from citevault.evaluation.transfer.search import replay
from citevault.export import write_json
from citevault.rag.guardrails import MIN_SCORE, best
from citevault.rag.prompts import prepare

READER = DIRECTORY / "reader.json"


def describe_requirement(
    group: Requirement, methods: Mapping[str, Observation], library: Mapping[str, PassageMatch]
) -> dict[str, object]:
    # Context expansion keeps the leading hit first and appends its siblings in reading order.
    target = group.any_of[0]
    section = section_of(target)
    ranks = {
        method: obs.sections_at_5.index(section) + 1 if section in obs.sections_at_5 else None
        for method, obs in methods.items()
    }
    lead = next((k for k in methods["hybrid"].context_rows if section_of(k) == section), None)
    neighbor = None
    if lead is not None and lead not in group.any_of:
        passage, original = library[lead], library[target]
        if passage.section_id != original.section_id or passage.document != original.document:
            raise ValueError("The leading passage must belong to the same section and edition")
        neighbor = passage.model_dump(mode="json")
    return {**group.model_dump(mode="json"), "section_ranks": ranks, "neighbor": neighbor}


def presentation(
    bank: Sequence[Case], report: Results, library: Mapping[str, PassageMatch], searches: Archive
) -> dict[str, object]:
    citations = set()
    rows = []
    for case, row, raw in zip(bank, report.rows, searches.rows, strict=True):
        if row.id != case.id:
            raise ValueError("The study rows must follow the registered order")
        trace = replay(case, raw, library).hybrid.trace
        job = prepare(case.request, trace)
        if job.gate != row.gate or (job.prompt is None) != (row.recording is None):
            raise ValueError(f"{row.id}: generation gate differs from the original run")
        used = labels(case)
        for method, answer in [
            ("offline", row.offline),
            ("hybrid", row.extraction),
            ("hybrid", row.local),
            ("hybrid", row.assisted),
        ]:
            if not set(answer.cited).issubset(row.methods[method].context_rows):
                raise ValueError(f"{row.id}: answer cites an unselected source")
            used.update(answer.cited)
        if any(not case.persona.permits(library[key].document.min_role) for key in used):
            raise ValueError(f"{row.id}: source is inaccessible to this persona")
        citations.update(used)
        rows.append(
            {
                "id": case.id,
                "persona": case.persona.value,
                "request": case.request.model_dump(mode="json"),
                "requires": [describe_requirement(r, row.methods, library) for r in case.requires],
                "generated": row.recording is not None,
                "gate": row.gate.value,
                "scores": [best(b) for b in trace.ranking],
                "keyword_complete": row.methods["keyword"].complete,
                "hybrid_complete": row.methods["hybrid"].complete,
                "offline": row.offline.model_dump(mode="json"),
                "extraction": row.extraction.model_dump(mode="json"),
                "local": row.local.model_dump(mode="json"),
                "assisted": row.assisted.model_dump(mode="json"),
            }
        )
    return {
        "run_id": report.run_id,
        "threshold": MIN_SCORE,
        "usage": report.usage.model_dump(mode="json"),
        "assisted_over_local": report.assisted_over_local.model_dump(mode="json"),
        "pairs": [p.model_dump(mode="json") for p in pairs(bank)],
        "rows": rows,
        "citations": {k: library[k].model_dump(mode="json") for k in sorted(citations)},
    }


if __name__ == "__main__":
    report = Results.model_validate_json((DIRECTORY / "results.json").read_bytes())
    bank = registered()
    write_json(READER, presentation(bank, report, sources(), read_search(bank)))
