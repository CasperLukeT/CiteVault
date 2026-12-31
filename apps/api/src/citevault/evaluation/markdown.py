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
    g = report.generation
    r = report.retry
    negatives = report.total - report.answerable
    lines.extend(
        [
            "",
            "## Did the answer include every required fact?",
            "",
            f"Reranked hybrid search retrieved every required passage for **{methods['standard_parent'].complete}/{n}** questions. "
            f"The [answer study](https://casperluket.github.io/CiteVault/#results/answers) then checked which facts and citations reached the reader.",
            "",
            "| Answer method | Complete answers | Correct refusals |",
            "| --- | ---: | ---: |",
        ]
    )
    for label, totals in [
        ("Extract the first matching passage per edition", g.extraction),
        ("Gemini with citation, excerpt and value checks", g.without_category),
        ("Add the expense category check", g.answer),
        ("Also allow one search rewrite", r.totals),
    ]:
        lines.append(f"| {label} | {totals.complete}/{n} | {totals.refused}/{negatives} |")
    lines.extend(
        [
            "",
            f"**{g.valid_references}/{g.submitted}** draft references pointed to supplied passages. "
            f"**{g.checked}/{g.submitted}** statements passed the content checks. "
            "An exact row for a [general allowance](https://casperluket.github.io/CiteVault/#results/coffee-budget) "
            "did not establish a separate coffee benefit. The category check caught this but also rejected "
            "a [valid hotel paraphrase](https://casperluket.github.io/CiteVault/#results/overseas-hotel).",
            "",
            f"The checked pipeline gained {g.over_extraction.wins} complete answers and lost {g.over_extraction.losses} against extraction "
            f"(95% group bootstrap interval for the paired difference {g.over_extraction.low * 100:+.1f} to {g.over_extraction.high * 100:+.1f} percentage points). "
            f"Allowing one retry required {len(r.trials)} completed rewrites, {r.searches} additional searches, {r.answer_calls} new answer and {r.failed_attempts} failed attempt. "
            f"The base run recorded {g.calls} successful {g.model} generations and {g.failed_attempts} failed attempt. "
            f"Successful calls took {g.duration_p50_ms / 1000:.2f} s at p50 and {g.duration_p95_ms / 1000:.2f} s at p95, excluding search and pacing.",
            "",
            "This is a synthetic regression set. The category check and shared citation handling changed after we saw errors. "
            "A pass requires every labeled phrase and source. That test can miss a good paraphrase or overlook an unrelated extra claim. "
            f"[Answer run `{g.run_id[:12]}`](data/eval/latest_report.json) · [Recorded calls](data/fixtures/generations.json) · [Rewrite results](data/eval/rewrite_report.json)",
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
