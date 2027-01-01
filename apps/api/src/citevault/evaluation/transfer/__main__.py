"""Verify the frozen registration or reproduce the recorded follow-up without credentials."""

import argparse
import asyncio
from pathlib import Path

from citevault.adapters.llm.recordings import Recordings
from citevault.evaluation.corpus import sources
from citevault.evaluation.transfer.archive import ANSWERS, SEARCH, check_handbook, read_search
from citevault.evaluation.transfer.evaluate import Results, results
from citevault.evaluation.transfer.protocol import DIRECTORY, QUESTION_SHA256, pairs, registered
from citevault.export import write_json

REPORT = DIRECTORY / "results.json"


def verify(report: Results, path: Path = REPORT) -> None:
    if Results.model_validate_json(path.read_bytes()) != report:
        raise ValueError("The answers, scores or inputs differ from the published follow-up")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--plan", action="store_true", help="Check questions and labels only")
    mode.add_argument("--write", action="store_true", help="Create the first scored report")
    args = parser.parse_args()
    check_handbook()
    bank = registered()
    print(f"{len(bank)} cases, {len(pairs(bank))} pairs. Questions SHA-256 {QUESTION_SHA256}")
    if args.plan:
        return
    if not SEARCH.is_file() or not ANSWERS.is_file():
        parser.error("Search or generation records absent. Use --plan to check the registration.")
    if args.write and REPORT.exists():
        parser.error("The initial score report already exists")
    search = read_search(bank)
    report = asyncio.run(results(bank, search.rows, sources(), Recordings.load(ANSWERS)))
    if args.write:
        write_json(REPORT, report.model_dump(mode="json"))
    if not REPORT.is_file():
        parser.error("No scored report found. Use --write after recording all inputs.")
    verify(report)
    answerable = sum(row.expected == "answer" for row in bank)
    print(f"Recorded transfer study {report.run_id}")
    for label, arm in [
        ("Offline", report.offline),
        ("First match", report.extraction),
        ("Hybrid + local checks", report.local),
        ("Hybrid + Gemini + checks", report.assisted),
    ]:
        print(
            f"{label:26} complete {arm.totals.complete}/{answerable}   "
            f"refused {arm.totals.refused}/{len(bank) - answerable}   "
            f"both correct {arm.both_correct}/{len(arm.pairs)}"
        )


if __name__ == "__main__":
    main()
