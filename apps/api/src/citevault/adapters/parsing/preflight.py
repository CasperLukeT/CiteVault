"""Inspect document bytes before creating a draft. Run PDFium only in the child process."""

from math import isfinite

import pypdfium2 as pdfium

from citevault.adapters.parsing.chunks import plain_text
from citevault.domain.ingestion import MAX_BYTES, MAX_MARKDOWN, MAX_PAGES, InvalidUpload
from citevault.domain.policy import SourceType


def inspect_document(kind: SourceType, data: bytes) -> int:
    if not data or len(data) > MAX_BYTES:
        raise InvalidUpload("Empty or oversized document.")
    if kind == SourceType.MARKDOWN:
        if (
            len(data) > MAX_MARKDOWN
            or data.startswith(b"%PDF-")
            or not plain_text(data.decode("utf-8-sig"))
        ):
            raise InvalidUpload("Use plain UTF-8 Markdown.")
        return 1
    if not data.startswith(b"%PDF-") or b"%%EOF" not in data[-2048:]:
        raise InvalidUpload("Invalid PDF signature.")
    with pdfium.PdfDocument(data) as document:
        pages = len(document)
        if not 1 <= pages <= MAX_PAGES:
            raise InvalidUpload("Expected 1 to 40 PDF pages.")
        if (
            pdfium.raw.FPDF_GetSecurityHandlerRevision(document) != -1
            or document.count_attachments()
            or pdfium.raw.FPDFDoc_GetJavaScriptActionCount(document)
        ):
            raise InvalidUpload("Use a PDF without encryption, attachments or scripts.")
        for page in document:
            try:
                if any(not isfinite(n) or not 1 <= n <= 3000 for n in page.get_size()):
                    raise InvalidUpload("Unsupported PDF page size.")
            finally:
                page.close()
        return int(pages)
