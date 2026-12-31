import io

import pytest
from pypdf import PdfWriter

from citevault.adapters.parsing.chunks import CHILD_CHARACTERS, SECTION_CHARACTERS, bounded
from citevault.adapters.parsing.handbook import parse_handbook
from citevault.adapters.parsing.markdown import parse_markdown
from citevault.domain.evidence import ParsedFile, Passage, Section
from citevault.domain.ingestion import MAX_BYTES, MAX_MARKDOWN, InvalidUpload
from citevault.domain.policy import SourceType
from citevault.seed import LIBRARY
from citevault.worker.process import child_environment, extract, inspect_upload

PDF = SourceType.PDF
MD = SourceType.MARKDOWN


def pdf_bytes(*, pages: int = 1, encrypted: bool = False, attachment: bool = False) -> bytes:
    doc = PdfWriter()
    for _ in range(pages):
        doc.add_blank_page(width=280, height=400)
    if encrypted:
        doc.encrypt("local-test")
    if attachment:
        doc.add_attachment("example.txt", b"Supplement")
    output = io.BytesIO()
    doc.write(output)
    return output.getvalue()


def test_child_does_not_inherit_credentials(monkeypatch: pytest.MonkeyPatch) -> None:
    for name in (
        "CITEVAULT_WORKER_PASSWORD",
        "CITEVAULT_GEMINI_API_KEY",
        "GOOGLE_API_KEY",
        "HF_TOKEN",
        "PGPASSWORD",
    ):
        monkeypatch.setenv(name, "private-test-value")
    env = child_environment("test")
    assert "private-test-value" not in env.values()
    assert env["HF_HUB_OFFLINE"] == "1"


@pytest.mark.parametrize(
    "kind,data",
    [
        (PDF, b"not a PDF"),
        (PDF, b"%PDF-1.6\n%%EOF"),
        (MD, b"\x81"),
        (MD, b"x\0"),
        (MD, b"%PDF-1.7\n%%EOF"),
        (MD, "Title\u202e".encode()),
        (MD, b""),
        (MD, b" " * 15),
    ],
)
async def test_bad_types_do_not_echo_the_source(kind: SourceType, data: bytes) -> None:
    with pytest.raises(InvalidUpload):
        await inspect_upload(kind, data)


async def test_size_limits_block_oversized_files_before_parsing() -> None:
    for typ, limit in ((MD, MAX_MARKDOWN), (PDF, MAX_BYTES)):
        with pytest.raises(InvalidUpload, match="oversized"):
            await inspect_upload(typ, b"a" * (limit + 1))


async def test_pdf_page_limit_attachments_encryption_and_scans() -> None:
    assert await inspect_upload(PDF, pdf_bytes(pages=40)) == 40
    for data in (pdf_bytes(pages=41), pdf_bytes(encrypted=True), pdf_bytes(attachment=True)):
        with pytest.raises(InvalidUpload):
            await inspect_upload(PDF, data)
    with pytest.raises(InvalidUpload):
        await extract(PDF, pdf_bytes(), 12)


async def test_deadline_kills_a_stalled_parser() -> None:
    with pytest.raises(TimeoutError):
        await extract(MD, b"Example", 0.00001)
    assert await inspect_upload(MD, b"Recovered") == 1


async def test_imported_pdf_keeps_the_rotated_evidence_coordinates() -> None:
    content = (LIBRARY / "docs" / "support-levels-v1.pdf").read_bytes()
    assert await inspect_upload(PDF, content) == 2
    parsed = await extract(PDF, content, 12)
    assert parsed.pages == 2
    actual = [
        row for section in parsed.sections for row in section.passages if row.kind == "table_row"
    ]
    reference = [
        row
        for section in parse_handbook(content).sections
        for row in section.passages
        if row.kind == "table_row"
    ]
    assert len(reference) == 4
    assert actual == reference


async def test_heading_and_source_offsets_survive_bounded_contexts() -> None:
    paragraphs = [f"Paragraph {i}." for i in range(10)] + [
        "Sentence with useful detail. " * 130,
        "Closing.",
    ]
    data = ("## Details\n\n" + "\n\n".join(paragraphs)).encode()
    original = parse_markdown(data).sections[0]
    parsed = await extract(MD, data, 12)
    assert parsed.sections[1].path == "1.0~6"
    assert len(parsed.sections) > 4
    for section in parsed.sections:
        assert len(section.content) <= SECTION_CHARACTERS
        path, *parts = section.path.split("~")
        assert path == original.path
        offset = int(parts[0]) if parts else 0
        for ordinal, row in enumerate(section.passages):
            text = original.passages[ordinal + offset].content
            position = int(parts[1]) if len(parts) == 2 else 0
            assert text[position : position + len(row.content)] == row.content
            assert len(row.content) <= CHILD_CHARACTERS
            assert row.bounds is None and row.page == 1
    assert " ".join(s.content.replace("\n", " ") for s in parsed.sections) == " ".join(
        original.content.split()
    )


def test_oversized_table_rows_are_never_cut_between_amount_and_period() -> None:
    row = Passage("table_row", "x" * (CHILD_CHARACTERS + 1), 1, (0, 0, 10, 10))
    with pytest.raises(InvalidUpload, match="table row"):
        bounded(ParsedFile(1, (Section("1.0", "Fees", (row,)),)), PDF)
