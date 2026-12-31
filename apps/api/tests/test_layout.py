"""Exercise the optional CPU worker end to end using frozen, synthetic sources."""

import os

import pytest

from citevault.adapters.parsing.handbook import parse_handbook
from citevault.domain.policy import SourceType
from citevault.seed import LIBRARY
from citevault.worker.models import installed
from citevault.worker.process import extract

pytestmark = pytest.mark.skipif(
    os.environ.get("CITEVAULT_TEST_DOCLING") != "1",
    reason="Run make worker-check to test the optional CPU parser",
)


@pytest.mark.parametrize("name", ["remote-work-v2.pdf", "support-levels-v1.pdf"])
async def test_docling_rows_point_inside_original_table_cells(name: str) -> None:
    assert installed()
    content = (LIBRARY / "docs" / name).read_bytes()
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
