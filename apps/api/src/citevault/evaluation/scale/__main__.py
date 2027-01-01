"""Recheck the recorded pgvector study, or measure new graphs on an isolated local database."""

import argparse
import asyncio
import json
from datetime import UTC, datetime

from citevault.adapters.db.vector_lab import K
from citevault.core.config import ROOT
from citevault.evaluation.scale.archive import DIRECTORY, load, reader, save
from citevault.evaluation.scale.measure import measure
from citevault.evaluation.scale.score import score
from citevault.evaluation.scale.workload import workload


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--measure",
        action="store_true",
        help="Measure in citevault_test and write a separate run under tmp/",
    )
    args = parser.parse_args()
    inputs = workload()
    if args.measure:
        trial = asyncio.run(measure(inputs))
        output = ROOT / "tmp/vector-study" / datetime.now(UTC).strftime("%Y%m%d-%H%M%S-%f")
    else:
        trial = load()
        output = DIRECTORY
    scores = score(trial, inputs)
    if args.measure:
        save(output, trial, scores)
        print(f"Fresh measurements in {output.relative_to(ROOT)}")
    if json.loads((output / "reader.json").read_bytes()) != reader(trial, scores):
        raise ValueError("Reader does not match the measured study")
    print(f"Role         Method               Index uses     Recall@{K}   Short   p50 ms   p95 ms")
    for s in scores:
        print(
            f"{s.role:<12} {s.method:<20} {s.indexed:3}/{s.queries:<3}        {s.recall:6.1%}   {s.short:5}   {s.median_ms:6.2f}   {s.p95_ms:6.2f}"
        )


if __name__ == "__main__":
    main()
