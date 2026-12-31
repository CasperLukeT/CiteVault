"""Layout parser for the numbered Northstar handbook, including ruled tables."""

import io
import re
from dataclasses import dataclass
from itertools import groupby

import pdfplumber
from pdfplumber.page import Page
from pdfplumber.table import Table

from citevault.domain.evidence import Bounds, ParsedFile, Passage, Section

_HEADING = re.compile(r"^(\d+\.\d+)\s+(.+)$")


@dataclass(frozen=True, slots=True)
class Block:
    text: str
    box: Bounds
    row: bool = False


def ruled_rows(page: Page, tables: list[Table]) -> list[Block]:
    rows: list[Block] = []
    for table in tables:
        headers, *values = table.extract()
        if not values or not all(headers):
            raise ValueError(f"Incomplete table on page {page.page_number}")
        for cells, row in zip(values, table.rows[1:], strict=True):
            if not all(cells):
                raise ValueError(f"Missing table cell on page {page.page_number}")
            content = " | ".join(
                f"{label}: {cell}" for label, cell in zip(headers, cells, strict=True)
            )
            rows.append(Block(content, row.bbox, True))
    return rows


def _blocks(page: Page) -> list[Block]:
    tables = page.find_tables()
    blocks = ruled_rows(page, tables)
    for line in page.extract_text_lines(return_chars=False):
        top = float(line["top"])
        if top < 110 or top > float(page.height) - 60:
            continue
        if any(table.bbox[1] <= top <= table.bbox[3] for table in tables):
            continue
        box = (float(line["x0"]), top, float(line["x1"]), float(line["bottom"]))
        blocks.append(Block(line["text"], box))
    return sorted(blocks, key=lambda b: b.box[1])


def pdf_bounds(box: Bounds, width: float, height: float, rotation: int) -> Bounds:
    """Map upright top-left layout points to the PDF's original user space."""
    left, top, right, bottom = box
    match rotation % 360:
        case 0:
            points = left, height - bottom, right, height - top
        case 90:
            points = top, left, bottom, right
        case 180:
            points = width - right, top, width - left, bottom
        case 270:
            points = height - bottom, width - right, height - top, width - left
        case _:
            raise ValueError("Unsupported page rotation")
    x0, y0, x1, y1 = points
    return round(x0, 2), round(y0, 2), round(x1, 2), round(y1, 2)


def page_passages(blocks: list[Block], page: Page) -> tuple[Passage, ...]:
    groups: list[tuple[int, Block]] = []
    group = 0
    last: Block | None = None
    for block in blocks:
        if last is None or block.row or last.row or block.box[1] - last.box[3] > 9:
            group += 1
        groups.append((group, block))
        last = block
    passages = []
    for _, lines in groupby(groups, key=lambda pair: pair[0]):
        group_blocks = [item[1] for item in lines]
        x0 = min(b.box[0] for b in group_blocks)
        x1 = max(b.box[2] for b in group_blocks)
        box = (x0, group_blocks[0].box[1], x1, group_blocks[-1].box[3])
        passages.append(
            Passage(
                "table_row" if group_blocks[0].row else "paragraph",
                " ".join(b.text for b in group_blocks),
                page.page_number,
                pdf_bounds(box, float(page.width), float(page.height), page.rotation),
            )
        )
    return tuple(passages)


def _sections(page: Page) -> list[Section]:
    blocks = _blocks(page)
    if not blocks:
        raise ValueError(f"No policy content on page {page.page_number}")
    sections: list[Section] = []
    heading = blocks[0].text
    path = f"{page.page_number}.0"
    contents: list[Block] = []
    for block in blocks[1:]:
        match = _HEADING.fullmatch(block.text)
        if match:
            sections.append(Section(path, heading, page_passages(contents, page)))
            path, heading = match.groups()
            contents = []
        else:
            contents.append(block)
    sections.append(Section(path, heading, page_passages(contents, page)))
    if any(not section.passages for section in sections):
        raise ValueError(f"Missing section content on page {page.page_number}")
    return sections


def parse_handbook(pdf: bytes) -> ParsedFile:
    with pdfplumber.open(io.BytesIO(pdf)) as source:
        if not 1 <= len(source.pages) <= 40:
            raise ValueError("A policy must contain 1 to 40 pages")
        sections = tuple(section for page in source.pages for section in _sections(page))
        return ParsedFile(len(source.pages), sections)
