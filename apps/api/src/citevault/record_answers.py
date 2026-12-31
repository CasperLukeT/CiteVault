"""Record selected synthetic inputs. An explicit --live is required to contact Google."""

import argparse
import asyncio
import hashlib
from collections.abc import Iterator, Sequence
from dataclasses import dataclass
from pathlib import Path

import structlog
from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.session import engine_for
from citevault.adapters.llm.gemini import ProviderUnavailable, open_gemini
from citevault.adapters.llm.recordings import FILE, Recording, Recordings
from citevault.application.generation import IncompleteGeneration, complete
from citevault.application.query import inspect_query
from citevault.core.config import ROOT, AppSettings, GeminiSettings
from citevault.domain.generation import Draft, Generator, Prompt
from citevault.domain.policy import Persona
from citevault.domain.search import Compare, PassageMatch, Question
from citevault.evaluation.corpus import sources
from citevault.evaluation.dataset import cases, checked_cases, key_for
from citevault.export import scenarios, write_json
from citevault.rag.prompts import prepare, replay_key

log = structlog.get_logger(__name__)


@dataclass(frozen=True)
class Example:
    label: str
    persona: Persona
    request: Question


def examples(split: str) -> Iterator[Example]:
    if split == "guided":
        for persona in Persona:
            for scenario in scenarios():
                yield Example(f"{persona}-{scenario.slug}", persona, scenario.request)
                if isinstance(scenario.request.scope, Compare):
                    yield Example(
                        f"{persona}-{scenario.slug}-partial",
                        persona,
                        scenario.request.model_copy(update={"omit_earlier_evidence": True}),
                    )
        return
    for case in cases("development" if split == "development" else "golden_dataset"):
        yield Example(case.id, case.persona, case.request)


def generation_fingerprint() -> str:
    base = ROOT / "apps/api/src/citevault"
    sha = hashlib.sha256()
    for name in [
        "adapters/llm/gemini.py",
        "application/generation.py",
        "domain/generation.py",
        "rag/prompts.py",
        "rag/guardrails.py",
    ]:
        sha.update(name.encode() + b"\0")
        sha.update(hashlib.sha256((base / name).read_bytes().replace(b"\r\n", b"\n")).digest())
    return sha.hexdigest()


def require_public(rows: Sequence[PassageMatch], library: dict[str, PassageMatch]) -> None:
    for row in rows:
        trusted = library.get(key_for(row))
        if (
            trusted is None
            or row.model_copy(update={"dense_score": None, "fts_score": None}) != trusted
        ):
            raise ValueError("Live evaluation accepts original public passages only")


def save(records: Recordings, path: Path = FILE) -> None:
    scratch = path.with_suffix(".json.tmp")
    write_json(scratch, records.model_dump(mode="json"))
    scratch.replace(path)


async def capture(model: Generator, prompt: Prompt, key: str, label: str, code: str) -> Recording:
    failed: list[int] = []
    for attempt in range(2):
        try:
            response = await complete(model, prompt)
            break
        except ProviderUnavailable as error:
            if attempt == 0 and error.status == 503:
                failed.append(error.status)
                continue
            raise
    if response.model_version != prompt.model:
        raise IncompleteGeneration()
    return Recording(
        key=key,
        label=label,
        generation_sha256=code,
        response=response,
        failed_statuses=tuple(failed),
    )


async def populate(
    engine: AsyncEngine, records: Recordings, items: Sequence[Example], model: Generator | None
) -> None:
    library = await asyncio.to_thread(sources)
    code = await asyncio.to_thread(generation_fingerprint)
    missing = 0
    for sample in items:
        request = sample.request
        inspection = await inspect_query(engine, sample.persona, request)
        job = prepare(request, inspection.trace)
        if job.prompt is None:
            log.info("gate", sample=sample.label, decision=job.gate.value)
            continue
        require_public(job.sources, library)
        key = replay_key(request, inspection.trace, job.sources, job.prompt)
        if records.find(key, job.prompt) is not None:
            log.info("recorded", sample=sample.label)
            continue
        if model is None:
            log.info("no_recording", sample=sample.label)
            missing += 1
            continue
        entry = await capture(model, job.prompt, key, sample.label, code)
        response = entry.response
        try:
            draft = Draft.model_validate_json(response.text)
        except ValidationError:
            raise IncompleteGeneration() from None
        records = Recordings(entries=(*records.entries, entry))
        await asyncio.to_thread(save, records)
        log.info(
            "captured",
            sample=sample.label,
            decision=draft.decision,
            statements=len(draft.claims),
            elapsed_ms=response.duration_ms,
            tokens=response.usage.total_tokens,
            retries=len(entry.failed_statuses),
        )
    if missing:
        raise SystemExit(f"{missing} model outputs missing for this selection")


async def run(items: Sequence[Example], *, live: bool) -> None:
    records = (
        await asyncio.to_thread(Recordings.load)
        if await asyncio.to_thread(FILE.exists)
        else Recordings(entries=())
    )
    engine = engine_for(AppSettings())
    try:
        if live:
            async with open_gemini(GeminiSettings()) as provider:
                await populate(engine, records, items, provider)
        else:
            await populate(engine, records, items, None)
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--split", choices=["development", "guided", "evaluation"], default="development"
    )
    parser.add_argument("--case", help="Limit to an existing public case ID")
    parser.add_argument(
        "--live",
        action="store_true",
        help="Send missing public prompts to Google. Consumes API quota.",
    )
    args = parser.parse_args()
    checked_cases()
    items = [s for s in examples(args.split) if args.case is None or s.label == args.case]
    if not items:
        raise SystemExit("Unknown public case")
    try:
        asyncio.run(run(items, live=args.live))
    except ProviderUnavailable as exc:
        raise SystemExit(
            f"Provider unavailable (HTTP {exc.status}). Completed fixtures are preserved."
        ) from None
    except IncompleteGeneration:
        raise SystemExit("Incomplete or unexpected model response.") from None


if __name__ == "__main__":
    main()
