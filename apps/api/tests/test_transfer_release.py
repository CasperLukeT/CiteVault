import json
from collections import Counter

import pytest

from citevault.adapters.llm.recordings import Recordings
from citevault.evaluation.corpus import sources
from citevault.evaluation.transfer.archive import ANSWERS, read_search
from citevault.evaluation.transfer.evaluate import Results, assess_case
from citevault.evaluation.transfer.protocol import DIRECTORY, Outcomes, registered
from citevault.evaluation.transfer.reader import READER, presentation
from citevault.evaluation.transfer.recheck import changes
from citevault.evaluation.transfer.scorecard import decisions, scorecard


async def test_transfer_readers_see_the_same_results_and_passages() -> None:
    report = Results.model_validate_json((DIRECTORY / "results.json").read_bytes())
    guide = (DIRECTORY / "README.md").read_text(encoding="utf-8")
    assert scorecard(report) in guide
    bank = registered()
    library = sources()
    searches = read_search(bank)
    public = json.loads(READER.read_bytes())
    assert public == await presentation(bank, report, library, searches)
    current = Outcomes.model_validate(public["offline_check"])
    wording = Outcomes.model_validate(public["wording_check"])
    assert decisions("First offline reader", report.offline) in guide
    assert decisions("Wording check", wording) in guide
    assert decisions("Updated offline reader", current) in guide
    assert (wording.totals.complete, current.totals.complete) == (9, 11)
    assert wording.totals.refused == current.totals.refused == 12
    assert public["update_id"] != report.run_id == public["run_id"]
    changes = Counter(
        (row["offline"]["outcome"], row["updated"]["outcome"])
        for row in public["rows"]
        if row["extract_gap"]
    )
    assert changes == {("overreach", "refused"): 3, ("complete", "declined"): 5}
    tables = {r["id"]: r for r in public["rows"] if "table" in r}
    assert set(tables) == {"small-order", "long-service"}
    for key, units, count in (("small-order", 100_000, 4), ("long-service", 6, 3)):
        sample = tables[key]
        assert sample["table"]["point"]["units"] == units
        assert len(sample["table"]["rows"]) == count
        assert sample["offline"]["outcome"] == "declined"
        assert sample["updated"]["outcome"] == "complete"
        first_cited, instruction, scope = sample["updated"]["cited"]
        assert first_cited in sample["table"]["rows"]
        assert library[first_cited].section_id == library[instruction].section_id
        assert library[scope].section_path == "1.0"
    assert [
        row["id"]
        for row in public["rows"]
        if row["extract_gap"] and row["extract_gap"].get("split_across_sentences")
    ] == ["loan-files"]
    with pytest.raises(ValueError, match="registered order"):
        await presentation(bank[::-1], report, library, searches)
    first, *rest = report.rows
    wrong = first.assisted.model_copy(update={"cited": ("unknown/1/1.0/0",)})
    edit = first.model_copy(update={"assisted": wrong})
    with pytest.raises(ValueError, match="unselected source"):
        await presentation(
            bank, report.model_copy(update={"rows": (edit, *rest)}), library, searches
        )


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
        "generation source set": [first.id],
    }


def test_recheck_separates_a_new_leading_row_from_a_changed_prompt() -> None:
    bank = registered()
    reference = read_search(bank)
    library = sources()
    sample = next(row for row in reference.rows if row.id == "laptop-lock")
    (edition,) = sample.editions

    def promote(key: str) -> dict[str, list[str]]:
        scores = dict(edition.hybrid_scores)
        assert key in scores
        scores[key] = 1.0
        edited = edition.model_copy(update={"hybrid_scores": scores})
        replacement = sample.model_copy(update={"editions": (edited,)})
        fresh = reference.model_copy(
            update={"rows": tuple(replacement if r.id == sample.id else r for r in reference.rows)}
        )
        return changes(bank, library, reference, fresh)

    assert promote("device-security/1/1.1/1") == {"hybrid passage order only": [sample.id]}
    assert promote("release-safety/1/1.2/1") == {
        "hybrid passages": [sample.id],
        "generation input": [sample.id],
        "generation source set": [sample.id],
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
