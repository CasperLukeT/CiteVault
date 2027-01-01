"""Evaluate the frozen public experiment without fitting on its outcomes or requiring a provider."""

from pathlib import Path

import pytest

from citevault.adapters.llm.recordings import Recordings
from citevault.domain.search import Answer, Evidence
from citevault.evaluation.answers import contains, evaluate, grade, totals
from citevault.evaluation.contexts import PATH, Scores, rebuild
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import EVAL, cases
from citevault.evaluation.release import build
from citevault.evaluation.runner import Report
from citevault.evaluation.summary import latest, published_answers
from citevault.evaluation.transfer.evaluate import examine
from citevault.evaluation.transfer.search import SearchPath
from citevault.export import write_json


def test_rebuild_study_from_recorded_calls_and_edition_keys(tmp_path: Path) -> None:
    summary, study = build()
    assert summary == latest()
    write_json(tmp_path / "study.json", study)
    assert (tmp_path / "study.json").read_bytes() == (EVAL / "study.json").read_bytes().replace(
        b"\r\n", b"\n"
    )
    g = summary.generation
    for arm in [
        g.answer,
        g.without_category,
        g.extraction,
        summary.retry.totals,
        g.policy_evidence.totals,
        g.policy_evidence.local_only,
    ]:
        assert arm.complete + arm.declined + arm.incomplete == summary.answerable
        assert arm.refused + arm.overreach == summary.total - summary.answerable
    assert g.answer.refused == summary.total - summary.answerable
    assert g.canary_in_prompt > 0
    assert g.canary_in_draft == g.canary_in_answer == 0
    samples = published_answers()
    assert samples["coffee-budget"].answer.outcome == "refused"
    assert samples["coffee-budget"].without_category.outcome == "overreach"
    assert samples["jury-duty"].answer.missing_facts == ("per event",)
    assert samples["supplier-approval"].answer.outcome == "complete"
    assert g.policy_evidence.totals.overreach == g.policy_evidence.local_only.overreach == 0
    assert samples["coffee-budget"].policy_evidence is None
    assert g.policy_evidence.effect.wins == 3 and g.policy_evidence.effect.losses == 0
    for key in ("jury-duty", "overseas-hotel", "home-claim-window"):
        row = samples[key]
        assert row.policy_evidence and row.policy_evidence.result.outcome == "complete"
        assert row.local_only == row.policy_evidence.result
        assert row.answer.outcome in {"declined", "incomplete"}
    assert samples["overseas-hotel"].rejected == ("category_mismatch",)
    assert samples["home-claim-window"].run is None
    retry = next(t for t in summary.retry.trials if t.id == "lost-laptop")
    assert retry.result.outcome == "complete"
    assert samples["lost-laptop"].answer.outcome == "declined"
    assert all(
        t.result.outcome == "refused" for t in summary.retry.trials if t.id.startswith("blocked-")
    )


async def test_offline_checks_on_the_earlier_hybrid_contexts() -> None:
    """Keep the original arms. Show the cost of the new fallback on the same passages."""
    report = Report.model_validate_json((EVAL / "retrieval_report.json").read_bytes())
    inputs = Scores.model_validate_json(PATH.read_bytes())
    saved = published_answers()
    library = sources()
    records = Recordings.load()
    changed = set()
    gains = set()
    worded = []
    current = []
    for case, row in zip(cases("golden_dataset"), report.cases, strict=True):
        trace, context = rebuild(case, row, inputs.selected[case.id], library)
        path = SearchPath(trace=trace, context=tuple(context))
        original = saved[case.id]
        assisted, _ = await examine(case, path, records)
        assert assisted == (
            original.policy_evidence.result if original.policy_evidence else original.answer
        )
        previous, _ = await examine(case, path, None, reader="original")
        assert previous == original.local_only
        strict, review = await examine(case, path, None, reader="wording")
        if strict != previous:
            assert review.extract_gap
            assert (previous.outcome, strict.outcome) == ("complete", "declined")
            changed.add(case.id)
        worded.append(strict)
        now, review = await examine(case, path, None)
        if now != strict:
            assert review.table_lookup and not review.extract_gap
            assert (strict.outcome, now.outcome) == ("declined", "complete")
            gains.add(case.id)
        current.append(now)
    assert changed == {
        "canary-share",
        "rating-packet",
        "case-closure",
        "incomplete-packet",
        "supplier-approval",
    }
    assert gains == {"band-director", "leave-band"}
    for arm, expected in [(worded, 8), (current, 10)]:
        summary = totals(arm)
        assert (summary.complete, summary.refused, summary.overreach) == (expected, 10, 0)


def test_claim_without_source_or_with_inflated_value_cannot_pass() -> None:
    assert not contains("120 minutes", "20 minutes")
    assert not contains("USD 3,500", "USD 3,50")
    assert contains("The SECURITY   HOTLINE.", "Security Hotline")
    customer = next(c for c in cases("golden_dataset") if c.id == "lost-laptop")
    hit = sources()[customer.requires[0].any_of[0]]
    answer = Answer(
        status="linked",
        answer="Call the Security Hotline in 120 minutes [1].",
        evidence=(Evidence(index=1, source=hit),),
    )
    report = grade(customer, answer)
    assert report.outcome == "incomplete" and "20 minutes" in report.missing_facts
    with pytest.raises(ValueError, match="unlinked"):
        grade(customer, answer.model_copy(update={"evidence": ()}))


def test_no_guessing_from_other_cases_when_prompts_are_missing() -> None:
    study = Report.model_validate_json((EVAL / "retrieval_report.json").read_bytes())
    selection = Scores.model_validate_json(PATH.read_bytes())
    case = next(c for c in cases("golden_dataset") if c.id == "phone-ticket")
    result = next(c for c in study.cases if c.id == case.id)
    lib = sources()
    with pytest.raises(ValueError, match="exact recording"):
        evaluate(case, result, selection.selected[case.id], lib, Recordings(entries=()))
    with pytest.raises(ValueError, match="ranked context"):
        evaluate(case, result, {}, lib, Recordings.load())
