"""Publish and read a new edition per trial inside one disposable PostgreSQL schema."""

from collections.abc import AsyncGenerator
from contextlib import aclosing
from dataclasses import dataclass
from datetime import date, timedelta
from hashlib import sha256
from time import perf_counter
from uuid import uuid4

from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.disposable import disposable_schema
from citevault.adapters.db.intake import submit
from citevault.adapters.llm.flashrank import LocalReranker
from citevault.adapters.llm.windows import PAIR_LIMIT, WindowReranker, label
from citevault.application.assistance import assistance
from citevault.application.query import local_models
from citevault.application.retrieval import Branch, retrieve
from citevault.core.config import AppSettings, IntakeSettings, WorkerSettings
from citevault.domain.events import EditionSearch, SearchTrace, VerificationEvent
from citevault.domain.ingestion import NewEdition, NewPolicy, Submission
from citevault.domain.policy import Department, Persona, SourceType
from citevault.domain.search import Answer, Current, PassageMatch, Question
from citevault.evaluation.passages.inputs import Trial, trials
from citevault.rag.evidence import answer_from
from citevault.rag.extract_scope import uncovered
from citevault.rag.fusion import CANDIDATES
from citevault.rag.inspection import rank_editions
from citevault.rag.ranking import SECTION_BUDGET, CrossEncoder
from citevault.worker.runner import Worker

MANUAL = NewPolicy(
    mode="new",
    family="fieldwork-manual",
    title="Fieldwork manual",
    code="OP-833",
    min_role=Persona.EMPLOYEE,
    department=Department.ENGINEERING,
)
METHODS = ("fts", "limit_256", "limit_512", "windows")


@dataclass(frozen=True)
class Snapshot:
    trial: Trial
    request: Question
    branch: Branch

    def index(self, passage: PassageMatch) -> int:
        return self.trial.texts().index(passage.content)


async def published(
    index: int, trial: Trial, intake: AsyncEngine, worker: Worker, reader: AsyncEngine
) -> Snapshot:
    request = Submission(
        request_id=uuid4(),
        target=MANUAL if index == 1 else NewEdition(mode="edition", family=MANUAL.family),
        effective_from=date(2025, 1, 1) + timedelta(days=index - 1),
        source_type=SourceType.MARKDOWN,
    )
    job = await submit(intake, Persona.HR_SECURITY, request, 1, trial.markdown())
    if not await worker.once():
        raise ValueError(f"{trial.name} was not processed")
    question = Question(question=trial.rule.question, scope=Current(family=MANUAL.family))
    [branch] = await retrieve(reader, Persona.EMPLOYEE, question, None)
    rows = branch.hits.fts
    if (
        not rows
        or any(p.document.id != job.document_id or p.document.version != index for p in rows)
        or sorted(p.content for p in rows) != sorted(trial.texts())
        or any(
            branch.parents[p.section_id] != [p.model_copy(update={"fts_score": None})] for p in rows
        )
    ):
        raise ValueError(f"Unexpected edition, split or section in {trial.name}")
    return Snapshot(trial, question, branch)


async def snapshots() -> AsyncGenerator[Snapshot]:
    async with disposable_schema() as schema:
        intake, reader = schema.engine(IntakeSettings()), schema.engine(AppSettings())
        config = WorkerSettings(worker_parser="text", worker_embeddings=False)
        worker = Worker(schema.engine(config), config)
        for index, trial in enumerate(trials(), 1):
            yield await published(index, trial, intake, worker, reader)


async def decision(
    question: Question, edition: EditionSearch, extraction: Answer
) -> VerificationEvent:
    trace = SearchTrace(
        persona=Persona.EMPLOYEE,
        embedding="unavailable",
        limit=CANDIDATES,
        sections_per_search=SECTION_BUDGET,
        ranking=(edition,),
    )
    async with aclosing(assistance(question, trace, extraction, None, None)) as stream:
        async for event in stream:
            if isinstance(event, VerificationEvent):
                return event
    raise ValueError("Missing answer review")


@dataclass(frozen=True)
class Observation:
    order: list[int]
    cited: int | None
    paragraph_check: int | None
    pairs: int
    rank_ms: float
    scores: list[float]
    winner: tuple[int, int] | None = None


async def observe(sample: Snapshot, model: CrossEncoder | None) -> Observation:
    question = sample.request
    if model is None:
        # Keep PostgreSQL order and apply the same literal extraction and wording check.
        # There is no cross-encoder score to threshold in this arm.
        rows = sample.branch.hits.fts
        result = answer_from(question, [rows])

        def accepted(single: bool) -> int | None:
            if result.evidence:
                row = result.evidence[0].source
                if not uncovered(question.question, row, single_sentence=single):
                    return sample.index(row)
            return None

        return Observation(
            [sample.index(p) for p in rows], accepted(True), accepted(False), 0, 0, []
        )
    start = perf_counter()
    [ranked] = rank_editions(question, [sample.branch], model)
    elapsed = round(1000 * (perf_counter() - start), 2)
    event = await decision(question, ranked.trace, answer_from(question, [ranked.context]))
    cited = sample.index(event.result.evidence[0].source) if event.result.evidence else None
    gap = event.review.extract_gap if event.review else None
    prior = cited
    if gap and gap.split_across_sentences:
        prior = sample.index(next(p for p in ranked.context if p.passage_id == gap.passage_id))
    hits = sorted(ranked.trace.passages, key=lambda h: h.rerank_rank or CANDIDATES + 1)
    if any(h.rerank_rank is None or h.selected != "direct" for h in hits):
        raise ValueError("Expected one ranked row per section")
    part = hits[0].window
    return Observation(
        [sample.index(h.source) for h in hits],
        cited,
        prior,
        sum(h.window.count if h.window else 1 for h in hits),
        elapsed,
        [h.rerank_score or 0 for h in hits],
        (part.start, part.end) if part else None,
    )


@dataclass(frozen=True)
class Reading:
    name: str
    file_sha256: str
    sizes: list[int]
    same_inputs: list[int]
    results: dict[str, Observation]


def lengths(
    trial: Trial, model: WindowReranker, wide: LocalReranker, example: PassageMatch
) -> tuple[list[int], list[int]]:
    q = trial.rule.question
    texts = [label(example) + t for t in trial.texts()]
    sizes = [PAIR_LIMIT - model.remaining(q, t) for t in texts]
    same = []
    if trial.present and trial.position != "mixed":
        for limit, encoder in [(PAIR_LIMIT, model.base), (512, wide)]:
            tok = encoder.ranker.tokenizer
            if tok.encode(q, texts[0]).ids == tok.encode(q, texts[2]).ids:
                same.append(limit)
    return sizes, same


async def measure() -> list[Reading]:
    window = local_models().reranker
    wide = LocalReranker()
    wide.ranker.tokenizer.enable_truncation(max_length=512)
    models: dict[str, CrossEncoder | None] = {
        "fts": None,
        "limit_256": window.base,
        "limit_512": wide,
        "windows": window,
    }
    readings: list[Reading] = []
    async with aclosing(snapshots()) as stream:
        async for sample in stream:
            if not readings:
                for model in models.values():
                    await observe(sample, model)
            sizes, same = lengths(sample.trial, window, wide, sample.branch.hits.fts[0])
            offset = len(readings) % 3
            order = ("fts", *METHODS[1 + offset :], *METHODS[1 : 1 + offset])
            results = {key: await observe(sample, models[key]) for key in order}
            file_sha256 = sha256(sample.trial.markdown()).hexdigest()
            readings.append(Reading(sample.trial.name, file_sha256, sizes, same, results))
    return readings
