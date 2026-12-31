import asyncio
import json
from pathlib import Path

import pytest
from conftest import Databases

from citevault.domain.policy import Persona
from citevault.export import export_replays
from citevault.seed import editions

pytestmark = pytest.mark.integration


def files_in(directory: Path) -> set[str]:
    return {entry.name for entry in directory.iterdir()}


async def test_public_replay_is_complete_reproducible_and_scoped(
    databases: Databases, tmp_path: Path
) -> None:
    await export_replays(databases.reader, tmp_path)
    employee = (tmp_path / "employee.json").read_bytes()
    for role in Persona:
        body = (tmp_path / f"{role}.json").read_bytes()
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
