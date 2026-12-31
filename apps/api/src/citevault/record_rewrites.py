"""Record a separate one-rewrite experiment for weak, nonempty public search results."""

import argparse
import asyncio
from collections.abc import Iterator
from pathlib import Path

import structlog

from citevault.adapters.db.session import engine_for
from citevault.adapters.llm.fixtures import FixtureProvider
from citevault.adapters.llm.gemini import ProviderUnavailable, open_gemini
from citevault.adapters.llm.recordings import Recordings
from citevault.application.generation import IncompleteGeneration
from citevault.application.query import LiveProvider, RewriteFixtures, inspect_query
from citevault.core.config import ROOT, AppSettings, GeminiSettings
from citevault.domain.embedding import EmbeddingInput
from citevault.domain.events import SearchTrace
from citevault.domain.generation import Draft
from citevault.evaluation.answers import grade
from citevault.evaluation.contexts import PATH, Scores, rebuild
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import EVAL, Case, cases, checked_cases, key_for
from citevault.evaluation.runner import Report, fingerprint
from citevault.export import write_json
from citevault.rag.evidence import answer_from
from citevault.rag.guardrails import best
from citevault.rag.prompts import prepare, replay_key, rewrite_prompt
from citevault.rag.rewrite import eligible, revised
from citevault.record_answers import capture, generation_fingerprint, require_public, save
from citevault.record_embeddings import populate

DIRECTORY = ROOT / "data/fixtures/rewrite"
FILE = DIRECTORY / "rewrites.json"
ANSWERS = DIRECTORY / "answers.json"
log = structlog.get_logger(__name__)


def inputs() -> Iterator[tuple[Case, SearchTrace]]:
    checked_cases()
    library = sources()
    report = Report.model_validate_json((EVAL / "retrieval_report.json").read_bytes())
    selection = Scores.model_validate_json(PATH.read_bytes())
    if report.input_sha256 != selection.retrieval_sha256 or report.input_sha256 != fingerprint(
        "golden_dataset"
    ):
        raise ValueError("Check the original retrieval inputs")
    for case, result in zip(cases("golden_dataset"), report.cases, strict=True):
        trace, context = rebuild(case, result, selection.selected[case.id], library)
        if eligible(case.request, trace, answer_from(case.request, context)):
            yield case, trace


def existing(path: Path) -> Recordings:
    return Recordings.load(path) if path.is_file() else Recordings(entries=())


async def record(model: LiveProvider | None, write: bool) -> None:
    samples = await asyncio.to_thread(lambda: list(inputs()))
    records = await asyncio.to_thread(existing, FILE)
    version = await asyncio.to_thread(generation_fingerprint)
    vectors = []
    for case, trace in samples:
        prompt = rewrite_prompt(case.request)
        key = replay_key(case.request, trace, (), prompt)
        entry = records.find(key, prompt)
        if entry is None:
            if model is None:
                raise ValueError(f"{case.id}: no recorded rewrite")
            entry = await capture(model, prompt, key, case.id, version)
            records = Recordings(entries=(*records.entries, entry))
            await asyncio.to_thread(save, records, FILE)
        search = revised(case.request, entry.response.text)
        if search:
            vectors.append(EmbeddingInput.question(search.question))
        log.info("rewrite", sample=case.id, used=search is not None)
    vectors = list(dict.fromkeys(vectors))
    if model is not None and vectors:
        await populate(model, vectors, DIRECTORY)
    if vectors:
        fixtures = await asyncio.to_thread(FixtureProvider.load, DIRECTORY)
        if {v.key for v in vectors} != fixtures.vectors.keys():
            raise ValueError("The recorded rewrite vectors differ")
    else:
        fixtures = FixtureProvider({})
    await replay(
        samples, RewriteFixtures(records, fixtures, historical_baseline=True), model, write
    )


async def replay(
    samples: list[tuple[Case, SearchTrace]],
    retry: RewriteFixtures,
    model: LiveProvider | None,
    write: bool,
) -> None:
    records = await asyncio.to_thread(existing, ANSWERS)
    corpus = await asyncio.to_thread(sources)
    version = await asyncio.to_thread(generation_fingerprint)
    engine = engine_for(AppSettings())
    report = []
    try:
        for case, trace in samples:
            answer = await inspect_query(
                engine, case.persona, case.request, records=records, rewrites=retry
            )
            job = prepare(case.request, answer.trace)
            rewrite = answer.trace.rewrite
            if rewrite is None or answer.review is None:
                raise ValueError(f"{case.id}: no rewrite for a previously weak search")
            key = None
            if job.prompt:
                require_public(job.sources, corpus)
                key = replay_key(case.request, answer.trace, job.sources, job.prompt)
                if records.find(key, job.prompt) is None:
                    if model is None:
                        raise ValueError(f"{case.id}: answer recording missing")
                    entry = await capture(model, job.prompt, key, case.id, version)
                    Draft.model_validate_json(entry.response.text)
                    records = Recordings(entries=(*records.entries, entry))
                    await asyncio.to_thread(save, records, ANSWERS)
                    answer = await inspect_query(
                        engine, case.persona, case.request, records=records, rewrites=retry
                    )
                if not answer.review or not answer.review.response:
                    raise IncompleteGeneration()
            score = grade(case, answer.result)
            report.append(
                {
                    "id": case.id,
                    "initial_key": replay_key(
                        case.request, trace, (), rewrite_prompt(case.request)
                    ),
                    "answer_key": key,
                    "rewrite": rewrite.model_dump(mode="json"),
                    "best_scores": [best(branch) for branch in answer.trace.ranking],
                    "gate": job.gate,
                    "context": [key_for(s) for s in job.sources],
                    "result": score.model_dump(mode="json"),
                }
            )
            log.info("retry_result", sample=case.id, gate=job.gate.value, outcome=score.outcome)
    finally:
        await engine.dispose()
    if write:
        await asyncio.to_thread(write_json, EVAL / "rewrite_report.json", report)


async def run(live: bool, write: bool) -> None:
    if live:
        async with open_gemini(GeminiSettings()) as provider:
            await record(provider, write)
    else:
        await record(None, write)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--live", action="store_true", help="Send missing public questions to Google"
    )
    parser.add_argument("--write", action="store_true", help="Replace the isolated retry report")
    args = parser.parse_args()
    try:
        asyncio.run(run(args.live, args.write))
    except ProviderUnavailable as error:
        raise SystemExit(f"Provider unavailable (HTTP {error.status}).") from None
    except IncompleteGeneration:
        raise SystemExit("Incomplete model response.") from None
