"""Exercise setup on disposable files without opening a developer's environment."""

import os
import shutil
import stat
import subprocess
import sys
from pathlib import Path

import pytest

from citevault.core.config import ROOT


def configure(tmp_path: Path) -> dict[str, str]:
    script = tmp_path / "scripts" / "configure.py"
    script.parent.mkdir(exist_ok=True)
    shutil.copyfile(ROOT / "scripts" / "configure.py", script)
    shutil.copyfile(ROOT / ".env.example", tmp_path / ".env.example")
    result = subprocess.run(
        [sys.executable, "-I", str(script)],
        check=True,
        capture_output=True,
        text=True,
        cwd=tmp_path,
        timeout=10,
    )
    path = tmp_path / ".env"
    fields = dict(
        line.split("=", 1)
        for line in path.read_text(encoding="utf-8").splitlines()
        if "=" in line and not line.startswith("#")
    )
    for name, value in fields.items():
        if value and name.endswith(("_PASSWORD", "_SECRET", "_API_KEY")):
            assert value not in result.stdout + result.stderr
    return fields


def test_new_environment_uses_distinct_credentials_and_no_provider(tmp_path: Path) -> None:
    fields = configure(tmp_path)
    passwords = [value for key, value in fields.items() if key.endswith(("_PASSWORD", "_SECRET"))]
    assert len(set(passwords)) == len(passwords) == 7
    assert all(len(value) >= 32 for value in passwords)
    assert fields["CITEVAULT_GEMINI_API_KEY"] == ""
    assert fields["CITEVAULT_ENABLE_LIVE"] == fields["CITEVAULT_WORKER_EMBEDDINGS"] == "false"
    if os.name == "posix":
        assert stat.S_IMODE((tmp_path / ".env").stat().st_mode) & 0o077 == 0
    assert configure(tmp_path) == fields


def test_plain_copy_of_example_can_start_and_stays_private(tmp_path: Path) -> None:
    path = tmp_path / ".env"
    shutil.copyfile(ROOT / ".env.example", path)
    fields = configure(tmp_path)
    secrets = [value for key, value in fields.items() if key.endswith(("_PASSWORD", "_SECRET"))]
    assert len(set(secrets)) == 7 and all(len(secret) == 64 for secret in secrets)
    assert not fields["CITEVAULT_GEMINI_API_KEY"]
    if os.name == "posix":
        assert stat.S_IMODE(path.stat().st_mode) & 0o077 == 0
    assert configure(tmp_path) == fields


@pytest.mark.skipif(os.name != "posix", reason="The packaged setup runs under Linux or WSL")
def test_linked_environment_is_never_modified(tmp_path: Path) -> None:
    linked = tmp_path / "external"
    linked.write_text("CITEVAULT_ALLOW_UPLOAD=false\n", encoding="utf-8")
    (tmp_path / ".env").symlink_to(linked)
    assert configure(tmp_path) == {"CITEVAULT_ALLOW_UPLOAD": "false"}
    assert linked.read_text(encoding="utf-8") == "CITEVAULT_ALLOW_UPLOAD=false\n"


def test_upgrade_preserves_existing_credentials_and_preferences(tmp_path: Path) -> None:
    original = "CITEVAULT_APP_PASSWORD=fixture-reader-only\nCITEVAULT_ALLOW_UPLOAD=false"
    path = tmp_path / ".env"
    path.write_text(original, encoding="utf-8")
    fields = configure(tmp_path)
    assert path.read_text(encoding="utf-8").startswith(original + "\n")
    assert fields["CITEVAULT_ALLOW_UPLOAD"] == "false"
    assert fields["CITEVAULT_APP_PASSWORD"] == "fixture-reader-only"
    assert len(fields["CITEVAULT_INTAKE_PASSWORD"]) == 64
    assert len(fields["CITEVAULT_AUDIT_PASSWORD"]) == 64
    assert configure(tmp_path) == fields
