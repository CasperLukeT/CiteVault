"""Evaluate the public questions on the real read role with no online providers."""

import argparse
import asyncio
import hashlib
import platform
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from statistics import median
from time import perf_counter

import numpy as np
from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.session import engine_for
from citevault.adapters.llm.fixtures import DIRECTORY, FixtureProvider
from citevault.adapters.llm.flashrank import REVISION, LocalReranker
from citevault.application.retrieval import Branch, retrieve
from citevault.core.config import ROOT, AppSettings
from citevault.domain.embedding import MODEL, EmbeddingInput
from citevault.domain.search import Contract, PassageMatch
from citevault.evaluation.dataset import EVAL, Case, Split, cases, checked_cases, key_for
from citevault.evaluation.metrics import (
    Observation,
    Summary,
    contains_all,
    measure,
    paired_interval,
    summarize,
)
from citevault.evaluation.summary import Comparison, TimeSummary
from citevault.export import write_json
from citevault.rag.fusion import Cut
from citevault.rag.ranking import SECTION_BUDGET, CrossEncoder, context_for, interleave, rerank


class CandidateAudit(Contract):
    shared: int
    unique: int
    keyword_first_removed: bool
    dense_first_removed: bool
    available: bool | None
    retained: dict[Cut, bool | None]
    lost_ranks: dict[str, int]


class Result(Contract):
    id: str
    group: str
    variants: dict[str, Observation]
    candidates: CandidateAudit
    forbidden_seen: bool


def audit(case: Case, branches: Sequence[Branch]) -> CandidateAudit:
    expected = {key for requirement in case.requires for key in requirement.any_of}
    sets = {
        cut: {key_for(row) for branch in branches for row in branch.hits.candidates(cut)}
        for cut in Cut
    }
    shared = 0
    fts_missing = False
    dense_missing = False
    lost = {}
    for branch in branches:
        positions = branch.hits.positions
        shared += sum(r.fts_rank is not None and r.dense_rank is not None for r in positions)
        fts_missing |= bool(
            branch.hits.fts and key_for(branch.hits.fts[0]) not in sets[Cut.STANDARD]
        )
        dense_missing |= bool(
            branch.hits.dense and key_for(branch.hits.dense[0]) not in sets[Cut.STANDARD]
        )
        for rank, hit in enumerate(branch.hits.candidates(Cut.UNION), 1):
            key = key_for(hit)
            if key in expected and key not in sets[Cut.STANDARD]:
                lost[key] = rank
    retained = {cut: contains_all(case, rows) if expected else None for cut, rows in sets.items()}
    return CandidateAudit(
        shared=shared,
        unique=len(sets[Cut.UNION]),
        keyword_first_removed=fts_missing,
        dense_first_removed=dense_missing,
        available=retained[Cut.UNION],
        retained=retained,
        lost_ranks=lost,
    )


def assess(
    case: Case,
    branches: Sequence[Branch],
    lists: Sequence[Sequence[PassageMatch]],
    *,
    expand: bool = False,
) -> Observation:
    budget = SECTION_BUDGET // len(branches)
    context = [
        context_for(branch, ranking, expand=expand, limit=budget)
        for branch, ranking in zip(branches, lists, strict=True)
    ]
    return measure(case, interleave(lists), interleave(context))


@dataclass(frozen=True)
class Sample:
    result: Result
    times: dict[str, float]
    counts: dict[str, int]


async def run_case(
    engine: AsyncEngine, case: Case, fixtures: FixtureProvider, model: CrossEncoder, step: int
) -> Sample:
    vector = fixtures.lookup(EmbeddingInput.question(case.request.question))
    branches = await retrieve(engine, case.persona, case.request, vector, evaluate=True)
    visible = [row for branch in branches for family in branch.parents.values() for row in family]
    forbidden = any(
        not case.persona.permits(hit.document.min_role)
        or hit.document.family in case.forbidden_families
        for hit in visible
    )
    if forbidden:
        raise ValueError(f"{case.id}: inaccessible evidence in retrieval")
    variants = {}
    for label, rows in {
        "fts": [b.hits.fts for b in branches],
        "fts_cover": [b.cover for b in branches],
        "dense": [b.hits.dense for b in branches],
        "rrf": [b.hits.candidates(Cut.STANDARD) for b in branches],
    }.items():
        variants[label] = assess(case, branches, rows)
        variants[label + "_parent"] = assess(case, branches, rows, expand=True)
    times = {
        "fts_sql": sum(b.keyword_ms for b in branches),
        "dense_sql": sum(b.dense_ms for b in branches),
        "fts_cover_sql": sum(b.cover_ms for b in branches),
    }
    counts = {}
    # Rotate execution order so a single candidate cut is not always measured first.
    cuts = list(Cut)
    offset = step % len(cuts)
    for cut in cuts[offset:] + cuts[:offset]:
        start = perf_counter()
        rankings = [rerank(case.request.question, b, cut, model).rows for b in branches]
        times[cut.value] = 1000 * (perf_counter() - start)
        counts[cut.value] = sum(len(rows) for rows in rankings)
        variants[cut.value + "_rank"] = assess(case, branches, rankings)
        variants[cut.value + "_parent"] = assess(case, branches, rankings, expand=True)
    return Sample(
        Result(
            id=case.id,
            group=case.group,
            variants=variants,
            candidates=audit(case, branches),
            forbidden_seen=forbidden,
        ),
        times,
        counts,
    )


def compare(results: Sequence[Result], left: str, right: str) -> Comparison:
    pairs = [
        (r.group, r.variants[left], r.variants[right])
        for r in results
        if r.variants[left].complete is not None
    ]
    return Comparison(
        baseline=left,
        candidate=right,
        recall_at_5=paired_interval(
            [(group, a.recall_at_5 or 0.0, b.recall_at_5 or 0.0) for group, a, b in pairs]
        ),
        completeness=paired_interval(
            [(group, float(bool(a.complete)), float(bool(b.complete))) for group, a, b in pairs]
        ),
    )


class Report(Contract):
    split: Split
    input_sha256: str
    embedding_model: str
    ranker_revision: str
    summaries: dict[str, Summary]
    comparisons: list[Comparison]
    cases: list[Result]


def fingerprint(split: Split) -> str:
    """Bind the public inputs to the implementation that produced the ranking study."""
    h = hashlib.sha256()
    package = ROOT / "apps/api/src/citevault"
    for path in [
        EVAL / f"{split}.json",
        ROOT / "data/seed/manifest.json",
        DIRECTORY / "embeddings.json",
        *[
            package / f
            for f in (
                "adapters/db/library.py",
                "adapters/db/vectors.py",
                "adapters/llm/flashrank.py",
                "application/retrieval.py",
                "domain/embedding.py",
                "evaluation/metrics.py",
                "evaluation/runner.py",
                "evaluation/dataset.py",
                "rag/fusion.py",
                "rag/ranking.py",
            )
        ],
    ]:
        h.update(path.relative_to(ROOT).as_posix().encode() + b"\0")
        h.update(hashlib.sha256(path.read_bytes().replace(b"\r\n", b"\n")).digest())
    return h.hexdigest()


def describe(split: Split, results: list[Result]) -> Report:
    summaries = {
        method: summarize([r.variants[method] for r in results])
        for method in sorted(results[0].variants)
    }
    comparisons = [
        compare(results, a, b)
        for a, b in [
            ("fts", "fts_cover"),
            ("fts", "fts_parent"),
            ("dense", "dense_parent"),
            ("rrf", "rrf_parent"),
            ("fts_parent", "rrf_parent"),
            ("fts", "dense"),
            ("dense", "rrf"),
            ("fts", "rrf"),
            ("rrf", "standard_rank"),
            ("standard_rank", "standard_parent"),
            ("standard_rank", "reserve_rank"),
            ("standard_rank", "union_rank"),
            ("fts_parent", "standard_parent"),
            ("dense_parent", "standard_parent"),
            ("rrf_parent", "standard_parent"),
            ("fts_parent", "dense_parent"),
            ("fts", "standard_parent"),
            ("dense", "standard_parent"),
        ]
    ]
    return Report(
        split=split,
        input_sha256=fingerprint(split),
        embedding_model=MODEL,
        ranker_revision=REVISION,
        summaries=summaries,
        comparisons=comparisons,
        cases=results,
    )


def timings(samples: Sequence[Sample]) -> dict[str, TimeSummary]:
    result = {}
    for method in samples[0].times:
        times = [s.times[method] for s in samples]
        counts = [s.counts[method] for s in samples if method in s.counts]
        result[method] = TimeSummary(
            count=len(times),
            p50_ms=median(times),
            p95_ms=float(np.quantile(times, 0.95)),
            mean_pairs=sum(counts) / len(counts) if counts else None,
        )
    return result


async def run(split: Split, *, write: bool, repeat: int, smoke: bool) -> None:
    checked_cases()
    records = cases(split)
    if smoke:
        records = [records[i] for i in [0, 4, 8, -2, -1]]
    fixtures = FixtureProvider.load()
    start = perf_counter()
    ranker = LocalReranker()
    load_ms = 1000 * (perf_counter() - start)
    engine = engine_for(AppSettings())
    samples = []
    try:
        # Keep initialization and cold inference separate from all warm percentiles.
        cold = await run_case(engine, records[0], fixtures, ranker, 0)
        for iteration in range(repeat):
            for i, case in enumerate(records):
                samples.append(await run_case(engine, case, fixtures, ranker, i + iteration))
    finally:
        await engine.dispose()
    results = [s.result for s in samples[: len(records)]]
    if any(s.result != results[i % len(results)] for i, s in enumerate(samples)):
        raise ValueError("Inconsistent rankings across repeated trials")
    report = describe(split, results)
    durations = timings(samples)
    for method, score in report.summaries.items():
        print(
            f"{method:19} Recall@5 {score.recall_at_5:.3f} MRR {score.mrr:.3f} Complete {score.complete}/{score.answerable}"
        )
    print(
        "Newly missing evidence:",
        [
            r.id
            for r in results
            if r.candidates.available and not r.candidates.retained[Cut.STANDARD]
        ],
    )
    for method in Cut:
        print(method.value, "p95 ms", round(durations[method.value].p95_ms, 1))
    if write and not smoke:
        name = "retrieval" if split == "golden_dataset" else "development"
        write_json(EVAL / f"{name}_report.json", report.model_dump(mode="json"))
        write_json(
            EVAL / f"{name}_timings.json",
            {
                "utc": datetime.now(UTC).isoformat(timespec="seconds"),
                "input_sha256": report.input_sha256,
                "platform": platform.system() + " " + platform.machine(),
                "trials": repeat,
                "ranker_load_ms": load_ms,
                "cold_first_cut_ms": cold.times[Cut.STANDARD.value],
                "measurements": {
                    name: value.model_dump(mode="json") for name, value in durations.items()
                },
            },
        )
    if smoke and split == "golden_dataset":
        recorded = Report.model_validate_json((EVAL / "retrieval_report.json").read_bytes())
        if recorded.input_sha256 != report.input_sha256:
            raise ValueError("Regenerate the evaluation after changing any labeled input")
        by_id = {r.id: r for r in recorded.cases}
        for result in results:
            verify_smoke(by_id[result.id], result)


def verify_smoke(expected: Result, actual: Result) -> None:
    if actual.forbidden_seen or expected.candidates != actual.candidates:
        raise ValueError(f"Candidate regression in {actual.id}")
    if actual.variants.keys() != expected.variants.keys():
        raise ValueError("Method set changed")
    for method, observation in actual.variants.items():
        reference = expected.variants[method]
        # Quantized ONNX kernels can reorder nearby scores on different CPUs.
        # Check the measured evidence and first relevant section for those methods.
        if method.startswith(tuple(cut.value + "_" for cut in Cut)):
            matched = (reference.complete, reference.recall_at_5, reference.reciprocal_rank) == (
                observation.complete,
                observation.recall_at_5,
                observation.reciprocal_rank,
            )
        else:
            matched = reference == observation
        if not matched:
            raise ValueError(f"Retrieval regression in {actual.id} ({method})")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--development", action="store_true")
    parser.add_argument("--smoke", action="store_true")
    parser.add_argument("--write", action="store_true")
    parser.add_argument("--repeat", type=int, choices=range(1, 11), default=1)
    args = parser.parse_args()
    asyncio.run(
        run(
            "development" if args.development else "golden_dataset",
            write=args.write,
            repeat=args.repeat,
            smoke=args.smoke,
        )
    )


if __name__ == "__main__":
    main()
