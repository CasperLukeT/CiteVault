"""Generate typed web contracts and static replays solely from the public corpus."""

import argparse
import asyncio
import json
from collections.abc import Mapping
from pathlib import Path
from uuid import UUID, uuid5

import structlog
from pydantic import Field, TypeAdapter
from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.library import documents
from citevault.adapters.db.session import engine_for, read_scope
from citevault.adapters.llm.recordings import Recordings
from citevault.adapters.parsing import parse_public_source
from citevault.application.query import inspect_query
from citevault.core.config import ROOT, AppSettings
from citevault.domain.events import Inspection
from citevault.domain.evidence import Edition, ParsedFile
from citevault.domain.policy import DocumentStatus, Persona
from citevault.domain.search import Compare, Contract, Document, Question
from citevault.main import create_app
from citevault.seed import editions, source

WEB = ROOT / "apps" / "web"
log = structlog.get_logger(__name__)


class Scenario(Contract):
    slug: str = Field(pattern=r"^[a-z-]+$")
    label: str
    request: Question


def write_json(path: Path, payload: object) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(
        json.dumps(payload, indent=2, sort_keys=True) + "\n", encoding="utf-8", newline="\n"
    )


def scenarios() -> list[Scenario]:
    return TypeAdapter(list[Scenario]).validate_json((WEB / "src/data/scenarios.json").read_bytes())


def check_library(
    library: dict[UUID, Edition],
    parsed: dict[UUID, ParsedFile],
    visible: list[Document],
    role: Persona,
) -> None:
    allowed = {key for key, edition in library.items() if role.permits(edition.min_role)}
    if {doc.id for doc in visible} != allowed:
        raise ValueError("Export requires an isolated database with only the Northstar corpus")
    for doc in visible:
        edition = library[doc.id]
        current = max(e.version for e in library.values() if e.family == edition.family)
        expected = Document(
            id=edition.document_id,
            title=edition.title,
            code=edition.code,
            family=edition.family,
            version=edition.version,
            department=edition.department,
            min_role=edition.min_role,
            source_type=edition.source_type,
            file_sha256=edition.sha256,
            effective_from=edition.effective_from,
            page_count=parsed[doc.id].pages,
            status=DocumentStatus.ACTIVE if doc.version == current else DocumentStatus.SUPERSEDED,
        )
        if doc != expected:
            raise ValueError("Metadata does not match the public manifest")


def check_evidence(
    answer: Inspection, visible: list[Document], parsed: dict[UUID, ParsedFile]
) -> None:
    sources = [item.source for item in answer.result.evidence]
    if answer.review and answer.review.verification:
        sources.extend(item.source for item in answer.review.verification.answer.evidence)
    sources.extend(p.source for branch in answer.trace.ranking for p in branch.passages)
    if answer.review:
        allowed = {
            p.source.passage_id
            for branch in answer.trace.ranking
            for p in branch.passages
            if p.selected
        }
        if not set(answer.review.submitted_sources).issubset(allowed):
            raise ValueError("A model input is outside the visible replay context")
    if answer.trace.embedding != "recorded":
        raise ValueError("A guided query requires a recorded vector")
    for match in sources:
        if match.document not in visible:
            raise ValueError("Unexpected source in replay")
        # Never publish a stale excerpt or box for a different file.
        if not any(
            section.path == match.section_path
            and match.section_id == uuid5(match.document.id, section.path)
            and match.passage_id == uuid5(match.section_id, str(ordinal))
            and section.heading == match.heading
            and ordinal == match.ordinal
            and passage.kind == match.kind
            and passage.content == match.content
            and passage.page == match.page
            and passage.bounds == match.bounds
            for section in parsed[match.document.id].sections
            for ordinal, passage in enumerate(section.passages)
        ):
            raise ValueError("An excerpt does not match the public source")


async def export_replays(engine: AsyncEngine, directory: Path) -> None:
    records = await asyncio.to_thread(Recordings.load)
    library = {e.document_id: e for e in editions()}
    files = {key: source(e) for key, e in library.items()}
    parsed = {
        key: await asyncio.to_thread(parse_public_source, library[key].source_type, content)
        for key, content in files.items()
    }
    output = {f"{key}.{edition.source_type.suffix}": files[key] for key, edition in library.items()}
    recordings = {}
    for role in Persona:
        async with read_scope(engine, role, history=True) as conn:
            visible = await documents(conn)
        check_library(library, parsed, visible, role)
        exports = {}
        for example in scenarios():
            comparisons = [False, True] if isinstance(example.request.scope, Compare) else [False]
            for omit in comparisons:
                request = example.request.model_copy(update={"omit_earlier_evidence": omit})
                answer = await inspect_query(engine, role, request, records=records)
                check_evidence(answer, visible, parsed)
                key = example.slug + ("-partial" if omit else "")
                exports[key] = {
                    "request": request.model_dump(mode="json"),
                    **answer.model_dump(mode="json"),
                }
        recordings[f"{role}.json"] = {
            "persona": role.value,
            "documents": TypeAdapter(list[Document]).dump_python(visible, mode="json"),
            "scenarios": exports,
        }
    await asyncio.to_thread(write_bundle, directory, output, recordings)
    log.info("exported_scenarios", personas=len(Persona), editions=len(library))


def write_bundle(
    directory: Path, output: Mapping[str, bytes], recordings: Mapping[str, object]
) -> None:
    directory.mkdir(parents=True, exist_ok=True)
    expected = output.keys() | recordings.keys()
    if directory.is_symlink() or any(
        entry.is_symlink() or entry.name not in expected for entry in directory.iterdir()
    ):
        raise ValueError("Unexpected files in the replay directory. Use a clean build directory.")
    for name, recording in recordings.items():
        write_json(directory / name, recording)
    for name, content in output.items():
        (directory / name).write_bytes(content)


async def generate() -> None:
    engine = engine_for(AppSettings())
    try:
        await export_replays(engine, WEB / "public" / "demo")
    finally:
        await engine.dispose()


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("target", choices=["replay", "openapi"])
    args = parser.parse_args()
    if args.target == "openapi":
        write_json(WEB / ".artifacts" / "openapi.json", create_app().openapi())
    else:
        asyncio.run(generate())


if __name__ == "__main__":
    main()
