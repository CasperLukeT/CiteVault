"""A per-container heartbeat for successful queue polls and lease renewals."""

import asyncio
import sys
import time
from pathlib import Path


class Heartbeat:
    def __init__(self, path: Path) -> None:
        self.path = path
        self.next_write = 0.0

    async def pulse(self) -> None:
        now = time.monotonic()
        if now >= self.next_write:
            self.next_write = now + 5
            await asyncio.to_thread(self.path.touch)

    def healthy(self, *, now: float | None = None) -> bool:
        try:
            last_seen = self.path.stat().st_mtime
        except OSError:
            return False
        # The packaged worker renews a 180-second lease every 45 seconds.
        return 0 <= (time.time() if now is None else now) - last_seen <= 90


if __name__ == "__main__":
    raise SystemExit(0 if Heartbeat(Path(sys.argv[1])).healthy() else 1)
