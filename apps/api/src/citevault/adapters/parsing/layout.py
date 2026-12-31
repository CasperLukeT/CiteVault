"""Docling adapter for local, born-digital PDFs. Imported only in the worker subprocess."""

import io
from dataclasses import dataclass

import pypdfium2 as pdfium
from docling.datamodel.accelerator_options import AcceleratorDevice, AcceleratorOptions
from docling.datamodel.base_models import ConversionStatus, DocumentStream, InputFormat
from docling.datamodel.pipeline_options import PdfPipelineOptions
from docling.document_converter import DocumentConverter, PdfFormatOption
from docling_core.types.doc import BoundingBox, DocItemLabel, TableItem, TextItem

from citevault.adapters.parsing.handbook import pdf_bounds
from citevault.domain.evidence import Bounds, ParsedFile, Passage, Section
from citevault.domain.ingestion import MAX_BYTES, MAX_PAGES, InvalidUpload
from citevault.worker.models import ARTIFACTS


@dataclass(frozen=True)
class Geometry:
    width: float
    height: float
    rotation: int
    left: float
    bottom: float

    def original(self, box: BoundingBox) -> Bounds:
        # Docling uses top-left for table cells and bottom-left for text provenance.
        upright = box.to_top_left_origin(page_height=self.height)
        left, top, right, bottom = upright.l, upright.t, upright.r, upright.b
        if left < -1 or top < -1 or right > self.width + 1 or bottom > self.height + 1:
            raise InvalidUpload("A source location is outside the visible page.")
        view = (max(0.0, left), max(0.0, top), min(self.width, right), min(self.height, bottom))
        x0, y0, x1, y1 = pdf_bounds(view, self.width, self.height, self.rotation)
        return x0 + self.left, y0 + self.bottom, x1 + self.left, y1 + self.bottom


def _geometry(content: bytes) -> dict[int, Geometry]:
    pages: dict[int, Geometry] = {}
    with pdfium.PdfDocument(content) as source:
        for i, page in enumerate(source, 1):
            try:
                left, bottom, _, _ = page.get_bbox()
                width, height = page.get_size()
                pages[i] = Geometry(width, height, page.get_rotation(), left, bottom)
            finally:
                page.close()
    return pages


def _rows(table: TableItem, page: int, geometry: Geometry) -> list[Passage]:
    grid = table.data.grid
    if len(grid) < 2 or len(grid[0]) < 2:
        raise InvalidUpload("Table needs a header row and a data row.")
    header, *body = grid
    names = [" ".join(cell.text.split()) for cell in header]
    if not all(names) or len(set(names)) != len(names):
        raise InvalidUpload("Each column must have its own header.")
    result = []
    for row in body:
        boxes: list[Bounds] = []
        values: list[str] = []
        for name, cell in zip(names, row, strict=True):
            if (
                cell.bbox is None
                or cell.row_span != 1
                or cell.col_span != 1
                or not cell.text.strip()
            ):
                raise InvalidUpload("Only rectangular tables with populated cells are supported.")
            boxes.append(geometry.original(cell.bbox))
            values.append(name + ": " + " ".join(cell.text.split()))
        bounds = (
            min(b[0] for b in boxes),
            min(b[1] for b in boxes),
            max(b[2] for b in boxes),
            max(b[3] for b in boxes),
        )
        result.append(Passage("table_row", " | ".join(values), page, bounds))
    return result


def parse_layout(content: bytes) -> ParsedFile:
    pages = _geometry(content)
    options = PdfPipelineOptions(
        artifacts_path=ARTIFACTS,
        do_ocr=False,
        do_table_structure=True,
        allow_external_plugins=False,
        enable_remote_services=False,
        do_code_enrichment=False,
        do_formula_enrichment=False,
        accelerator_options=AcceleratorOptions(device=AcceleratorDevice.CPU, num_threads=2),
    )
    converter = DocumentConverter(
        allowed_formats=[InputFormat.PDF],
        format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)},
    )
    converted = converter.convert(
        DocumentStream(name="source.pdf", stream=io.BytesIO(content)),
        max_num_pages=MAX_PAGES,
        max_file_size=MAX_BYTES,
    )
    if converted.status != ConversionStatus.SUCCESS:
        raise InvalidUpload("A complete page layout is required.")
    doc = converted.document
    for number, geometry in pages.items():
        size = doc.pages[number].size
        if abs(size.width - geometry.width) > 0.1 or abs(size.height - geometry.height) > 0.1:
            raise InvalidUpload("The PDF page frames do not agree.")

    result: list[Section] = []
    current = 0
    heading = ""
    part = 0
    lines: list[Passage] = []

    def flush() -> None:
        nonlocal part
        if lines:
            result.append(Section(f"{current}.{part}", heading, tuple(lines)))
            part += 1
            lines.clear()

    for item, _ in doc.iterate_items():
        if not isinstance(item, TextItem | TableItem):
            continue
        if not item.prov or (isinstance(item, TableItem) and len(item.prov) != 1):
            raise InvalidUpload("Each block must have a citable page.")
        for location in item.prov:
            page = location.page_no
            if page != current:
                flush()
                current, heading, part = page, f"Page {page}", 0
            if isinstance(item, TableItem):
                lines.extend(_rows(item, page, pages[page]))
                continue
            start, end = location.charspan
            line = (item.text if len(item.prov) == 1 else item.text[start:end]).strip()
            if not line:
                continue
            if item.label in {DocItemLabel.TITLE, DocItemLabel.SECTION_HEADER}:
                flush()
                heading = line
            else:
                lines.append(Passage("paragraph", line, page, pages[page].original(location.bbox)))
    flush()
    if {p.page for section in result for p in section.passages} != set(pages):
        raise InvalidUpload("Expected readable text on each page.")
    return ParsedFile(len(pages), tuple(result))
