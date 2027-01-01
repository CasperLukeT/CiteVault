from collections import Counter
from pathlib import Path

import pytest

from citevault.domain.policy import Persona
from citevault.domain.search import Answer, Current, Evidence
from citevault.evaluation.answers import grade
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import Case, cases
from citevault.evaluation.summary import published_answers
from citevault.evaluation.transfer.protocol import (
    QUESTIONS,
    check_separation,
    labels,
    pairs,
    registered,
    score,
)
from citevault.rag.evidence import NO_EVIDENCE


@pytest.fixture(scope="module")
def bank() -> dict[str, Case]:
    return {row.id: row for row in registered()}


def test_follow_up_is_frozen_and_new_at_the_level_of_labeled_evidence(
    bank: dict[str, Case], tmp_path: Path
) -> None:
    assert Counter(row.expected for row in bank.values()) == {"answer": 32, "abstain": 12}
    assert len({k for row in bank.values() for k in labels(row)}) == 39
    assert len({c.request.question for c in bank.values()}) == 40
    assert len(pairs(list(bank.values()))) == 12
    raw = QUESTIONS.read_bytes().replace(b"\r\n", b"\n")
    alternate = tmp_path / "questions.json"
    alternate.write_bytes(raw.replace(b"\n", b"\r\n"))
    assert registered(alternate) == list(bank.values())
    alternate.write_bytes(raw.replace(b"USD 95", b"USD 96"))
    with pytest.raises(ValueError, match="registered"):
        registered(alternate)


def test_identical_text_in_a_different_edition_is_not_fresh_evidence(
    bank: dict[str, Case],
) -> None:
    example = bank["booking-credit"]
    old_need = example.requires[-1].model_copy(update={"any_of": ("business-travel/1/1.2/0",)})
    old = example.model_copy(
        update={
            "id": "used-credit",
            "group": "used-credit",
            "request": example.request.model_copy(update={"question": "Can I transfer credits?"}),
            "requires": (old_need,),
        }
    )
    assert labels(old).isdisjoint(labels(example))
    with pytest.raises(ValueError, match="previously labeled passage"):
        check_separation([example], [old], sources())


def test_each_refusal_has_one_matching_control(bank: dict[str, Case]) -> None:
    positive, negative = bank["review-signoff"], bank["review-signoff-restricted"]
    assert pairs([negative, positive])[0].reason == "access"
    with pytest.raises(ValueError, match="positive control"):
        pairs([negative])
    with pytest.raises(ValueError, match="only the role"):
        pairs([positive, negative.model_copy(update={"persona": positive.persona})])
    with pytest.raises(ValueError, match="only the role"):
        pairs([positive, negative.model_copy(update={"forbidden_families": ("case-handling",)})])
    mismatched = negative.model_copy(update={"request": bank["lost-evidence"].request})
    with pytest.raises(ValueError, match="only the role"):
        pairs([positive, mismatched])
    near, absent = bank["hire-car"], bank["hire-car-absent"]
    assert pairs([near, absent])[0].reason == "absent"
    for other in (
        absent.model_copy(update={"persona": Persona.MANAGER}),
        absent.model_copy(update={"request": near.request}),
        absent.model_copy(
            update={"request": absent.request.model_copy(update={"scope": Current()})}
        ),
    ):
        with pytest.raises(ValueError, match="only the question"):
            pairs([near, other])


def test_a_pair_needs_both_a_complete_answer_and_a_refusal() -> None:
    # Drive the new diagnostic with an already published pair.
    rows = [c for c in cases("golden_dataset") if c.group == "case-closure"]
    positive, restricted = rows
    records = published_answers()
    both = {c.id: records[c.id].answer for c in rows}
    assert score(rows, both).both_correct == 1
    refusal = Answer(status="abstained", answer=NO_EVIDENCE, evidence=())
    declined = {**both, positive.id: grade(positive, refusal)}
    assert score(rows, declined).both_correct == 0
    unrelated = sources()["device-security/1/1.0/0"]
    bad_answer = Answer(
        status="linked",
        answer=f"{unrelated.content} [1]",
        evidence=(Evidence(index=1, source=unrelated),),
    )
    incorrect = {**both, restricted.id: grade(restricted, bad_answer)}
    assert score(rows, incorrect).both_correct == 0
    assert score(rows, incorrect).totals.overreach == 1
    missing = {positive.id: grade(positive, bad_answer), restricted.id: both[restricted.id]}
    assert score(rows, missing).other_citations == {positive.id: ("device-security/1/1.0/0",)}
    with pytest.raises(ValueError, match="one score"):
        score(rows, {positive.id: both[positive.id]})
    with pytest.raises(ValueError, match="disagrees"):
        score(rows, {**both, positive.id: both[restricted.id]})
