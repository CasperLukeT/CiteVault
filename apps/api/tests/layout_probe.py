"""Verify the same table rows in the local worker and its non-editable image."""

import asyncio
import sys
from pathlib import Path

from citevault.adapters.parsing.handbook import parse_handbook
from citevault.domain.policy import SourceType
from citevault.worker.models import installed
from citevault.worker.process import extract

SAMPLES = ("remote-work-v2.pdf", "support-levels-v1.pdf")


async def check_rows(content: bytes) -> None:
    assert installed()
    parsed = await extract(SourceType.PDF, content, 120, docling=True)
    table = [p for section in parsed.sections for p in section.passages if p.kind == "table_row"]
    reference = [
        p
        for section in parse_handbook(content).sections
        for p in section.passages
        if p.kind == "table_row"
    ]
    assert len(reference) >= 3
    for actual, expected in zip(table, reference, strict=True):
        assert actual.content == expected.content and actual.page == expected.page
        assert expected.bounds and actual.bounds
        x0, y0, x1, y1 = expected.bounds
        a, b, c, d = actual.bounds
        assert x0 <= a < c <= x1 and y0 <= b < d <= y1


if __name__ == "__main__":
    for name in SAMPLES:
        asyncio.run(check_rows((Path(sys.argv[1]) / name).read_bytes()))
        print(f"Verified table text, pages and cell positions in {name}")
