"""Score original provider calls offline. No database or keys required."""

import json

from citevault.evaluation.dataset import EVAL
from citevault.evaluation.release import build
from citevault.evaluation.summary import latest


def main() -> None:
    summary, study = build()
    if summary != latest() or study != json.loads((EVAL / "study.json").read_bytes()):
        raise SystemExit("Published answer study is stale. Review inputs and regenerate the study.")
    print(summary.model_dump_json(include={"total", "answerable", "generation"}, indent=2))
    print("Allow one rewrite")
    print(summary.retry.model_dump_json(exclude={"trials"}, indent=2))


if __name__ == "__main__":
    main()
