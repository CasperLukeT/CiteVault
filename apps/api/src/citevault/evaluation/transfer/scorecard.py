"""Render the counts in the follow-up note from the unmodified score report."""

from citevault.evaluation.metrics import PairedChange
from citevault.evaluation.transfer.evaluate import Results
from citevault.evaluation.transfer.protocol import DIRECTORY, Outcomes


def difference(label: str, change: PairedChange) -> str:
    return (
        f"| {label} | {change.wins} | {change.losses} | {change.ties} "
        f"| {100 * change.difference:+.1f} | {100 * change.low:+.1f} to {100 * change.high:+.1f} |"
    )


def decisions(label: str, arm: Outcomes) -> str:
    total = arm.totals
    supported = total.complete + total.incomplete + total.declined
    controls = total.refused + total.overreach
    missing = [p for p in arm.pairs if p.reason == "absent"]
    access = [p for p in arm.pairs if p.reason == "access"]
    return (
        f"| {label} | {total.complete}/{supported} | {total.refused}/{controls} "
        f"| {sum(p.passed for p in missing)}/{len(missing)} "
        f"| {sum(p.passed for p in access)}/{len(access)} "
        f"| {arm.both_correct}/{len(arm.pairs)} |"
    )


def scorecard(report: Results) -> str:
    lines = [
        f"Run [`{report.run_id[:12]}`](results.json) · [Search orders](../../fixtures/transfer/search.json) · [Model outputs](../../fixtures/transfer/generations.json)",
        "",
        "| Reader | Complete | Correct refusals | Missing-rule pairs | Access pairs | All pairs |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
        decisions("Offline", report.offline),
        decisions("First match", report.extraction),
        decisions("Hybrid + local checks", report.local),
        decisions("Hybrid + Gemini + checks", report.assisted),
        "",
        "A pair earns one point only if the reader answers the supported question completely and declines its counterpart.",
        "",
        "| Search | All evidence | Recall@5 | MRR | nDCG@5 | Mean characters |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
    ]
    for key, name in [
        ("keyword", "Full text"),
        ("vector", "Vector"),
        ("fusion", "Fusion"),
        ("offline", "Full text + reranker"),
        ("hybrid", "Fusion + reranker"),
    ]:
        m = report.retrieval[key]
        lines.append(
            f"| {name} | {m.complete}/{m.answerable} | {m.recall_at_5:.3f} | "
            f"{m.mrr:.3f} | {m.ndcg_at_5:.3f} | {m.mean_context_chars:.0f} |"
        )
    lines += [
        "",
        "Both changes below use the same answerable questions. Differences and 95% bootstrap intervals are in percentage points.",
        "",
        "| Comparison | Wins | Losses | Ties | Change | Interval |",
        "| --- | ---: | ---: | ---: | ---: | ---: |",
        difference("Evidence with reranked fusion vs full text", report.hybrid_over_keywords),
        difference(
            "Complete answers with Gemini vs local checks on hybrid results",
            report.assisted_over_local,
        ),
    ]
    u = report.usage
    if (
        u.first_ms_median is not None
        and u.duration_ms_median is not None
        and u.duration_ms_p95 is not None
    ):
        lines.extend(
            [
                "",
                f"The {u.responses} saved completions used {u.tokens:,} tokens. Median time to first text was {u.first_ms_median / 1000:.2f} s. "
                f"Generation took {u.duration_ms_median / 1000:.2f} s at p50 and {u.duration_ms_p95 / 1000:.2f} s at p95. "
                "These timings exclude incomplete requests, pacing, retrieval and playback.",
            ]
        )
    return "\n".join(lines)


if __name__ == "__main__":
    print(scorecard(Results.model_validate_json((DIRECTORY / "results.json").read_bytes())))
