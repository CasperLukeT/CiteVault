"""Lightweight reader for single-column text PDFs with simple ruled tables."""

import io
from statistics import median

import pdfplumber
from pdfplumber.page import Page

from citevault.adapters.parsing.handbook import Block, page_passages, ruled_rows
from citevault.domain.evidence import ParsedFile, Section
from citevault.domain.ingestion import InvalidUpload


def _page(page: Page) -> list[Section]:
    if any(float(c) != 0 for c in page.mediabox[:2]):
        raise InvalidUpload("The PDF page origin is unsupported.")
    tables = page.find_tables()
    blocks = ruled_rows(page, tables)
    for line in page.extract_text_lines(return_chars=False):
        box = (float(line["x0"]), float(line["top"]), float(line["x1"]), float(line["bottom"]))
        if any(
            table.bbox[1] <= box[1] < table.bbox[3] and table.bbox[0] <= box[0] < table.bbox[2]
            for table in tables
        ):
            continue
        if content := line["text"].strip():
            blocks.append(Block(content, box))
    if not blocks:
        raise InvalidUpload("Each page must have selectable text.")
    blocks.sort(key=lambda block: (block.box[1], block.box[0]))
    normal = median([b.box[3] - b.box[1] for b in blocks if not b.row] or [12])
    sections: list[Section] = []
    body: list[Block] = []
    heading = f"Page {page.page_number}"

    def flush() -> None:
        if body:
            sections.append(
                Section(f"{page.page_number}.{len(sections)}", heading, page_passages(body, page))
            )
            body.clear()

    for index, block in enumerate(blocks):
        if (
            not block.row
            and index < len(blocks) - 1
            and len(block.text) <= 160
            and block.box[3] - block.box[1] > normal * 1.25
        ):
            flush()
            heading = block.text
        else:
            body.append(block)
    flush()
    return sections


def parse_text_pdf(data: bytes) -> ParsedFile:
    with pdfplumber.open(io.BytesIO(data)) as pdf:
        return ParsedFile(
            len(pdf.pages), tuple(section for page in pdf.pages for section in _page(page))
        )
