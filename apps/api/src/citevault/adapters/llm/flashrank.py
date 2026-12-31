"""Local cross-encoder. Fetch and verify the model only during explicit setup."""

import argparse
import hashlib
import io
import os
import threading
import zipfile
from collections.abc import Sequence
from pathlib import Path
from urllib.request import urlopen
from uuid import UUID

from flashrank import Ranker, RerankRequest

from citevault.core.config import ROOT
from citevault.domain.search import PassageMatch

MODEL = "ms-marco-MiniLM-L-12-v2"
REVISION = "858a1ac046a05663a35367eac852d7f76feeefdd"
DIGEST = "bdd3772b651ffc34f70e414049285bb55ccc6d1b8e29d0640f836d44f70ec77a"
URL = f"https://huggingface.co/prithivida/flashrank/resolve/{REVISION}/{MODEL}.zip"
CACHE = Path(os.environ.get("CITEVAULT_MODEL_DIR", ROOT / ".models"))
FILES = (
    "config.json",
    "special_tokens_map.json",
    "tokenizer.json",
    "tokenizer_config.json",
    "flashrank-MiniLM-L-12-v2_Q.onnx",
)


def prepare(archive: bytes, cache: Path = CACHE) -> None:
    if hashlib.sha256(archive).hexdigest() != DIGEST:
        raise ValueError("Unexpected FlashRank archive digest")
    directory = cache / MODEL
    directory.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(io.BytesIO(archive)) as bundle:
        for name in FILES:
            (directory / name).write_bytes(bundle.read(f"{MODEL}/{name}"))
    (directory / "revision").write_text(REVISION, encoding="utf-8")


def installed(cache: Path = CACHE) -> bool:
    path = cache / MODEL
    return (
        (path / "revision").is_file()
        and (path / "revision").read_text(encoding="utf-8") == REVISION
        and all((path / name).is_file() for name in FILES)
    )


class LocalReranker:
    def __init__(self, cache: Path = CACHE) -> None:
        if not installed(cache):
            raise FileNotFoundError("Run make models to install the pinned local reranker")
        self.ranker = Ranker(
            model_name=MODEL, cache_dir=str(cache), max_length=256, log_level="WARNING"
        )
        self.lock = threading.Lock()

    def score(self, question: str, hits: Sequence[PassageMatch]) -> dict[UUID, float]:
        if not hits:
            return {}
        passages = [
            {
                "id": str(hit.passage_id),
                "text": f"{hit.document.code} / {hit.document.title} / {hit.heading}\n{hit.content}",
            }
            for hit in hits
        ]
        request = RerankRequest(query=question, passages=passages)
        with self.lock:
            rows = self.ranker.rerank(request)
        scores = {UUID(row["id"]): float(row["score"]) for row in rows}
        if set(scores) != {hit.passage_id for hit in hits} or not all(
            0 <= s <= 1 for s in scores.values()
        ):
            raise ValueError("Incomplete or invalid reranker output")
        return scores


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--archive", type=Path, help="Use a local copy of the pinned zip archive")
    args = parser.parse_args()
    if not installed():
        if args.archive:
            prepare(args.archive.read_bytes())
        else:
            with urlopen(URL, timeout=90) as response:
                prepare(response.read(24_000_000))
    print(f"{MODEL} ready ({REVISION[:12]})")


if __name__ == "__main__":
    main()
