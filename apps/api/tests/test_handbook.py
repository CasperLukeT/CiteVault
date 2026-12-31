from citevault.adapters.parsing.handbook import parse_handbook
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
