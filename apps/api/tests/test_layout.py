"""Exercise the optional CPU worker end to end using frozen, synthetic sources."""

import os

import pytest
from layout_probe import SAMPLES, check_rows

from citevault.seed import LIBRARY

pytestmark = pytest.mark.skipif(
    os.environ.get("CITEVAULT_TEST_DOCLING") != "1",
    reason="Run make worker-check to test the optional CPU parser",
)


@pytest.mark.parametrize("name", SAMPLES)
async def test_docling_rows_point_inside_original_table_cells(name: str) -> None:
    await check_rows((LIBRARY / "docs" / name).read_bytes())
