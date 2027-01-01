"""Capture the registered study in stages. Only --live can contact the provider."""

import argparse
import asyncio
import platform
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime

import structlog
from pydantic import ValidationError

from citevault.adapters.db.session import engine_for
from citevault.adapters.llm.gemini import ProviderUnavailable, open_gemini
from citevault.adapters.llm.recordings import Recordings
from citevault.application.generation import IncompleteGeneration
from citevault.application.query import local_models
from citevault.application.retrieval import retrieve
from citevault.core.config import AppSettings, GeminiSettings
from citevault.domain.embedding import EmbeddingInput
from citevault.domain.generation import Draft, Generator
from citevault.domain.search import PassageMatch
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import Case
from citevault.evaluation.transfer.archive import (
    ANSWERS,
    FIXTURES,
    SEARCH,
    Archive,
    check_handbook,
    input_digest,
    queries,
    read_search,
    vectors,
)
from citevault.evaluation.transfer.protocol import registered
from citevault.evaluation.transfer.search import record, replay
from citevault.export import write_json
from citevault.rag.prompts import prepare, replay_key
from citevault.record_answers import capture, generation_fingerprint, require_public, save
from citevault.record_embeddings import populate

log = structlog.get_logger(__name__)


async def measure(bank: Sequence[Case], library: Mapping[str, PassageMatch]) -> Archive:
    settings = AppSettings()
    if settings.db_name != "citevault_study":
        raise ValueError("Use the isolated citevault_study database")
    query_vectors = vectors(bank)
    ranker = local_models().reranker
    start = datetime.now(UTC)
    rows = []
    engine = engine_for(settings)
    try:
        for case in bank:
            vector = query_vectors.lookup(EmbeddingInput.question(case.request.question))
            branches = await retrieve(engine, case.persona, case.request, vector)
            raw = record(case, branches, ranker, library)
            replay(case, raw, library)
            rows.append(raw)
    finally:
        await engine.dispose()
    return Archive(
        started_utc=start,
        platform=platform.system() + " " + platform.machine(),
        inputs=input_digest(),
        rows=tuple(rows),
    )


async def answers(
    bank: Sequence[Case], library: dict[str, PassageMatch], archive: Archive, model: Generator
) -> None:
    recordings = Recordings.load(ANSWERS) if ANSWERS.is_file() else Recordings(entries=())
    code = generation_fingerprint()
    needed = set()
    for case, raw in zip(bank, archive.rows, strict=True):
        trace = replay(case, raw, library).hybrid.trace
        job = prepare(case.request, trace)
        if job.prompt is None:
            log.info("gate", sample=case.id, decision=job.gate.value)
            continue
        require_public(job.sources, library)
        key = replay_key(case.request, trace, job.sources, job.prompt)
        needed.add(key)
        if recordings.find(key, job.prompt) is not None:
            continue
        response = await capture(model, job.prompt, key, case.id, code)
        try:
            Draft.model_validate_json(response.response.text)
        except ValidationError:
            raise IncompleteGeneration() from None
        recordings = Recordings(entries=(*recordings.entries, response))
        await asyncio.to_thread(save, recordings, ANSWERS)
        log.info("captured", sample=case.id, count=len(recordings.entries))
    if {r.key for r in recordings.entries} != needed:
        raise ValueError("Extraneous recordings. Check the original search inputs.")


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("step", choices=["vectors", "search", "answers"])
    parser.add_argument(
        "--live", action="store_true", help="Send missing public fixtures to Gemini"
    )
    args = parser.parse_args()
    check_handbook()
    bank = registered()
    if args.step == "search":
        if args.live:
            parser.error("Search only reads the isolated database and public fixtures")
        if SEARCH.exists():
            parser.error("The original search is already recorded")
        snapshot = await measure(bank, sources())
        snapshot.validate_bank(bank)
        write_json(SEARCH, snapshot.model_dump(mode="json"))
        log.info("searches", count=len(snapshot.rows))
        return
    if not args.live:
        parser.error("Explicit --live required. To check existing results, run make transfer.")
    if args.step == "vectors":
        async with open_gemini(GeminiSettings()) as provider:
            await populate(provider, queries(bank), FIXTURES)
        vectors(bank)
    else:
        archive = read_search(bank)
        library = sources()
        async with open_gemini(GeminiSettings()) as provider:
            await answers(bank, library, archive, provider)


if __name__ == "__main__":
    try:
        asyncio.run(main())
    except ProviderUnavailable as exc:
        raise SystemExit(
            f"Provider unavailable (HTTP {exc.status}). Saved fixtures retained."
        ) from None
    except IncompleteGeneration:
        raise SystemExit("Incomplete or unexpected model response.") from None
