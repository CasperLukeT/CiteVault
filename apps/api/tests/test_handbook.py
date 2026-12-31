from io import BytesIO

import pytest
from pypdf import PdfReader

from citevault.adapters.parsing import parse_public_source
from citevault.adapters.parsing.handbook import parse_handbook, pdf_bounds
from citevault.adapters.parsing.markdown import parse_markdown
from citevault.domain.policy import Department, Persona, SourceType
from citevault.seed import editions, source


def test_table_evidence_keeps_category_currency_period_and_page() -> None:
    versions = [e for e in editions() if e.family == "remote-work"]
    assert [e.version for e in versions] == [1, 2]
    for edition, amount in zip(versions, [500, 300], strict=True):
        parsed = parse_handbook(source(edition))
        section = next(s for s in parsed.sections if s.path == "2.1")
        rows = [p for p in section.passages if p.kind == "table_row"]
        assert len(rows) == 3
        assert rows[0].page == 2
        assert rows[0].content == (
            f"Expense category: Remote-work allowance | Maximum: USD {amount} | Period: Per month"
        )
        assert rows[0].bounds == (46.0, 368.0, 514.0, 400.0)
        assert rows[1].bounds is not None
        assert rows[0].bounds[1] >= rows[1].bounds[3]


def test_parse_original_source_instead_of_trusting_manifest_text() -> None:
    edition = next(e for e in editions() if e.family == "case-handling")
    section = parse_handbook(source(edition)).sections[1]
    assert section.path == "1.1"
    assert "Juniper desk" in section.content
    assert "6 hours" in section.content


def test_complete_library_keeps_all_boxes_inside_original_page() -> None:
    docs = editions()
    assert {e.department for e in docs} == set(Department)
    assert {e.min_role for e in docs} == set(Persona)
    assert len({e.family for e in docs}) == 10
    assert len({e.document_id for e in docs}) == len(docs) == 12
    for edition in docs:
        content = source(edition)
        parsed = parse_public_source(edition.source_type, content)
        assert len({s.path for s in parsed.sections}) == len(parsed.sections)
        if edition.source_type == SourceType.MARKDOWN:
            assert all(p.bounds is None for s in parsed.sections for p in s.passages)
            continue
        pages = PdfReader(BytesIO(content)).pages
        for section in parsed.sections:
            for passage in section.passages:
                page = pages[passage.page - 1]
                assert passage.bounds is not None
                x0, y0, x1, y1 = passage.bounds
                assert 0 <= x0 < x1 <= float(page.mediabox.width)
                assert 0 <= y0 < y1 <= float(page.mediabox.height)


def test_rotated_service_target_points_to_the_correct_table_row() -> None:
    edition = next(e for e in editions() if e.family == "support-levels")
    content = source(edition)
    pages = PdfReader(BytesIO(content)).pages
    assert [page.rotation for page in pages] == [0, 90]
    section = next(s for s in parse_handbook(content).sections if s.path == "2.1")
    p2 = section.passages[2]
    assert p2.page == 2 and p2.bounds == (352, 46, 384, 514)
    assert "P2 - Department blocked" in p2.content
    assert "First response: 45 minutes" in p2.content
    assert "Restore service: 8 hours" in p2.content
    assert pdf_bounds((5, 11, 45, 21), 100, 150, 180) == (55, 11, 95, 21)
    assert pdf_bounds((5, 11, 45, 21), 100, 150, 270) == (129, 55, 139, 95)


def test_markdown_preserves_untrusted_text_as_data() -> None:
    edition = next(e for e in editions() if e.family == "vendor-intake")
    sections = parse_markdown(source(edition)).sections
    sample = next(s for s in sections if s.path == "1.2")
    assert sample.heading == "Untrusted attachment sample"
    assert "https://example.invalid/" in sample.passages[1].content
    with pytest.raises(ValueError):
        parse_markdown(b"# Title only")
    with pytest.raises(ValueError):
        parse_markdown(b"\x00")
