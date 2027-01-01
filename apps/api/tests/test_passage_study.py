"""Cross-check raw diagnostics, passage boundaries and the answers quoted in the guide."""

import io
from dataclasses import replace
from datetime import date
from decimal import Decimal
from uuid import uuid4

import pytest
from isolated import ImportDatabase
from reportlab.pdfgen.canvas import Canvas

from citevault.adapters.db.intake import submit
from citevault.adapters.llm.flashrank import LocalReranker
from citevault.adapters.llm.windows import PAIR_LIMIT, label
from citevault.application.query import inspect_query, local_models
from citevault.core.config import WorkerSettings
from citevault.domain.ingestion import NewPolicy, Submission
from citevault.domain.policy import Department, Persona, SourceType
from citevault.domain.search import Current, Question
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import checked_cases
from citevault.evaluation.passages.inputs import trials
from citevault.evaluation.passages.report import DIRECTORY, load, restore, scorecard, verify
from citevault.evaluation.passages.run import lengths
from citevault.evaluation.transfer.protocol import registered
from citevault.export import scenarios
from citevault.worker.runner import Worker


async def test_scorecard_replays_every_rank_and_citation_without_loading_a_model() -> None:
    readings = load()
    run_id = await verify(readings)
    assert scorecard(readings, run_id) in (DIRECTORY / "README.md").read_text(encoding="utf-8")
    assert len(readings) == len({r.name for r in readings}) == 96
    row = readings[0]
    bad = replace(row, results={**row.results, "windows": replace(row.results["windows"], cited=0)})
    with pytest.raises(ValueError, match="citation"):
        await verify([bad, *readings[1:]])
    with pytest.raises(ValueError, match="file"):
        await verify([replace(row, file_sha256="b" * 64), *readings[1:]])
    windows = row.results["windows"]
    assert windows.winner is not None
    for invalid in (
        replace(windows, scores=[1.1, 0.5, 0.1]),
        replace(windows, scores=windows.scores[:-1]),
        replace(windows, winner=None),
        replace(windows, winner=(-1, 5)),
        replace(windows, order=[2, 0, 0]),
    ):
        bad = replace(row, results={**row.results, "windows": invalid})
        with pytest.raises(ValueError, match="ranking"):
            await verify([bad, *readings[1:]])


def test_token_lengths_and_selected_windows_can_be_rebuilt() -> None:
    window = local_models().reranker
    wide = LocalReranker()
    wide.ranker.tokenizer.enable_truncation(max_length=512)
    readings = load()
    for i, (trial, row) in enumerate(zip(trials(), readings, strict=True), 1):
        if trial.name in {"receipt-last-with", "deposit-mixed-without"}:
            assert (DIRECTORY / f"{trial.name}.md").read_bytes() == trial.markdown()
        sample = restore(i, trial, row)
        hits = sample.branch.hits.fts
        assert lengths(trial, window, wide, hits[0]) == (row.sizes, row.same_inputs)
        result = row.results["windows"]
        parts = {sample.index(p): window.parts(trial.rule.question, p) for p in hits}
        assert sum(len(group) for group in parts.values()) == result.pairs
        assert result.winner in [
            (part.window.start, part.window.end) if part.window else None
            for part in parts[result.order[0]]
        ]
    assert [sum(n in r.same_inputs for r in readings) for n in (256, 512)] == [16, 4]


def test_no_shipped_query_or_table_pair_needs_a_window() -> None:
    rows = sources()
    questions = {case.request.question for case in [*checked_cases(), *registered()]}
    questions.update(s.request.question for s in scenarios())
    model = local_models().reranker
    lengths = [
        (PAIR_LIMIT - model.remaining(q, label(row) + row.content), row.kind)
        for q in questions
        for row in rows.values()
    ]
    assert (len(questions), len(rows), len(lengths)) == (88, 134, 11792)
    assert max(n for n, _ in lengths) == 91
    assert max(n for n, kind in lengths if kind == "table_row") == 72


def equipment_limits() -> bytes:
    stream = io.BytesIO()
    canvas = Canvas(stream, pagesize=(600, 800), invariant=True)
    records = [
        ("Expense category", "Maximum", "Period"),
        *((f"Camera kit {i}", f"USD {250 + i}", "Per year") for i in range(1, 29)),
        ("Inspection lamp", "USD 639.50", "Per month"),
    ]
    edges = [40, 260, 400, 560]
    for x in edges:
        canvas.line(x, 100, x, 700)
    for i, row in enumerate(records):
        top = 700 - i * 20
        canvas.line(edges[0], top, edges[-1], top)
        for x, value in zip(edges[:-1], row, strict=True):
            canvas.drawString(x + 6, top - 14, value)
    canvas.line(edges[0], 100, edges[-1], 100)
    canvas.save()
    return stream.getvalue()


@pytest.mark.integration
async def test_the_final_pdf_row_keeps_its_label_period_and_exact_box(
    imports: ImportDatabase,
) -> None:
    submission = Submission(
        request_id=uuid4(),
        target=NewPolicy(
            mode="new",
            family="equipment-limits",
            title="Equipment limits",
            code="FI-923",
            department=Department.FINANCE,
            min_role=Persona.MANAGER,
        ),
        source_type=SourceType.PDF,
        effective_from=date(2025, 2, 1),
    )
    job = await submit(imports.intake, Persona.HR_SECURITY, submission, 1, equipment_limits())
    worker = Worker(imports.worker, WorkerSettings(worker_parser="text", worker_embeddings=False))
    assert await worker.once()
    question = Question(
        question="What is the maximum for an inspection lamp per month?",
        scope=Current(family="equipment-limits"),
    )
    result = await inspect_query(imports.reader, Persona.MANAGER, question)
    assert result.result.status == "verified"
    [evidence] = result.result.evidence
    assert (
        evidence.source.content
        == "Expense category: Inspection lamp | Maximum: USD 639.50 | Period: Per month"
    )
    assert evidence.amount and evidence.amount.value == Decimal("639.50")
    assert evidence.source.document.id == job.document_id
    assert evidence.source.page == 1 and evidence.source.bounds == (40, 100, 560, 120)
    assert evidence.source.section_path == "1.0~24" and evidence.source.ordinal == 4
    [search] = result.trace.ranking
    assert sum(h.fts_rank is not None for h in search.passages) == 25
    assert sum(h.rerank_rank is not None for h in search.passages) == 20
    blocked = await inspect_query(imports.reader, Persona.EMPLOYEE, question)
    assert not blocked.result.evidence and not blocked.trace.ranking[0].passages
