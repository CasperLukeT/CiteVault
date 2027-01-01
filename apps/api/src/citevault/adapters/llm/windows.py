"""Score overflow in overlapping parts. Retrieval and citation still use whole passages."""

from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from itertools import batched
from uuid import UUID

from flashrank import RerankRequest
from tokenizers import Tokenizer

from citevault.adapters.llm.flashrank import LocalReranker
from citevault.domain.reranking import QuestionTooLong, RankWindow, WindowScores
from citevault.domain.search import PassageMatch

PAIR_LIMIT = 256
MIN_BODY = 64
WINDOW = 120
OVERLAP = 40
BATCH = 20


@dataclass(frozen=True, slots=True)
class Part:
    passage: UUID
    text: str
    window: RankWindow | None = None


def label(hit: PassageMatch) -> str:
    return f"{hit.document.code} / {hit.document.title} / {hit.heading}\n"


class WindowReranker:
    def __init__(self, base: LocalReranker) -> None:
        self.base = base
        # The production tokenizer truncates by default. Count first on an isolated copy.
        tokenizer = base.ranker.tokenizer
        if tokenizer.truncation["max_length"] != PAIR_LIMIT:
            raise ValueError("Unexpected reranker input length")
        self.counter = Tokenizer.from_str(tokenizer.to_str())
        self.counter.no_truncation()
        self.counter.no_padding()

    def remaining(self, question: str, prefix: str = "") -> int:
        return PAIR_LIMIT - len(self.counter.encode(question, prefix).ids)

    def supports(self, question: str) -> bool:
        return self.remaining(question) >= MIN_BODY

    def _spans(
        self, question: str, prefix: str, body: str, width: int
    ) -> Iterator[tuple[int, int]]:
        offsets = self.counter.encode(body, add_special_tokens=False).offsets
        if not offsets:
            yield 0, len(body)
            return
        first = 0
        while first < len(offsets):
            start = offsets[first][0] if first else 0
            stop = min(first + width, len(offsets))
            while stop > first:
                end = offsets[stop - 1][1] if stop < len(offsets) else len(body)
                # A word cut at the boundary can tokenize differently on its own.
                room = self.remaining(question, prefix + body[start:end])
                if room >= 0:
                    break
                stop = max(first + 1, stop + room) if stop > first + 1 else first
            if stop == first:
                raise ValueError("A token cannot fit in a passage window")
            yield start, end
            if stop == len(offsets):
                break
            first = stop - min(OVERLAP, (stop - first) // 3)

    def parts(self, question: str, hit: PassageMatch) -> list[Part]:
        prefix = label(hit)
        body = hit.content
        if self.remaining(question, prefix + body) >= 0:
            return [Part(hit.passage_id, prefix + body)]
        if self.remaining(question, prefix) < MIN_BODY:
            prefix = ""
        width = min(WINDOW, self.remaining(question, prefix))
        if width < MIN_BODY:
            raise QuestionTooLong()
        spans = list(self._spans(question, prefix, body, width))
        return [
            Part(
                hit.passage_id,
                prefix + body[start:end],
                RankWindow(
                    index=i, count=len(spans), start=start, end=end, label_included=bool(prefix)
                ),
            )
            for i, (start, end) in enumerate(spans, 1)
        ]

    def _batch(self, question: str, parts: tuple[Part, ...]) -> list[float]:
        inputs = [{"id": i, "text": part.text} for i, part in enumerate(parts)]
        request = RerankRequest(query=question, passages=inputs)
        with self.base.lock:
            rows = self.base.ranker.rerank(request)
        scores = {row["id"]: float(row["score"]) for row in rows}
        if (
            len(rows) != len(parts)
            or set(scores) != set(range(len(parts)))
            or not all(0 <= score <= 1 for score in scores.values())
        ):
            raise ValueError("Incomplete or invalid passage window scores")
        return [scores[i] for i in range(len(parts))]

    def score(self, question: str, hits: Sequence[PassageMatch]) -> dict[UUID, float]:
        if not self.supports(question):
            raise QuestionTooLong()
        parts = [part for hit in hits for part in self.parts(question, hit)]
        if all(part.window is None for part in parts):
            return self.base.score(question, hits)
        result = WindowScores()
        for batch in batched(parts, BATCH):
            for part, score in zip(batch, self._batch(question, batch), strict=True):
                if score > result.get(part.passage, -1):
                    result[part.passage] = score
                    if part.window is not None:
                        result.windows[part.passage] = part.window
        return result
