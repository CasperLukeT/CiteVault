"""Compare the deployed case study with this checkout using public HTTP reads only."""

import hashlib
import json
import re
import subprocess
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.request import Request, urlopen

from citevault.core.config import ROOT
from citevault.domain.policy import Persona
from citevault.seed import editions, source
from citevault.site import TOUR_ASSETS, claim_files

PAGES = "https://casperluket.github.io/CiteVault/"


def digest(blob: bytes) -> str:
    return hashlib.sha256(blob).hexdigest()


def read(name: str, commit: str) -> bytes:
    # Only request paths chosen by this script, independent of the remote inventory.
    url = PAGES + name + "?revision=" + commit
    request = Request(url, headers={"User-Agent": "CiteVault-release-check"})
    with urlopen(request, timeout=25) as response:
        if not response.url.startswith(PAGES):
            raise ValueError("Unexpected deployment URL.")
        body: bytes = response.read(12 * 1024 * 1024 + 1)
        if len(body) > 12 * 1024 * 1024:
            raise ValueError("Unexpected file size.")
        return body


def verify(commit: str, root: Path) -> None:
    if not re.fullmatch(r"[a-f0-9]{40}", commit):
        raise ValueError("Expected the Git commit of this checkout.")
    index = json.loads(read("build.json", commit))
    if index.get("commit") != commit:
        raise ValueError("Pages does not yet serve this commit. Check the deployment workflow.")
    originals = {
        f"demo/{e.document_id}.{e.source_type.suffix}": digest(source(e)) for e in editions()
    }
    originals["study.json"] = digest((root / "data/eval/study.json").read_bytes())
    originals["follow-up.json"] = digest((root / "data/eval/transfer/reader.json").read_bytes())
    originals["scale.json"] = digest((root / "data/eval/scale/reader.json").read_bytes())
    originals.update({name: digest(data) for name, data in claim_files(root).items()})
    for asset in TOUR_ASSETS:
        originals["watch/" + asset] = digest((root / "docs/walkthrough" / asset).read_bytes())
    files = [
        "index.html",
        "watch/index.html",
        *(f"demo/{p.value}.json" for p in Persona),
        *originals,
    ]

    def check(name: str) -> None:
        actual = digest(read(name, commit))
        if actual != index["sha256"].get(name):
            raise ValueError(f"{name} differs from the deployment inventory.")
        if name in originals and originals[name] != actual:
            raise ValueError(f"{name} differs from this checkout.")

    with ThreadPoolExecutor(max_workers=4) as executor:
        list(executor.map(check, files))
    print(f"Verified the published commit {commit[:12]} and {len(files)} deployment files.")


if __name__ == "__main__":
    head = subprocess.check_output(["git", "rev-parse", "HEAD"], cwd=ROOT, text=True).strip()
    verify(head, ROOT)
