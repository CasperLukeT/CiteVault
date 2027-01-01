"""Exercise the pinned tokenizer, ranking output and original citation boundary."""

from concurrent.futures import ThreadPoolExecutor
from itertools import pairwise
from uuid import UUID

import pytest
from flashrank import RerankRequest

from citevault.adapters.llm.windows import BATCH, WindowReranker, label
from citevault.application.query import local_models
from citevault.domain.policy import DocumentStatus
from citevault.domain.reranking import QuestionTooLong, WindowScores
from citevault.domain.search import Evidence, PassageMatch
from citevault.evaluation.corpus import sources
from citevault.evaluation.passages.inputs import INVENTORY, PILOT, Trial
from citevault.rag.extract_scope import matching_sentence


@pytest.fixture(scope="module")
def model() -> WindowReranker:
    return local_models().reranker


@pytest.fixture(scope="module")
def row() -> PassageMatch:
    example = next(iter(sources().values()))
    manual = example.document.model_copy(
        update={"code": "OP-833", "title": "Fieldwork manual", "status": DocumentStatus.ACTIVE}
    )
    return example.model_copy(update={"heading": "Instructions", "document": manual})


def test_limit_includes_both_separators_and_keeps_short_scores(
    model: WindowReranker, row: PassageMatch
) -> None:
    q = "When must I return the keys?"
    room = model.remaining(q, label(row))
    fit = row.model_copy(update={"content": ("key " * room).strip()})
    assert model.remaining(q, label(row) + fit.content) == 0
    [whole] = model.parts(q, fit)
    assert whole.window is None and whole.text == label(fit) + fit.content
    assert model.score(q, [fit]) == model.base.score(q, [fit])
    more = fit.model_copy(update={"content": fit.content + " Monday"})
    assert len(model.parts(q, more)) > 1
    assert model.supports("a " * 189)
    assert not model.supports("a " * 190)
    with pytest.raises(QuestionTooLong):
        model.score("a " * 190, [fit])


def test_only_a_unique_sentence_can_be_shown_alongside_the_full_quote(row: PassageMatch) -> None:
    rule = PILOT[0]
    paragraph = Trial(rule, "last", True, False).texts()[2]
    source = row.model_copy(update={"content": paragraph, "kind": "paragraph"})
    assert matching_sentence(rule.question, source) == rule.fact
    with pytest.raises(ValueError, match="one exact location"):
        Evidence(index=1, source=source, excerpt=rule.contrast)
    for constraint in (
        " This applies only if the booking was made in advance.",
        " " + rule.fact,
        " " + rule.fact.replace("240", "250"),
    ):
        changed = source.model_copy(update={"content": paragraph + constraint})
        assert not matching_sentence(rule.question, changed)
    assert not matching_sentence(rule.question, source.model_copy(update={"kind": "table_row"}))


@pytest.mark.parametrize(
    "repeat",
    [
        "e\u0301🦊 / ąÅ Ź漢字 __ ASD07-v5.0 ",
        "Bin xA-998/52. R-02/2 | ",
        "reimbursementInternationalization42Éducation ",
        "📋 [SEP] R07/5 \u00d7 £50\n",
        "EF" * 33 + " ",
        "東/1 A/2 C/3 D/4 " + "x" * 140 + " ",
    ],
)
def test_cover_every_body_token_even_with_unicode_and_long_labels(
    repeat: str, model: WindowReranker, row: PassageMatch
) -> None:
    q = "a " * 189
    body = (repeat * 200)[:1200]
    source = row.model_copy(update={"content": body, "kind": "table_row", "heading": "B/7|" * 60})
    parts = model.parts(q, source)
    spans = [part.window for part in parts if part.window]
    assert len(spans) == len(parts) > 1
    assert spans[0].start == 0 and spans[-1].end == len(body)
    assert all(a.start <= b.start < a.end and a.end <= b.end for a, b in pairwise(spans))
    for index, (part, span) in enumerate(zip(parts, spans, strict=True), 1):
        assert not span.label_included
        assert span.index == index and span.count == len(parts)
        assert part.text == body[span.start : span.end]
        assert model.remaining(q, part.text) >= 0
        assert (
            model.counter.encode(q, part.text).ids
            == model.base.ranker.tokenizer.encode(q, part.text).ids
        )


def test_window_counts_and_offsets_belong_to_one_request(
    model: WindowReranker, row: PassageMatch
) -> None:
    def scores(position: str) -> WindowScores:
        trial = Trial(PILOT[0], position, True, False)
        rows = [
            row.model_copy(update={"passage_id": UUID(int=i + 1), "content": t})
            for i, t in enumerate(trial.texts())
        ]
        result = model.score(trial.rule.question, rows)
        assert isinstance(result, WindowScores)
        assert len(result) == 3 and set(result.windows) == {rows[0].passage_id, rows[2].passage_id}
        return result

    with ThreadPoolExecutor(max_workers=2) as pool:
        first, last = pool.map(scores, ["first", "last"])
    for position, result in zip(("first", "last"), (first, last), strict=True):
        trial = Trial(PILOT[0], position, True, False)
        assert max(result, key=lambda p: result[p]) == UUID(int=3)
        best = result.windows[UUID(int=3)]
        assert best.index == (1 if position == "first" else best.count)
        assert trial.rule.fact in trial.texts()[2][best.start : best.end]


def test_best_score_can_come_from_a_later_batch(
    model: WindowReranker, row: PassageMatch, monkeypatch: pytest.MonkeyPatch
) -> None:
    batches: list[int] = []

    def controlled(request: RerankRequest) -> list[dict[str, object]]:
        inputs = request.passages
        batches.append(len(inputs))
        return [
            {"id": item["id"], "score": 0.9 if "overnight Ember" in item["text"] else 0.1}
            for item in reversed(inputs)
        ]

    monkeypatch.setattr(model.base.ranker, "rerank", controlled)
    trial = Trial(INVENTORY[0], "last", True, True)
    texts = trial.texts()
    rows = [
        row.model_copy(update={"passage_id": UUID(int=i + 1), "content": text})
        for i, text in enumerate([texts[0], texts[0], texts[0], texts[2]])
    ]
    result = model.score(trial.rule.question, rows)
    assert isinstance(result, WindowScores)
    assert len(batches) > 1 and max(batches) <= BATCH and len(result) == 4
    assert result[UUID(int=4)] == 0.9
    assert all(result[UUID(int=i)] == 0.1 for i in [1, 2, 3])
    span = result.windows[UUID(int=4)]
    assert span.index == span.count
    assert trial.rule.fact in texts[-1][span.start : span.end]


@pytest.mark.parametrize("failure", ["invalid", "missing", "duplicated"])
def test_a_malformed_batch_never_returns_partial_scores(
    model: WindowReranker, row: PassageMatch, monkeypatch: pytest.MonkeyPatch, failure: str
) -> None:
    def broken(request: RerankRequest) -> list[dict[str, object]]:
        bad = [{"id": item["id"], "score": 0.2} for item in request.passages]
        if failure == "invalid":
            bad[-1]["score"] = float("nan")
        elif failure == "missing":
            bad.pop()
        else:
            bad.append(bad[0])
        return bad

    monkeypatch.setattr(model.base.ranker, "rerank", broken)
    with pytest.raises(ValueError, match="invalid passage"):
        model.score("What was the price?", [row.model_copy(update={"content": "R-2. " * 200})])
