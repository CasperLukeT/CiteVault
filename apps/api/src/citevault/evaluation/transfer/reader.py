"""Build the small, public follow-up view without shipping raw prompts or rank lists."""

import argparse
import asyncio
import json
from collections.abc import Mapping, Sequence

from citevault.domain.search import PassageMatch
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import Case, Requirement, key_for, section_of
from citevault.evaluation.metrics import Observation
from citevault.evaluation.transfer.archive import Archive, read_search
from citevault.evaluation.transfer.evaluate import Results, examine
from citevault.evaluation.transfer.protocol import (
    DIRECTORY,
    Outcomes,
    labels,
    pairs,
    registered,
    score,
)
from citevault.evaluation.transfer.scorecard import decisions
from citevault.evaluation.transfer.search import replay
from citevault.export import write_json
from citevault.rag.guardrails import MIN_SCORE, best
from citevault.rag.interval_evidence import select_interval
from citevault.rag.prompts import digest, prepare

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


async def presentation(
    bank: Sequence[Case], report: Results, library: Mapping[str, PassageMatch], searches: Archive
) -> dict[str, object]:
    citations = set()
    rows = []
    updated = {}
    wording = {}
    for case, row, raw in zip(bank, report.rows, searches.rows, strict=True):
        if row.id != case.id:
            raise ValueError("The study rows must follow the registered order")
        views = replay(case, raw, library)
        trace = views.hybrid.trace
        job = prepare(case.request, trace)
        if job.gate != row.gate or (job.prompt is None) != (row.recording is None):
            raise ValueError(f"{row.id}: generation gate differs from the original run")
        # Replay the deployed fallback on the very same keyword hits. The experimental
        # arms and the first measurement's identifier stay untouched.
        current, review = await examine(case, views.offline, None)
        updated[row.id] = current
        strict, _ = await examine(case, views.offline, None, reader="wording")
        wording[row.id] = strict
        gap = review.extract_gap
        table = None
        used = labels(case)
        if gap:
            if (
                current.outcome not in {"declined", "refused"}
                or current.cited
                or strict != current
                or not any(library[k].passage_id == gap.passage_id for k in row.offline.cited)
                or any(word not in case.request.question for word in gap.terms)
            ):
                raise ValueError(f"{row.id}: inconsistent withheld quote")
        elif point := review.table_lookup:
            [context] = views.offline.context
            match = select_interval(point, context)
            if (
                not match
                or point.literal not in case.request.question
                or strict != row.offline
                or current.cited
                != tuple(key_for(p) for p in (match.row, match.instruction, match.scope))
            ):
                raise ValueError(f"{row.id}: inconsistent table check")
            keys = [
                key_for(p)
                for p in sorted(context, key=lambda p: p.ordinal)
                if p.section_id == match.row.section_id and p.kind == "table_row"
            ]
            if not set(keys).issubset(row.methods["offline"].context_rows):
                raise ValueError(f"{row.id}: table includes an unselected source")
            table = {"point": point.model_dump(mode="json"), "rows": keys}
            used.update(keys)
        elif current != row.offline or strict != current:
            raise ValueError(f"{row.id}: unexplained change in the offline answer")
        for method, answer in [
            ("offline", row.offline),
            ("offline", current),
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
                "updated": current.model_dump(mode="json"),
                **({"table": table} if table else {}),
                "extract_gap": gap.model_dump(mode="json") if gap else None,
                "extraction": row.extraction.model_dump(mode="json"),
                "local": row.local.model_dump(mode="json"),
                "assisted": row.assisted.model_dump(mode="json"),
            }
        )
    return {
        "run_id": report.run_id,
        "update_id": digest(
            [
                report.run_id,
                [(r["id"], r["updated"], r["extract_gap"], r.get("table")) for r in rows],
            ]
        ),
        "wording_check": score(bank, wording).model_dump(mode="json"),
        "offline_check": score(bank, updated).model_dump(mode="json"),
        "threshold": MIN_SCORE,
        "usage": report.usage.model_dump(mode="json"),
        "assisted_over_local": report.assisted_over_local.model_dump(mode="json"),
        "pairs": [p.model_dump(mode="json") for p in pairs(bank)],
        "rows": rows,
        "citations": {k: library[k].model_dump(mode="json") for k in sorted(citations)},
    }


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--check", action="store_true", help="Compare without writing files")
    args = parser.parse_args()
    report = Results.model_validate_json((DIRECTORY / "results.json").read_bytes())
    bank = registered()
    content = asyncio.run(presentation(bank, report, sources(), read_search(bank)))
    if args.check:
        if json.loads(READER.read_bytes()) != content:
            raise ValueError("The updated offline reader differs from the published results")
    else:
        write_json(READER, content)
    print(f"Offline recheck {content['update_id']} (post-study)")
    print(decisions("First offline reader", report.offline))
    print(decisions("Wording check", Outcomes.model_validate(content["wording_check"])))
    print(decisions("Updated offline reader", Outcomes.model_validate(content["offline_check"])))


if __name__ == "__main__":
    main()
