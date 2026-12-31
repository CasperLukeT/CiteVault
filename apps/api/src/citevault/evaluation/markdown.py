"""Keep the public scorecard synchronized with the released retrieval study."""

from pathlib import Path

from citevault.evaluation.summary import StudySummary

START = "<!-- retrieval-study:start -->"
END = "<!-- retrieval-study:end -->"
METHODS = [
    ("Keyword", "fts", "fts_parent"),
    ("Vector", "dense", "dense_parent"),
    ("Hybrid", "rrf", "rrf_parent"),
    ("Hybrid + reranker", "standard_rank", "standard_parent"),
]


def scorecard(report: StudySummary) -> str:
    n = report.answerable
    methods = report.methods
    comparison = next(
        c
        for c in report.comparisons
        if c.baseline == "fts_parent" and c.candidate == "standard_parent"
    )
    effect = comparison.completeness
    lines = [
        f"**{n} answerable questions** across {effect.groups} fact groups. "
        f"The {report.total - n} expected refusals are excluded here. "
        "A success requires every labeled passage in the final context.",
        "",
        "| Search | One passage per section | Full sections | Mean characters with full sections |",
        "| --- | ---: | ---: | ---: |",
    ]
    for label, single, full in METHODS:
        lines.append(
            f"| {label} | {methods[single].complete}/{n} | "
            f"{methods[full].complete}/{n} | {methods[full].mean_context_chars:.0f} |"
        )
    t = report.timings
    lines.extend(
        [
            "",
            f"With full sections, reranked hybrid search beat keyword search on **{effect.wins}** "
            f"{'question' if effect.wins == 1 else 'questions'}, lost on **{effect.losses}** and tied on **{effect.ties}**. "
            f"The paired change was {effect.difference * 100:+.1f} percentage points "
            f"(95% group bootstrap interval {effect.low * 100:.1f} to {effect.high * 100:.1f}).",
            "",
            "Reading whole sections increased the mean keyword context from "
            f"{methods['fts'].mean_context_chars:.0f} to {methods['fts_parent'].mean_context_chars:.0f} characters. "
            f"The standard candidate cut and local reranker took {t.measurements['standard'].p95_ms:.0f} ms "
            f"at p95 across {t.measurements['standard'].count} warm measurements on {t.platform}. "
            "Embedding and generation time are excluded.",
            "",
            f"Access checks found **{report.forbidden_seen}/{report.access_cases}** scenarios with forbidden "
            "passages in the retrieved sections. "
            f"[Run `{t.input_sha256[:12]}`](data/eval/retrieval_timings.json) · "
            "[Labels](data/eval/golden_dataset.json) · [Raw ranking results](data/eval/retrieval_report.json)",
        ]
    )
    return "\n".join(lines)


def update_readme(path: Path, report: StudySummary) -> None:
    content = path.read_text(encoding="utf-8")
    if content.count(START) != 1 or content.count(END) != 1:
        raise ValueError("Missing or repeated README scorecard markers")
    before, remainder = content.split(START)
    _, after = remainder.split(END)
    updated = before + START + "\n\n" + scorecard(report) + "\n\n" + END + after
    path.write_text(updated, encoding="utf-8", newline="\n")
