import json
from collections import Counter

import pytest

from citevault.adapters.llm.recordings import Recordings
from citevault.evaluation.corpus import sources
from citevault.evaluation.transfer.archive import ANSWERS, read_search
from citevault.evaluation.transfer.evaluate import Results, assess_case
from citevault.evaluation.transfer.protocol import DIRECTORY, registered
from citevault.evaluation.transfer.reader import READER, presentation
from citevault.evaluation.transfer.recheck import changes
from citevault.evaluation.transfer.scorecard import scorecard


def test_transfer_readers_see_the_same_results_and_passages() -> None:
    report = Results.model_validate_json((DIRECTORY / "results.json").read_bytes())
    assert scorecard(report) in (DIRECTORY / "README.md").read_text(encoding="utf-8")
    bank = registered()
    library = sources()
    searches = read_search(bank)
    assert json.loads(READER.read_bytes()) == presentation(bank, report, library, searches)
    with pytest.raises(ValueError, match="registered order"):
        presentation(bank[::-1], report, library, searches)
    first, *rest = report.rows
    wrong = first.assisted.model_copy(update={"cited": ("unknown/1/1.0/0",)})
    edit = first.model_copy(update={"assisted": wrong})
    with pytest.raises(ValueError, match="unselected source"):
        presentation(bank, report.model_copy(update={"rows": (edit, *rest)}), library, searches)


def test_recheck_distinguishes_generation_changes_from_ranking_noise() -> None:
    bank = registered()
    reference = read_search(bank)
    library = sources()
    first, *tail = reference.rows
    earlier, later = first.editions
    assert max(earlier.hybrid_scores.values()) > 0.05

    def scaled(factor: float) -> dict[str, list[str]]:
        scores = {k: v * factor for k, v in earlier.hybrid_scores.items()}
        scaled_edition = earlier.model_copy(update={"hybrid_scores": scores})
        other = first.model_copy(update={"editions": (scaled_edition, later)})
        fresh = reference.model_copy(update={"rows": (other, *tail)})
        return changes(bank, library, reference, fresh)

    assert scaled(0.99999) == {}
    assert scaled(0.01) == {
        "generation gate": [first.id],
        "generation input": [first.id],
    }


async def test_new_records_cannot_replace_the_default_reader_or_another_prompt() -> None:
    bank = registered()
    search = read_search(bank)
    records = Recordings.load(ANSWERS)
    assert not {r.key for r in records.entries}.intersection(
        r.key for r in Recordings.load().entries
    )
    counts = Counter(r.label for r in records.entries)
    assert set(counts) <= {c.id for c in bank}
    assert set(counts.values()) == {1}
    library = sources()
    case, first = bank[0], search.rows[0]
    a, b, *_ = records.entries
    assert first.id == case.id == a.label
    with pytest.raises(ValueError, match="generation missing"):
        await assess_case(case, first, library, Recordings.load())
    wrong = a.model_copy(update={"response": b.response})
    with pytest.raises(ValueError, match="model and prompt"):
        await assess_case(case, first, library, Recordings(entries=(wrong,)))
    with pytest.raises(ValueError, match="Duplicate recording"):
        Recordings(entries=(a, a))
