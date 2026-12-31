import hashlib
from pathlib import Path

import pytest

from citevault.site import audit

INPUTS = {
    "study.json": b"published study",
    "demo/source.pdf": b"verified source",
    "watch/walkthrough.mp4": b"verified video",
}
POLICY = b'<meta http-equiv="Content-Security-Policy" content="default-src ...">'
CHUNK = "_next/static/chunks/runtime.js"


@pytest.fixture
def site(tmp_path: Path) -> Path:
    for name, value in {
        "index.html": POLICY,
        "watch/index.html": POLICY.replace(b"...", b"media-src 'self';"),
        "404.html": POLICY,
        "404/index.html": POLICY,
        "_not-found/index.html": POLICY,
        CHUNK: b"bootstrap",
        **INPUTS,
    }.items():
        path = tmp_path / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(value)
    return tmp_path


def test_audit_hashes_the_exact_artifact(site: Path) -> None:
    hashes = audit(site, INPUTS, [])
    assert len(hashes) == 9
    assert hashes["demo/source.pdf"] == hashlib.sha256(b"verified source").hexdigest()


def test_require_same_origin_video_and_matching_recording(site: Path) -> None:
    recording = site / "watch/walkthrough.mp4"
    recording.write_bytes(b"stale video")
    with pytest.raises(ValueError, match="differs"):
        audit(site, INPUTS, [])
    recording.write_bytes(INPUTS["watch/walkthrough.mp4"])
    (site / "watch/index.html").write_bytes(POLICY)
    with pytest.raises(ValueError, match="media"):
        audit(site, INPUTS, [])


@pytest.mark.parametrize(
    "filename", ["other.pdf", ".env", "demo/private.md", "demo/somebody.json", CHUNK + ".map"]
)
def test_audit_refuses_unexpected_files_and_keeps_them_for_inspection(
    site: Path, filename: str
) -> None:
    path = site / filename
    path.write_bytes(b"unexpected")
    with pytest.raises(ValueError, match="Unexpected public"):
        audit(site, INPUTS, [])
    assert path.is_file()


def test_audit_never_echoes_a_key(site: Path) -> None:
    marker = b"local-test-canary"
    (site / CHUNK).write_bytes(b"start" + marker + b"end")
    with pytest.raises(ValueError, match="credential") as caught:
        audit(site, INPUTS, [marker])
    assert marker.decode() not in str(caught.value)


def test_require_matching_study_and_source_and_policy(site: Path) -> None:
    (site / "study.json").write_bytes(b"stale")
    with pytest.raises(ValueError, match="differs"):
        audit(site, INPUTS, [])
    (site / "study.json").write_bytes(INPUTS["study.json"])
    (site / "index.html").write_bytes(b"unrestricted")
    with pytest.raises(ValueError, match="security policy"):
        audit(site, INPUTS, [])
    (site / "index.html").write_bytes(POLICY)
    (site / "demo/source.pdf").unlink()
    with pytest.raises(ValueError, match="missing"):
        audit(site, INPUTS, [])
