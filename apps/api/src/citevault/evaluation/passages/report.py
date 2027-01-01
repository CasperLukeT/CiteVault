"""Rebuild eligible quotations from the recorded SQL order and scores. No model or DB."""

import math
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, timedelta
from hashlib import sha256
from statistics import median
from uuid import UUID

from pydantic import TypeAdapter

from citevault.adapters.llm.flashrank import REVISION
from citevault.adapters.llm.windows import PAIR_LIMIT
from citevault.application.retrieval import Branch
from citevault.core.config import ROOT
from citevault.domain.evidence import Edition
from citevault.domain.search import Current, PassageMatch, Question
from citevault.evaluation.corpus import edition_sources
from citevault.evaluation.passages.inputs import Trial, trials
from citevault.evaluation.passages.run import (
    MANUAL,
    METHODS,
    Observation,
    Reading,
    Snapshot,
    observe,
)
from citevault.rag.fusion import Retrieval
from citevault.rag.prompts import digest

DIRECTORY = ROOT / "data/eval/passages"
ARCHIVE = DIRECTORY / "observations.jsonl"
ROW = TypeAdapter(Reading)
NAMES = {
    "fts": "PostgreSQL only",
    "limit_256": "256 tokens",
    "limit_512": "512 tokens",
    "windows": "Overlapping parts",
}


def load() -> list[Reading]:
    return [ROW.validate_json(line, strict=True) for line in ARCHIVE.read_bytes().splitlines()]


@dataclass(frozen=True)
class Saved:
    scores: dict[UUID, float]

    def score(self, question: str, hits: Sequence[PassageMatch]) -> dict[UUID, float]:
        if {p.passage_id for p in hits} != self.scores.keys():
            raise ValueError("Missing or unexpected passage")
        return self.scores


def restore(index: int, trial: Trial, row: Reading) -> Snapshot:
    if (
        trial.name != row.name
        or sha256(trial.markdown()).hexdigest() != row.file_sha256
        or set(row.results) != set(METHODS)
    ):
        raise ValueError(f"{trial.name}: unexpected file or method")
    edition = Edition(
        family=MANUAL.family,
        version=index,
        code=MANUAL.code,
        title=MANUAL.title,
        department=MANUAL.department,
        min_role=MANUAL.min_role,
        effective_from=date(2025, 1, 1) + timedelta(days=index - 1),
        sha256=row.file_sha256,
        file=row.file_sha256 + ".md",
    )
    rows = list(edition_sources(edition, trial.markdown(), active=True).values())
    order = row.results["fts"].order
    if (
        sorted(order) != list(range(len(rows)))
        or len(row.sizes) != len(rows)
        or any(n <= 0 for n in row.sizes)
        or [p.content for p in rows] != trial.texts()
    ):
        raise ValueError(f"{trial.name}: unexpected SQL results")
    branch = Branch(
        None,
        Retrieval([rows[i] for i in order], []),
        {p.section_id: [p] for p in rows},
        [],
        0,
        0,
        0,
    )
    question = Question(question=trial.rule.question, scope=Current(family=MANUAL.family))
    return Snapshot(trial, question, branch)


def replay_model(
    row: Reading, name: str, value: Observation, by_index: dict[int, PassageMatch]
) -> Saved | None:
    error = f"{row.name}: invalid ranking for {name}"
    n = len(by_index)
    if set(value.order) != set(by_index) or len(value.order) != n:
        raise ValueError(error)
    if not math.isfinite(value.rank_ms) or value.rank_ms < 0:
        raise ValueError(error)
    if name == "fts":
        if value.scores or value.pairs or value.winner is not None or value.rank_ms != 0:
            raise ValueError(error)
        return None

    if len(value.scores) != n or any(not 0 <= s <= 1 for s in value.scores):
        raise ValueError(error)
    if value.pairs < n or (name != "windows" and value.pairs != n):
        raise ValueError(error)
    leader = value.order[0]
    split = name == "windows" and row.sizes[leader] > PAIR_LIMIT
    if split != (value.winner is not None):
        raise ValueError(error)
    if value.winner is not None:
        start, end = value.winner
        if not 0 <= start < end <= len(by_index[leader].content):
            raise ValueError(error)

    scores = {by_index[i].passage_id: s for i, s in zip(value.order, value.scores, strict=True)}
    return Saved(scores)


async def verify(rows: Sequence[Reading]) -> str:
    for index, (trial, row) in enumerate(zip(trials(), rows, strict=True), 1):
        sample = restore(index, trial, row)
        hits = sample.branch.hits.fts
        by_index = {sample.index(p): p for p in hits}
        for name, value in row.results.items():
            actual = await observe(sample, replay_model(row, name, value, by_index))
            if (value.order, value.cited, value.paragraph_check) != (
                actual.order,
                actual.cited,
                actual.paragraph_check,
            ):
                raise ValueError(f"{row.name}: inconsistent order or citation for {name}")
    return digest(
        [
            REVISION,
            [t.rule.question for t in trials()],
            [ROW.dump_python(r, mode="json") for r in rows],
        ]
    )


def scorecard(rows: Sequence[Reading], run_id: str) -> str:
    groups = list(zip(trials(), rows, strict=True))
    lines = [
        f"Run [`{run_id[:12]}`](observations.jsonl)",
        "",
        "| Order | Right passage first | Right passage cited | Correct refusals | Pairs scored | Median rank time |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    ordinary = [(t, r) for t, r in groups if t.position != "mixed"]
    for key in METHODS:
        pos = [r.results[key] for t, r in ordinary if t.present]
        neg = [r.results[key] for t, r in ordinary if not t.present]
        pairs = sum(p.pairs for p in pos)
        timing = f"{median(p.rank_ms for p in pos):.1f} ms" if pairs else "—"
        lines.append(
            f"| {NAMES[key]} | {sum(p.order[0] == 2 for p in pos)}/{len(pos)} "
            f"| {sum(p.cited == 2 for p in pos)}/{len(pos)} "
            f"| {sum(p.cited is None for p in neg)}/{len(neg)} | {pairs} | {timing} |"
        )
    mixed = [(t, r.results["windows"]) for t, r in groups if t.position == "mixed"]
    lines.extend(
        [
            "",
            "| Mixed paragraph | Supporting citation | Correct refusals |",
            "| --- | ---: | ---: |",
        ]
    )
    for label, field in [("Earlier wording check", "paragraph_check"), ("Sentence check", "cited")]:
        support = [p for t, p in mixed if t.present]
        absent = [p for t, p in mixed if not t.present]
        lines.append(
            f"| {label} | {sum(getattr(p, field) == 0 for p in support)}/{len(support)} "
            f"| {sum(getattr(p, field) is None for p in absent)}/{len(absent)} |"
        )
    return "\n".join(lines)
