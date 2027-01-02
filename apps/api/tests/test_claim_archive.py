"""Audit what the reader will see, including paragraphs outside the rule boxes."""

import json
from pathlib import Path

import pytest

from citevault.core.config import ROOT
from citevault.site import claim_files


def test_every_paragraph_round_trips_from_manuscript_through_pdf() -> None:
    originals = claim_files(ROOT)
    books = json.loads(originals["claims/index.json"])
    assert len(books) == 24
    for book in books:
        name = Path(book["file"]).with_suffix(".md")
        source = (ROOT / "data/claims/source" / name).read_text(encoding="utf-8")
        title, identity, *lines = source.splitlines()
        assert title == "# " + book["title"]
        assert identity == f"{book['code']} / {book['from']} to {book['until']}"
        expected = [s.removeprefix("> ") for s in lines if s and not s.startswith("#")]
        actual = []
        for article in book["articles"]:
            for para in article["passages"]:
                assert 0 < para["top"] < para["bottom"] < 820
                actual.append(para["text"])
        assert expected == actual, name


@pytest.mark.parametrize("filename", ["issue.pdf", "../outside.pdf", "foo.txt"])
def test_claim_audit_rejects_unindexed_edits_and_unsafe_paths(
    filename: str, tmp_path: Path
) -> None:
    folder = tmp_path / "data/claims/editions"
    folder.mkdir(parents=True)
    (folder / "issue.pdf").write_bytes(b"edited PDF")
    (folder / "index.json").write_text(json.dumps([{"file": filename, "sha256": "0" * 64}]))
    with pytest.raises(ValueError):
        claim_files(tmp_path)
