"""Parse the shipped files directly to check evaluations independently of the database."""

from uuid import uuid5

from citevault.adapters.parsing import parse_public_source
from citevault.domain.evidence import Edition
from citevault.domain.policy import DocumentStatus
from citevault.domain.search import Document, PassageMatch
from citevault.seed import editions, source


def sources() -> dict[str, PassageMatch]:
    documents = editions()
    rows = {}
    for e in documents:
        current = max(item.version for item in documents if item.family == e.family)
        rows.update(edition_sources(e, source(e), active=current == e.version))
    return rows


def edition_sources(e: Edition, content: bytes, *, active: bool) -> dict[str, PassageMatch]:
    rows = {}
    material = parse_public_source(e.source_type, content)
    doc = Document(
        id=e.document_id,
        family=e.family,
        title=e.title,
        code=e.code,
        version=e.version,
        effective_from=e.effective_from,
        department=e.department,
        min_role=e.min_role,
        source_type=e.source_type,
        page_count=material.pages,
        file_sha256=e.sha256,
        status=DocumentStatus.ACTIVE if active else DocumentStatus.SUPERSEDED,
    )
    for section in material.sections:
        sid = uuid5(doc.id, section.path)
        for i, p in enumerate(section.passages):
            key = f"{e.family}/{e.version}/{section.path}/{i}"
            rows[key] = PassageMatch(
                document=doc,
                passage_id=uuid5(sid, str(i)),
                section_id=sid,
                section_path=section.path,
                heading=section.heading,
                kind=p.kind,
                content=p.content,
                ordinal=i,
                page=p.page,
                bounds=p.bounds,
            )
    return rows
