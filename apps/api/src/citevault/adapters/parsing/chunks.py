"""Keep a citation within one source block, even when a long section is split."""

import math
import re
from collections.abc import Iterator
from dataclasses import replace

from citevault.domain.evidence import ParsedFile, Passage, Section
from citevault.domain.ingestion import MAX_PAGES, InvalidUpload
from citevault.domain.policy import SourceType

CHILD_CHARACTERS = 1200
SECTION_CHARACTERS = 2400
SECTION_ROWS = 6
MAX_PASSAGES = 1024
_FORBIDDEN = re.compile(
    r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029\u202a-\u202e\u2066-\u2069]"
)


def plain_text(text: str) -> bool:
    return bool(text.strip()) and not _FORBIDDEN.search(text)


def _parts(text: str) -> Iterator[tuple[int, str]]:
    cursor = 0
    while cursor + CHILD_CHARACTERS < len(text):
        end = cursor + CHILD_CHARACTERS
        start = cursor + CHILD_CHARACTERS // 2
        boundary = max(text.rfind(delimiter, start, end) for delimiter in ("\n", ". ", "? ", "! "))
        if boundary < 0:
            boundary = text.rfind(" ", start, end)
        end = boundary + 1 if boundary >= 0 else end
        if chunk := text[cursor:end].strip():
            yield text.index(chunk, cursor, end), chunk
        cursor = end
    if tail := text[cursor:].strip():
        yield text.index(tail, cursor), tail


def _groups(section: Section) -> Iterator[Section]:
    group: list[Passage] = []
    start, size = 0, 0
    for ordinal, row in enumerate(section.passages):
        length = len(row.content)
        if group and (
            len(group) >= SECTION_ROWS
            or size + length + 1 > SECTION_CHARACTERS
            or length > CHILD_CHARACTERS
        ):
            path = section.path + (f"~{start}" if start else "")
            yield Section(path, section.heading, tuple(group))
            group, size = [], 0
        if length > CHILD_CHARACTERS:
            if row.kind == "table_row":
                raise InvalidUpload("A table row is too long to cite as a single unit.")
            for offset, content in _parts(row.content):
                # The viewer resolves paragraph and Unicode code-point offsets in the original.
                yield Section(
                    f"{section.path}~{ordinal}~{offset}",
                    section.heading,
                    (replace(row, content=content),),
                )
        else:
            if not group:
                start = ordinal
            size += length + int(bool(group))
            group.append(row)
    if group:
        path = section.path + (f"~{start}" if start else "")
        yield Section(path, section.heading, tuple(group))


def bounded(parsed: ParsedFile, kind: SourceType) -> ParsedFile:
    if not 1 <= parsed.pages <= MAX_PAGES or not parsed.sections:
        raise InvalidUpload("Expected a text document with 1 to 40 pages.")
    result: list[Section] = []
    seen = set()
    count = 0
    for original in parsed.sections:
        if not original.passages or not plain_text(original.heading) or len(original.heading) > 240:
            raise InvalidUpload("Unexpected section heading or empty section.")
        for group in _groups(original):
            count += len(group.passages)
            if count > MAX_PASSAGES or group.path in seen:
                raise InvalidUpload("Too many passages or duplicate sections.")
            seen.add(group.path)
            for row in group.passages:
                if not plain_text(row.content) or not 1 <= row.page <= parsed.pages:
                    raise InvalidUpload("Invalid passage text or page.")
                box = row.bounds
                if kind == SourceType.PDF:
                    if (
                        box is None
                        or not all(math.isfinite(v) for v in box)
                        or box[2] <= box[0]
                        or box[3] <= box[1]
                    ):
                        raise InvalidUpload("Missing or invalid source coordinates.")
                elif row.page != 1 or box is not None:
                    raise InvalidUpload("Invalid Markdown source location.")
            result.append(group)
    if not count:
        raise InvalidUpload("No text to index.")
    return ParsedFile(parsed.pages, tuple(result))
