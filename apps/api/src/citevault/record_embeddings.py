"""Record vectors only for public fixtures. Production database access is unnecessary."""

import argparse
import asyncio
from collections.abc import Sequence
from itertools import batched
from pathlib import Path

import structlog

from citevault.adapters.db.vectors import passage_inputs
from citevault.adapters.llm.fixtures import DIRECTORY, FixtureProvider
from citevault.adapters.llm.gemini import ProviderUnavailable, open_gemini
from citevault.adapters.parsing import parse_public_source
from citevault.core.config import GeminiSettings
from citevault.domain.embedding import Embedder, EmbeddingInput
from citevault.evaluation.dataset import checked_cases
from citevault.export import scenarios
from citevault.seed import editions, source

log = structlog.get_logger(__name__)


def inputs() -> list[EmbeddingInput]:
    items: list[EmbeddingInput] = []
    for edition in editions():
        parsed = parse_public_source(edition.source_type, source(edition))
        items.extend(entry.item for entry in passage_inputs(edition, parsed))
    items.extend(EmbeddingInput.question(s.request.question) for s in scenarios())
    items.extend(EmbeddingInput.question(c.request.question) for c in checked_cases())
    return list(dict.fromkeys(items))


async def populate(
    provider: Embedder, items: Sequence[EmbeddingInput], directory: Path, *, batch_size: int = 24
) -> int:
    existing = await asyncio.to_thread(_load_existing, directory)
    vectors = {i.key: existing.vectors[i.key] for i in items if i.key in existing.vectors}
    missing = [i for i in items if i.key not in vectors]
    log.info("embedding_inputs", total=len(items), missing=len(missing))
    for batch in batched(missing, batch_size):
        response = await provider.embed(batch)
        updates = {item.key: row for item, row in zip(batch, response, strict=True)}
        vectors.update(updates)
        # Keep completed batches for a quota-limited recording session.
        await asyncio.to_thread(FixtureProvider(vectors).save, directory)
        log.info("embedding_batch", recorded=len(vectors), size=len(batch))
    if not missing and existing.vectors.keys() != vectors.keys():
        await asyncio.to_thread(FixtureProvider(vectors).save, directory)
    return len(missing)


def _load_existing(directory: Path) -> FixtureProvider:
    if (directory / "embeddings.json").is_file():
        return FixtureProvider.load(directory)
    return FixtureProvider({})


async def record(items: Sequence[EmbeddingInput]) -> None:
    async with open_gemini(GeminiSettings()) as provider:
        await populate(provider, items, DIRECTORY)


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--live",
        action="store_true",
        help="Send only the public corpus and fixture questions to Google.",
    )
    args = parser.parse_args()
    items = inputs()
    if args.live:
        try:
            asyncio.run(record(items))
        except ProviderUnavailable as error:
            raise SystemExit(f"Embedding provider unavailable (status {error.status}).") from None
    fixtures = FixtureProvider.load()
    if {i.key for i in items} != set(fixtures.vectors):
        raise SystemExit(
            "The corpus and recorded vectors differ. Record the missing public inputs."
        )
    log.info("embeddings_verified", count=len(items))


if __name__ == "__main__":
    main()
