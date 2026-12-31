"""Read local query diagnostics as the database owner. The HTTP API cannot read them."""

import argparse
import asyncio
import json
from datetime import UTC, datetime, timedelta
from uuid import UUID

from citevault.adapters.db.diagnostics import summary
from citevault.adapters.db.session import engine_for
from citevault.core.config import OwnerSettings


async def run(trace_id: UUID | None) -> None:
    engine = engine_for(OwnerSettings(), pool_size=1)
    try:
        since = datetime.now(UTC) - timedelta(days=1)
        data = await summary(engine, since, trace_id)
    finally:
        await engine.dispose()
    print(json.dumps(data, indent=2, default=str))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--id", type=UUID, help="Inspect one trace instead of summarizing the last 24 hours"
    )
    asyncio.run(run(parser.parse_args().id))
