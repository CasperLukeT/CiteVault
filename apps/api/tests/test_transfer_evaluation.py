from collections.abc import Sequence
from pathlib import Path

import pytest

from citevault.adapters.llm.recordings import Recordings
from citevault.domain.search import PassageMatch
from citevault.evaluation.contexts import PATH, Scores
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import EVAL, Case, cases
from citevault.evaluation.runner import Report
from citevault.evaluation.summary import published_answers
from citevault.evaluation.transfer.__main__ import verify
from citevault.evaluation.transfer.evaluate import results
from citevault.evaluation.transfer.search import EditionRanks, SearchRecord


def prior_contexts(
    examples: Sequence[Case], library: dict[str, PassageMatch]
) -> tuple[list[SearchRecord], Recordings]:
    """Isolate answer evaluation with an empty keyword list and the old selected sections."""
    report = Report.model_validate_json((EVAL / "retrieval_report.json").read_bytes())
    original = {r.id: r.variants["standard_parent"].context_rows for r in report.cases}
    scores = Scores.model_validate_json(PATH.read_bytes())
    inputs = []
    for case in examples:
        editions = []
        for number in case.request.versions:
            ranked = [
                k
                for k in original[case.id]
                if number is None or library[k].document.version == number
            ]
            editions.append(
                EditionRanks(
                    version=number,
                    keywords=(),
                    vectors=tuple(ranked),
                    keyword_scores={},
                    hybrid_scores={k: scores.selected[case.id][k] or 0 for k in ranked},
                )
            )
        inputs.append(SearchRecord(id=case.id, editions=tuple(editions)))
    records = published_answers()
    keys = {records[c.id].recording for c in examples}
    matches = tuple(r for r in Recordings.load().entries if r.key in keys)
    return inputs, Recordings(entries=matches)


async def test_score_new_pairs_with_existing_drafts_and_no_keyword_results(tmp_path: Path) -> None:
    examples = [
        c
        for c in cases("golden_dataset")
        if c.id in {"case-closure", "blocked-case", "meals-change"}
    ]
    library = sources()
    inputs, calls = prior_contexts(examples, library)
    computed = await results(examples, inputs, library, calls)
    assert computed.retrieval["keyword"].complete == computed.offline.totals.complete == 0
    assert computed.offline.totals.declined == 2
    assert computed.retrieval["hybrid"].complete == computed.assisted.totals.complete == 2
    assert computed.assisted.both_correct == 1
    assert computed.usage.responses == len(calls.entries) > 0
    assert computed.usage.tokens > 0
    report = tmp_path / "report.json"
    report.write_text(computed.model_dump_json(), encoding="utf-8")
    verify(computed, report)
    with pytest.raises(ValueError, match="follow-up"):
        verify(computed.model_copy(update={"run_id": "wrong"}), report)
    previous = published_answers()
    for row in computed.rows:
        expected = previous[row.id]
        assert row.assisted == expected.answer
        assert row.recording == expected.recording
    with pytest.raises(ValueError, match="generation missing"):
        await results(examples, inputs, library, Recordings(entries=()))
    with pytest.raises(ValueError, match="Recording set"):
        await results(examples, inputs, library, Recordings.load())
    with pytest.raises(ValueError, match="Case or requested"):
        await results(examples, inputs[::-1], library, calls)
