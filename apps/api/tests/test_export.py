import asyncio
import json
from pathlib import Path

import pytest
from conftest import Databases

from citevault.domain.events import Inspection
from citevault.domain.policy import Persona
from citevault.export import export_replays
from citevault.seed import editions

pytestmark = pytest.mark.integration


def files_in(directory: Path) -> set[str]:
    return {entry.name for entry in directory.iterdir()}


def assert_purchase_evidence(inspection: Inspection) -> None:
    """Section expansion adds the date rule missing from both ranked rows."""
    assert len(inspection.result.evidence) == 2
    for item, branch in zip(inspection.result.evidence, inspection.trace.ranking, strict=True):
        row = item.source
        assert row.document.version == branch.version
        matches = [p for p in branch.passages if p.source.section_id == row.section_id]
        direct = [p for p in matches if p.selected == "direct"]
        assert [p.source.passage_id for p in direct] == [row.passage_id]
        rules = [
            p
            for p in matches
            if p.selected == "sibling" and p.source.content.startswith("Use the purchase date")
        ]
        assert len(rules) == 1
        rule = rules[0].source
        assert rule.document == row.document
        assert rule.page == row.page == 2
        assert rule.bounds is not None and rule.bounds != row.bounds
        if branch.version == 2 and inspection.trace.persona == Persona.EMPLOYEE:
            # The README and the walkthrough show these exact X-Ray positions.
            assert (direct[0].rrf_rank, direct[0].rerank_rank) == (1, 1)
            assert (rules[0].rrf_rank, rules[0].rerank_rank) == (10, 2)


async def test_public_replay_is_complete_reproducible_and_scoped(
    databases: Databases, tmp_path: Path
) -> None:
    await export_replays(databases.reader, tmp_path)
    employee = (tmp_path / "employee.json").read_bytes()
    for role in Persona:
        body = (tmp_path / f"{role}.json").read_bytes()
        comparison = json.loads(body)["scenarios"]["compare"]
        replay = json.loads(body)["scenarios"]
        assert replay["filing"]["review"]["evidence_rule"] == "matched_deadlines"
        assert replay["filing"]["review"]["response"] is None
        assert replay["filing-partial"]["review"]["evidence_rule"] is None
        assert replay["filing-partial"]["result"]["status"] == "abstained"
        comparison.pop("request")
        assert_purchase_evidence(Inspection.model_validate(comparison))
        assert (b"Juniper" in body) == (role == Persona.HR_SECURITY)
        for doc in editions():
            visible = role.permits(doc.min_role)
            for value in (str(doc.document_id), doc.title, doc.code, doc.sha256):
                assert (value.encode() in body) == visible
    queries = json.loads(employee)["scenarios"]
    assert queries["compare"]["result"]["difference"]["percent"] == "-40.0"
    assert queries["compare-partial"]["result"]["difference"] is None
    assert queries["unknown"]["result"]["status"] == "abstained"
    assert await asyncio.to_thread(files_in, tmp_path) == {
        "employee.json",
        "manager.json",
        "hr_security.json",
        *(f"{e.document_id}.{e.source_type.suffix}" for e in editions()),
    }
    await export_replays(databases.reader, tmp_path)
    assert (tmp_path / "employee.json").read_bytes() == employee


async def test_replay_rejects_stray_files_without_deleting_them(
    databases: Databases, tmp_path: Path
) -> None:
    old = tmp_path / "stray.pdf"
    old.write_bytes(b"other document")
    with pytest.raises(ValueError, match="Unexpected files"):
        await export_replays(databases.reader, tmp_path)
    assert await asyncio.to_thread(files_in, tmp_path) == {old.name}
