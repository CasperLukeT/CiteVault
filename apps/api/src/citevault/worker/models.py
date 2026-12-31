"""Install just the CPU layout and table weights during explicit worker setup."""

import hashlib
import os
import tempfile
from dataclasses import dataclass
from pathlib import Path
from urllib.request import urlopen

from citevault.core.config import ROOT

ARTIFACTS = Path(os.environ.get("CITEVAULT_MODEL_DIR", ROOT / ".models")) / "docling"


@dataclass(frozen=True)
class Artifact:
    project: str
    revision: str
    filename: str
    size: int
    digest: str

    def path(self, root: Path) -> Path:
        return root / ("docling-project--" + self.project) / self.filename

    def ready(self, root: Path) -> bool:
        target = self.path(root)
        if not target.is_file() or target.stat().st_size != self.size:
            return False
        with target.open("rb") as file:
            return hashlib.file_digest(file, "sha256").hexdigest() == self.digest

    def fetch(self, root: Path) -> None:
        if self.ready(root):
            return
        target = self.path(root)
        target.parent.mkdir(parents=True, exist_ok=True)
        url = f"https://huggingface.co/docling-project/{self.project}/resolve/{self.revision}/{self.filename}"
        with tempfile.TemporaryDirectory(dir=target.parent) as temp:
            path = Path(temp) / "download"
            remaining = self.size
            hasher = hashlib.sha256()
            with urlopen(url, timeout=120) as response, path.open("wb") as file:
                while data := response.read(min(remaining + 1, 1024 * 1024)):
                    remaining -= len(data)
                    if remaining < 0:
                        raise ValueError(f"Oversized artifact for {self.filename}")
                    hasher.update(data)
                    file.write(data)
            if remaining or hasher.hexdigest() != self.digest:
                raise ValueError(f"Unexpected digest for {self.filename}")
            path.replace(target)


_LAYOUT = "8f39ad3c0b4c58e9c2d2c84a38465abf757272d8"
_TABLE = "fc0f2d45e2218ea24bce5045f58a389aed16dc23"
_FILES = (
    Artifact(
        "docling-layout-heron",
        _LAYOUT,
        "config.json",
        3268,
        "fdea30805ce2f5666b147fca941dcdd27ad468e27d6ed21902207d3da056a97d",
    ),
    Artifact(
        "docling-layout-heron",
        _LAYOUT,
        "preprocessor_config.json",
        444,
        "cd38cd59999e7a95d68e487fbe5132df3d4e5c32a0836add57e6126ba0c4eaf1",
    ),
    Artifact(
        "docling-layout-heron",
        _LAYOUT,
        "model.safetensors",
        171658996,
        "00333a43451945aaf89db8ca9c0a17e75d1537c17db60fdb91aa95f4c7929e0c",
    ),
    Artifact(
        "docling-models",
        _TABLE,
        "model_artifacts/tableformer/accurate/tm_config.json",
        7060,
        "984e122ceb8ccf84d84c9d2882f6f2302a44b4f1e577babd6289892c36f3cffd",
    ),
    Artifact(
        "docling-models",
        _TABLE,
        "model_artifacts/tableformer/accurate/tableformer_accurate.safetensors",
        212758388,
        "2a7d6c924b3cd12fb99a09280ca9c33a89c5d60b93253617d2e088c1a40374d9",
    ),
)


def installed(root: Path = ARTIFACTS) -> bool:
    return all(item.ready(root) for item in _FILES)


if __name__ == "__main__":
    for item in _FILES:
        item.fetch(ARTIFACTS)
        print(f"Verified {item.filename} ({item.revision[:12]})", flush=True)
