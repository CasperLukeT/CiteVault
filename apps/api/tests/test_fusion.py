from uuid import UUID, uuid5

import pytest

from citevault.rag.fusion import Cut, fuse, shortlist


def pid(label: str) -> UUID:
    return uuid5(UUID(int=20), label)


@pytest.mark.parametrize("overlap", [18, 20, 24])
def test_shared_results_can_displace_a_top_keyword_hit(overlap: int) -> None:
    shared = [pid(f"shared-{i}") for i in range(overlap)]
    fts = [pid("policy-code"), *(pid(f"term-{i}") for i in range(24 - overlap)), *shared]
    dense = [*(pid(f"semantic-{i}") for i in range(25 - overlap)), *shared]
    assert len(fts) == len(dense) == 25

    rows = fuse(fts, dense)
    assert rows[overlap - 1].score == pytest.approx(2 / 85)
    assert rows[overlap].score == pytest.approx(1 / 61)
    assert len(shortlist(rows, Cut.UNION)) == 50 - overlap
    standard = shortlist(rows, Cut.STANDARD)
    reserved = shortlist(rows, Cut.RESERVE)
    assert len(reserved) == len(standard) == 20
    assert (pid("policy-code") in [r.passage_id for r in standard]) == (overlap == 18)
    assert {*fts[:2], *dense[:2]} <= {r.passage_id for r in reserved}
    assert [r.score for r in reserved] == sorted([r.score for r in reserved], reverse=True)


def test_ties_use_stable_passage_ids_and_one_missing_list_is_valid() -> None:
    left, right = pid("a"), pid("b")
    assert [r.passage_id for r in fuse([left], [right])] == sorted([left, right])
    assert [r.passage_id for r in fuse([left, right], [])] == [left, right]
    assert fuse([], []) == []
    with pytest.raises(ValueError, match="unique"):
        fuse([left, left], [])
