"""Build the fictional handbook in a stable order with reproducible PDF metadata."""

import hashlib
import io
import json
from datetime import date
from pathlib import Path

from pydantic import BaseModel, ConfigDict
from reportlab.lib.colors import HexColor
from reportlab.pdfbase.pdfmetrics import stringWidth
from reportlab.pdfgen.canvas import Canvas

from citevault.domain.policy import Department, Persona, SourceType


class Section(BaseModel):
    model_config = ConfigDict(extra="forbid")
    heading: str
    paragraphs: list[str]
    table: list[tuple[str, str, str]] | None = None


class Page(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str
    intro: str
    sections: list[Section]
    rotated: bool = False


class Edition(BaseModel):
    model_config = ConfigDict(extra="forbid")
    family: str
    version: int
    code: str
    department: Department
    min_role: Persona
    title: str
    effective_from: date
    format: SourceType = SourceType.PDF
    pages: list[Page]


BASE = Path(__file__).resolve().parent
WIDTH, HEIGHT, MARGIN = 560, 720, 46
RIGHT = WIDTH - MARGIN
INK = HexColor("#162E29")
MUTED = HexColor("#50615F")
LINE = HexColor("#CDD7D0")
LEAF = HexColor("#1B6B52")
WASH = HexColor("#E9F1EC")
BODY = HexColor("#283633")


def brand(canvas: Canvas) -> None:
    canvas.saveState()
    canvas.translate(MARGIN + 11, HEIGHT - 46)
    canvas.setFillColor(LEAF)
    for _ in range(4):
        path = canvas.beginPath()
        path.moveTo(0, 12)
        path.lineTo(3, 3)
        path.lineTo(0, 0)
        path.lineTo(-3, 3)
        path.close()
        canvas.drawPath(path, fill=1, stroke=0)
        canvas.rotate(90)
    canvas.restoreState()
    canvas.setFillColor(INK)
    canvas.setFont("Helvetica-Bold", 13)
    canvas.drawString(MARGIN + 30, HEIGHT - 51, "Northstar Labs")


def frame(canvas: Canvas, edition: Edition, number: int) -> None:
    brand(canvas)
    canvas.setStrokeColor(LINE)
    canvas.setLineWidth(0.65)
    canvas.line(MARGIN, HEIGHT - 72, RIGHT, HEIGHT - 72)
    canvas.line(MARGIN, 55, RIGHT, 55)
    canvas.setFont("Helvetica-Bold", 9)
    canvas.setFillColor(MUTED)
    canvas.drawRightString(RIGHT, HEIGHT - 43, edition.title)
    canvas.setFont("Courier", 9)
    canvas.drawRightString(RIGHT, HEIGHT - 56, f"{edition.code}   /   v{edition.version}")
    canvas.setFont("Helvetica", 9)
    label = {
        Persona.EMPLOYEE: "All employees",
        Persona.MANAGER: "Managers",
        Persona.HR_SECURITY: "HR and Security",
    }[edition.min_role]
    canvas.drawString(MARGIN, 34, f"{label}     /     Effective {edition.effective_from:%d %b %Y}")
    canvas.setFont("Courier", 9)
    canvas.drawRightString(RIGHT, 34, f"{number:02}  /  {len(edition.pages):02}")


def paragraph(canvas: Canvas, content: str, y: float, *, intro: bool = False) -> float:
    size = 12 if intro else 11
    leading = 18 if intro else 16
    canvas.setFillColor(MUTED if intro else BODY)
    canvas.setFont("Helvetica", size)
    line = ""
    for word in content.split():
        trial = f"{line} {word}".lstrip()
        if stringWidth(trial, "Helvetica", size) > RIGHT - MARGIN:
            canvas.drawString(MARGIN, y, line)
            y -= leading
            line = word
        else:
            line = trial
    canvas.drawString(MARGIN, y, line)
    return y - leading - 8


def grid(canvas: Canvas, rows: list[tuple[str, str, str]], y: float) -> float:
    top = y + 4
    cols = (MARGIN, 256, 374, RIGHT)
    height = 32
    canvas.setFillColor(WASH)
    canvas.rect(MARGIN, top - height, RIGHT - MARGIN, height, stroke=0, fill=1)
    canvas.setStrokeColor(LINE)
    canvas.setLineWidth(0.6)
    for x in cols:
        canvas.line(x, top, x, top - len(rows) * height)
    for index, row in enumerate(rows):
        canvas.line(MARGIN, top, RIGHT, top)
        for column, cell in enumerate(row):
            font = "Helvetica-Bold" if index == 0 or column == 1 else "Helvetica"
            size = 10 if index == 0 else 10.5
            if stringWidth(cell, font, size) > cols[column + 1] - cols[column] - 18:
                raise ValueError(f"Table cell exceeds column width: {cell}")
            canvas.setFillColor(LEAF if index == 0 else INK)
            canvas.setFont(font, size)
            canvas.drawString(cols[column] + 10, top - 20, cell)
        top -= height
    canvas.line(MARGIN, top, RIGHT, top)
    return top - 24


def render(edition: Edition) -> bytes:
    stream = io.BytesIO()
    canvas = Canvas(
        stream, pagesize=(WIDTH, HEIGHT), invariant=True, pageCompression=True, lang="en"
    )
    canvas.setTitle(f"{edition.title} v{edition.version}")
    canvas.setAuthor("Northstar Labs")
    canvas.setCreator("Northstar Labs / Policy library")
    canvas.setSubject("Fictional policy for the CiteVault demonstration")
    for number, page in enumerate(edition.pages, 1):
        canvas.setPageRotation(90 if page.rotated else 0)
        if page.rotated:
            # /Rotate affects the viewport. Keep the table readable after rotation.
            canvas.translate(HEIGHT, 0)
            canvas.rotate(90)
        frame(canvas, edition, number)
        canvas.setFillColor(LEAF)
        canvas.setFont("Courier-Bold", 10)
        canvas.drawString(MARGIN, HEIGHT - 106, f"{edition.department.upper()}    /    {number:02}")
        canvas.setFillColor(INK)
        canvas.setFont("Times-Bold", 27)
        if stringWidth(page.title, "Times-Bold", 27) > RIGHT - MARGIN:
            raise ValueError(f"Page title is too long: {page.title}")
        canvas.drawString(MARGIN, HEIGHT - 141, page.title)
        y = paragraph(canvas, page.intro, HEIGHT - 167, intro=True)
        for index, section in enumerate(page.sections, 1):
            y -= 18
            canvas.setFillColor(INK)
            canvas.setFont("Helvetica-Bold", 13)
            canvas.drawString(MARGIN, y, f"{number}.{index}   {section.heading}")
            y -= 23
            for content in section.paragraphs:
                y = paragraph(canvas, content, y)
            if section.table:
                y = grid(canvas, section.table, y)
        if y < 54:
            raise ValueError(f"Page overflow: {edition.code} p.{number}, y = {y}")
        canvas.showPage()
    canvas.save()
    return stream.getvalue()


def markdown(edition: Edition) -> bytes:
    parts = [
        f"# {edition.title}",
        f"{edition.code} / v{edition.version} / Effective {edition.effective_from.isoformat()}",
    ]
    for page in edition.pages:
        parts.extend((f"## {page.title}", page.intro))
        for section in page.sections:
            if section.table or page.rotated:
                raise ValueError("Tables and rotation are only supported in PDF fixtures")
            parts.extend((f"### {section.heading}", *section.paragraphs))
    return ("\n\n".join(parts) + "\n").encode("utf-8")


def build() -> None:
    documents = BASE / "docs"
    documents.mkdir(exist_ok=True)
    manifest = []
    for path in sorted((BASE / "handbook").glob("*.json")):
        edition = Edition.model_validate_json(path.read_bytes())
        is_pdf = edition.format == SourceType.PDF
        suffix = "pdf" if is_pdf else "md"
        name = f"{edition.family}-v{edition.version}.{suffix}"
        payload = render(edition) if is_pdf else markdown(edition)
        (documents / name).write_bytes(payload)
        manifest.append(
            {
                **edition.model_dump(mode="json", exclude={"pages", "format"}),
                "file": name,
                "sha256": hashlib.sha256(payload).hexdigest(),
            }
        )
    (BASE / "manifest.json").write_text(
        json.dumps(manifest, indent=2) + "\n", encoding="utf-8", newline="\n"
    )


if __name__ == "__main__":
    build()
