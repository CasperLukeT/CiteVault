"""Read plain Markdown blocks without executing HTML or fetching linked resources."""

import re

from citevault.domain.evidence import ParsedFile, Passage, Section

_HEADING = re.compile(r"^(#{1,3})[ \t]+(.+?)\s*$")


def parse_markdown(content: bytes) -> ParsedFile:
    if len(content) > 1_048_576 or b"\0" in content:
        raise ValueError("Markdown must be plain UTF-8 text up to 1 MiB")
    text = content.decode("utf-8-sig")
    sections: list[Section] = []
    paragraphs: list[Passage] = []
    block: list[str] = []
    heading, major, minor = "Introduction", 0, 0

    def flush_block() -> None:
        if block:
            paragraphs.append(Passage("paragraph", "\n".join(block), 1, None))
            block.clear()

    def flush_section() -> None:
        flush_block()
        if paragraphs:
            sections.append(Section(f"{major}.{minor}", heading, tuple(paragraphs)))
            paragraphs.clear()

    for line in text.splitlines():
        match = _HEADING.match(line)
        if match:
            flush_section()
            level = len(match.group(1))
            if level == 3:
                minor += 1
            elif level == 2 or sections:
                major += 1
                minor = 0
            heading = match.group(2).strip()
        elif line.strip():
            block.append(line.strip())
        else:
            flush_block()
    flush_section()
    if not sections:
        raise ValueError("No passages found in Markdown")
    return ParsedFile(1, tuple(sections))
