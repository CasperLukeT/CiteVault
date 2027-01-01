"""Audit the published passage study or run it on a fresh isolated database."""

import argparse
import asyncio

from citevault.evaluation.passages.report import ARCHIVE, ROW, load, scorecard, verify
from citevault.evaluation.passages.run import measure


async def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--measure",
        action="store_true",
        help="Publish each input in citevault_test and score it again",
    )
    parser.add_argument(
        "--write", action="store_true", help="Replace the archive after verification"
    )
    args = parser.parse_args()
    if args.write and not args.measure:
        parser.error("--write requires --measure")
    rows = await measure() if args.measure else load()
    run_id = await verify(rows)
    print(scorecard(rows, run_id))
    if args.write:
        ARCHIVE.write_bytes(b"".join(ROW.dump_json(r) + b"\n" for r in rows))
    elif args.measure and ARCHIVE.exists():
        stored = load()
        await verify(stored)
        for key in stored[0].results:
            diff = [
                current.name
                for current, prior in zip(rows, stored, strict=True)
                if current.results[key].cited != prior.results[key].cited
            ]
            print(key, "changed citations", len(diff), *diff)


if __name__ == "__main__":
    asyncio.run(main())
