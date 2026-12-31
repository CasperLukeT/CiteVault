"""Read one document from stdin. Never open a path supplied by the uploader."""

import contextlib
import sys


def limit_resources(large: bool) -> None:
    if sys.platform == "linux":
        import resource

        limit = (6 if large else 1) * 1024**3
        _, hard = resource.getrlimit(resource.RLIMIT_AS)
        if hard != resource.RLIM_INFINITY:
            limit = min(limit, hard)
        resource.setrlimit(resource.RLIMIT_AS, (limit, limit))
        resource.setrlimit(resource.RLIMIT_CORE, (0, 0))


def main(operation: str, source_type: str) -> bytes:
    limit_resources(operation == "docling")
    from pydantic import TypeAdapter

    from citevault.adapters.parsing.chunks import bounded
    from citevault.adapters.parsing.markdown import parse_markdown
    from citevault.adapters.parsing.preflight import inspect_document
    from citevault.domain.evidence import ParsedFile
    from citevault.domain.ingestion import MAX_BYTES
    from citevault.domain.policy import SourceType

    kind = SourceType(source_type)
    data = sys.stdin.buffer.read(MAX_BYTES + 1)
    pages = inspect_document(kind, data)
    if operation == "inspect":
        return str(pages).encode("ascii")
    if kind == SourceType.MARKDOWN:
        parsed = parse_markdown(data)
    elif operation == "docling":
        from citevault.adapters.parsing.layout import parse_layout

        parsed = parse_layout(data)
    else:
        from citevault.adapters.parsing.text_pdf import parse_text_pdf

        parsed = parse_text_pdf(data)
    if pages != parsed.pages:
        raise ValueError("Inconsistent page count")
    return TypeAdapter(ParsedFile).dump_json(bounded(parsed, kind))


if __name__ == "__main__":
    try:
        with contextlib.redirect_stdout(sys.stderr):
            output = main(*sys.argv[1:])
        if len(output) > 8 * 1024 * 1024:
            raise ValueError("Oversized parser output")
        sys.stdout.buffer.write(output)
    except Exception:
        sys.exit(2)
