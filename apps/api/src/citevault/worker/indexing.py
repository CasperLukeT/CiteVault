from itertools import batched

from sqlalchemy.ext.asyncio import AsyncEngine

from citevault.adapters.db.jobs import renew
from citevault.adapters.db.vector_cache import cached, remember
from citevault.adapters.db.vectors import VectorInput
from citevault.adapters.llm.gemini import ProviderUnavailable
from citevault.domain.embedding import Embedder, Vector, normalize
from citevault.domain.ingestion import Lease, Stage


async def index(
    engine: AsyncEngine, lease: Lease, seconds: int, provider: Embedder, items: list[VectorInput]
) -> dict[str, Vector]:
    if not lease.embed_requested:
        raise ValueError("This job does not allow external embeddings")
    await renew(engine, lease, seconds, stage=Stage.EMBEDDING, progress=30)
    unique = {entry.item.key: entry.item for entry in items}
    result = await cached(engine, unique.keys())
    for keys in batched((key for key in unique if key not in result), 24):
        await renew(engine, lease, seconds, progress=30 + int(55 * len(result) / len(unique)))
        vectors = await provider.embed([unique[key] for key in keys])
        if len(vectors) != len(keys):
            raise ProviderUnavailable()
        values = {key: normalize(vector) for key, vector in zip(keys, vectors, strict=True)}
        result.update(await remember(engine, lease, values))
    return result
