"""Typeset the staff manuals, then read the finished PDFs back into the passage index.

Run from the locked API environment. The index never sees the Markdown sources.
"""

import argparse
import hashlib
import json
import re
from datetime import date
from io import BytesIO
from pathlib import Path
from tempfile import TemporaryDirectory
from typing import TypedDict

from pypdf import PdfReader
from reportlab.lib.colors import HexColor
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen.canvas import Canvas

HERE = Path(__file__).resolve().parent
PAPER = (600, 820)
META = re.compile(r"([A-Z]{2,4}-\d{3}) +/ +(\d{4}-\d\d-\d\d) +to +(\d{4}-\d\d-\d\d)")
COLOURS = ("#205850", "#255483", "#88462a", "#594471")
INK = "#242721"
MUTED = "#5f625d"


class Passage(TypedDict):
    text: str
    top: int
    bottom: int


def lines_for(text: str, width: int, face: str, size: float) -> list[str]:
    lines = []
    line = ""
    for word in text.split():
        trial = f"{line} {word}".strip()
        if stringWidth(trial, face, size) > width:
            lines.append(line)
            line = word
        else:
            line = trial
    if line:
        lines.append(line)
    return lines


def typeset(source: Path) -> bytes:
    header, *chapters = source.read_text(encoding="utf-8").strip().split("\n## ")
    title, identity = header.strip().splitlines()
    title = title.removeprefix("# ")
    meta = META.fullmatch(identity)
    if not meta or not chapters:
        raise ValueError(f"{source.name}: missing document identity or pages")
    accent = COLOURS[int(meta[1][-3:]) % len(COLOURS)]
    out = BytesIO()
    canvas = Canvas(out, pagesize=PAPER, invariant=True, pageCompression=1)
    canvas.setAuthor("Northstar Labs / Fictional staff library")
    canvas.setTitle(title + " / " + meta[1])

    def box(x: int, top: int, w: int, h: int, colour: str) -> None:
        canvas.setFillColor(HexColor(colour))
        canvas.rect(x, PAPER[1] - top - h, w, h, fill=1, stroke=0)

    def label(x: int, top: float, words: str, font: str, size: float, colour: str = INK) -> None:
        if not words.isascii() or stringWidth(words, font, size) > PAPER[0] - x - 34:
            raise ValueError(f"Check type in {source.name}: {words}")
        canvas.setFillColor(HexColor(colour))
        canvas.setFont(font, size)
        canvas.drawString(x, PAPER[1] - top, words)

    for page, chapter in enumerate(chapters, 1):
        heading, *blocks = chapter.strip().split("\n### ")
        if len(blocks) != 2:
            raise ValueError(f"{source.name} page {page}: expected two articles")
        box(0, 0, 600, 6, accent)
        label(40, 35, "NORTHSTAR   /   LABS", "Helvetica-Bold", 11, accent)
        label(278, 35, identity, "Courier-Bold", 10, accent)
        label(40, 77, title, "Helvetica-Bold", 24)
        label(40, 105, heading.strip(), "Helvetica", 15, accent)
        box(40, 123, 520, 1, accent)
        canvas.bookmarkPage(f"chapter-{page}")
        canvas.addOutlineEntry(heading.strip(), f"chapter-{page}")
        for slot, block in enumerate(blocks):
            name, *paras = [row.strip() for row in block.splitlines() if row.strip()]
            assert 2 <= len(paras) <= 5, name
            assert paras[0].startswith("> "), name
            offset = 136 + 314 * slot
            label(40, offset + 22, f"{page}.{slot + 1}", "Courier-Bold", 11, accent)
            label(79, offset + 22, name, "Helvetica-Bold", 16)
            y = offset + 36
            for i, para in enumerate(paras):
                quote = i == 0
                face = "Helvetica-Bold" if quote else "Helvetica"
                size = 12.5
                rows = lines_for(para.removeprefix("> "), 484 if quote else 518, face, size)
                if quote:
                    box(40, y, 520, 18 * len(rows) + 18, "#fcf2d6")
                    box(40, y, 3, 18 * len(rows) + 18, accent)
                    y += 7
                for row in rows:
                    label(56 if quote else 40, y + 13, row, face, size)
                    y += 18
                y += 22 if quote else 10
            if y > offset + 312:
                raise ValueError(f"{source.name} p{page} {name} overruns by {y - offset - 312}")
        box(40, 773, 520, 1, "#cbc7bd")
        label(40, 796, "STAFF REFERENCE   /   Fictional policy collection", "Helvetica", 10, MUTED)
        label(475, 796, f"{page:02} / {len(chapters):02}", "Courier-Bold", 11, accent)
        canvas.showPage()
    canvas.save()
    return out.getvalue()


def extract(pdf: bytes) -> dict[str, object]:
    """Read the printed labels and group actual PDF baselines into paragraphs.

    Each issue uses a single column. A gold box marks a binding clause. Keep
    narrative, captions and rules in separate passages for ranking and citation.
    """
    reader = PdfReader(BytesIO(pdf), strict=True)
    identity = title = ""
    articles = []
    for page_no, page in enumerate(reader.pages, 1):
        rows: list[tuple[int, int, str]] = []

        def collect(
            text: str,
            _ctm: object,
            tm: list[float],
            _font: object,
            _size: float,
            *,
            target: list[tuple[int, int, str]] = rows,
        ) -> None:
            if text.strip():
                target.append((round(820 - tm[5]), round(tm[4]), text.strip()))

        page.extract_text(visitor_text=collect)
        rows.sort()
        if len(rows) < 12 or rows[0][2] != "NORTHSTAR   /   LABS":
            raise ValueError(f"Unexpected manual layout on page {page_no}")
        if page_no == 1:
            identity, title = rows[1][2], rows[2][2]
        if (identity, title) != (rows[1][2], rows[2][2]):
            raise ValueError("Mixed document editions")
        for slot in (0, 1):
            top = 136 + slot * 314
            number, name, *body = (row for row in rows if top <= row[0] < top + 314)
            if number[2] != f"{page_no}.{slot + 1}" or not body:
                raise ValueError("Invalid section order")
            passages: list[Passage] = []
            previous = -1
            for y, x, text in body:
                if y - previous > 20:
                    passages.append({"top": y - 12, "bottom": y + 4, "text": text})
                else:
                    passages[-1]["text"] += " " + text
                    passages[-1]["bottom"] = y + 4
                if x != (56 if len(passages) == 1 else 40):
                    raise ValueError("Unrecognised clause or paragraph")
                previous = y
            articles.append(
                {
                    "page": page_no,
                    "section": number[2],
                    "name": name[2],
                    "chapter": rows[3][2],
                    "passages": passages,
                }
            )
    meta = META.fullmatch(identity)
    if not meta or date.fromisoformat(meta[2]) > date.fromisoformat(meta[3]):
        raise ValueError("Missing or invalid edition window")
    return {
        "code": meta[1],
        "title": title,
        "from": meta[2],
        "until": meta[3],
        "sha256": hashlib.sha256(pdf).hexdigest(),
        "pages": len(reader.pages),
        "articles": articles,
    }


def index(directory: Path) -> bytes:
    books = []
    for path in sorted(directory.glob("*.pdf")):
        if not re.fullmatch(r"[a-z0-9-]+\.pdf", path.name):
            raise ValueError(path.name)
        books.append({"file": path.name, **extract(path.read_bytes())})
    if not books:
        raise ValueError("Empty library")
    return (json.dumps(books, indent=2, ensure_ascii=False) + "\n").encode()


def publish(directory: Path, source: Path = HERE / "source") -> None:
    directory.mkdir(exist_ok=True, parents=True)
    for path in sorted(source.glob("*.md")):
        (directory / (path.stem + ".pdf")).write_bytes(typeset(path))
    (directory / "index.json").write_bytes(index(directory))


def main() -> None:
    args = argparse.ArgumentParser(description=__doc__)
    mode = args.add_mutually_exclusive_group()
    mode.add_argument(
        "--build",
        nargs=2,
        type=Path,
        metavar=("SOURCE", "TARGET"),
        help="publish a separate collection into a new directory",
    )
    mode.add_argument("--check", action="store_true", help="rebuild and compare with Git")
    mode.add_argument("--index-only", type=Path, help="reindex a directory of formatted issues")
    opt = args.parse_args()
    directory = HERE / "editions"
    if opt.build:
        source, target = opt.build
        if not source.is_dir():
            args.error("A folder of formatted Markdown files is required")
        target.mkdir(parents=True, exist_ok=False)
        publish(target, source)
        return
    if opt.index_only:
        (opt.index_only / "index.json").write_bytes(index(opt.index_only))
        return
    if opt.check:
        with TemporaryDirectory() as work:
            fresh = Path(work)
            publish(fresh)
            files = sorted(p.name for p in fresh.iterdir())
            if files != sorted(p.name for p in directory.iterdir()):
                raise ValueError("Unexpected or missing output in editions")
            for name in files:
                if (directory / name).read_bytes() != (fresh / name).read_bytes():
                    raise ValueError(f"Stale publication: {name}")
    else:
        publish(directory)
    books = json.loads((directory / "index.json").read_bytes())
    print(len(books), "PDFs,", sum(book["pages"] for book in books), "pages")


if __name__ == "__main__":
    main()
