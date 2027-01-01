"""Compare the saved search against a fresh PostgreSQL and CPU run without generating text."""

import asyncio
from collections import defaultdict
from collections.abc import Mapping, Sequence

from citevault.domain.search import PassageMatch
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import Case
from citevault.evaluation.transfer.archive import Archive, read_search
from citevault.evaluation.transfer.capture import measure
from citevault.evaluation.transfer.evaluate import examine
from citevault.evaluation.transfer.protocol import registered
from citevault.evaluation.transfer.search import replay
from citevault.rag.prompts import prepare


def changes(
    bank: Sequence[Case],
    library: Mapping[str, PassageMatch],
    reference: Archive,
    fresh: Archive,
) -> dict[str, list[str]]:
    """Compare decisions, not floating-point scores or timing across machines."""
    reference.validate_bank(bank)
    fresh.validate_bank(bank)
    differences: dict[str, list[str]] = defaultdict(list)
    for case, before, now in zip(bank, reference.rows, fresh.rows, strict=True):
        old = replay(case, before, library)
        new = replay(case, now, library)
        editions = list(zip(before.editions, now.editions, strict=True))
        if any(a.keywords != b.keywords for a, b in editions):
            differences["SQL keyword order"].append(case.id)
        if any(a.vectors != b.vectors for a, b in editions):
            differences["SQL vector order"].append(case.id)
        for name, a in old.methods.items():
            b = new.methods[name]
            if set(a.context_rows) != set(b.context_rows):
                differences[f"{name} passages"].append(case.id)
            elif a.context_rows != b.context_rows:
                differences[f"{name} passage order only"].append(case.id)
            if a.complete != b.complete:
                differences[f"{name} evidence coverage"].append(case.id)
        previous = prepare(case.request, old.hybrid.trace)
        current = prepare(case.request, new.hybrid.trace)
        if previous.gate != current.gate:
            differences["generation gate"].append(case.id)
        if previous.prompt != current.prompt:
            differences["generation input"].append(case.id)
            if previous.prompt and current.prompt:
                before_ids = {p.passage_id for p in previous.sources}
                after_ids = {p.passage_id for p in current.sources}
                if before_ids != after_ids:
                    differences["generation source set"].append(case.id)
    return dict(differences)


async def main() -> None:
    bank = registered()
    library = sources()
    reference = read_search(bank)
    fresh = await measure(bank, library)
    delta = changes(bank, library, reference, fresh)
    offline = []
    for case, before, now in zip(bank, reference.rows, fresh.rows, strict=True):
        baseline = await examine(case, replay(case, before, library).offline, None)
        actual = await examine(case, replay(case, now, library).offline, None)
        if actual != baseline:
            offline.append(case.id)
    if offline:
        delta["updated offline answers or checks"] = offline
    print(f"Compared {len(bank)} searches from {reference.platform} with {fresh.platform}")
    if not delta:
        print("SQL ranks, contexts, evidence coverage, gates and prompts match.")
    if not offline:
        print(f"All {len(bank)} updated offline answers and checks match.")
    for label, ids in sorted(delta.items()):
        print(f"Different {label} ({len(ids)}): {', '.join(ids)}")
    if any(label.endswith("evidence coverage") for label in delta):
        raise SystemExit("Required evidence coverage changed. Review before publishing.")
    if "generation input" in delta:
        print("Changed prompts cannot reuse the original model replies. No generation attempted.")


if __name__ == "__main__":
    asyncio.run(main())
