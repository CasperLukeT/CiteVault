"""Keep measurements inspectable as one JSON record per trial. Publish only a compact view."""

import hashlib
import json
from pathlib import Path

from citevault.adapters.db.vector_lab import K, Probe
from citevault.core.config import ROOT
from citevault.evaluation.scale.measure import Experiment
from citevault.evaluation.scale.score import Summary
from citevault.evaluation.scale.workload import DOCUMENTS, PER_DOCUMENT, QUERIES
from citevault.export import write_json

DIRECTORY = ROOT / "data/eval/scale"


def _scan(example: Probe) -> dict[str, object] | None:
    if example.plan is None:
        raise ValueError("Missing analyzed plan")
    pending = [example.plan]
    scans = []
    while pending:
        node = pending.pop()
        if node.relation == "passage_vectors":
            scans.append(node)
        pending.extend(node.children)
    if len(scans) != 1 or scans[0].loops != 1:
        # PostgreSQL averages removed rows over loops. A rounded total would be misleading.
        return None
    scan = scans[0]
    return {
        "operation": scan.operation,
        "passed": scan.rows,
        "filtered": scan.removed,
        "execution_us": example.execution_us,
        "buffer_hits": example.hits,
        "buffer_reads": example.reads,
    }


def reader(experiment: Experiment, scores: list[Summary]) -> dict[str, object]:
    first = {(t.role, t.method): t.result for t in experiment.rounds[0].trials if t.query == 0}
    return {
        "run_id": hashlib.sha256(
            experiment.model_dump_json(exclude_none=True).encode()
        ).hexdigest(),
        "started_utc": experiment.started_utc.isoformat(),
        "platform": experiment.platform,
        "postgres": experiment.server.postgres,
        "pgvector": experiment.server.pgvector,
        "population": DOCUMENTS * PER_DOCUMENT,
        "k": K,
        "queries": QUERIES,
        "builds": len(experiment.rounds),
        "rows": [
            {
                **s.model_dump(mode="json"),
                "example_ids": list(first[s.role, s.method].ids),
                "example_indexed": first[s.role, s.method].graph,
                "example_scan": _scan(first[s.role, s.method]),
            }
            for s in scores
        ],
    }


def save(directory: Path, experiment: Experiment, scores: list[Summary]) -> None:
    directory.mkdir(parents=True, exist_ok=False)
    write_json(
        directory / "run.json",
        experiment.model_dump(mode="json", exclude={"rounds": {"__all__": {"trials"}}}),
    )
    with (directory / "trials.jsonl").open("w", encoding="utf-8", newline="\n") as file:
        for i, run in enumerate(experiment.rounds):
            for trial in run.trials:
                value = {"build": i + 1, **trial.model_dump(mode="json", exclude_none=True)}
                file.write(json.dumps(value, separators=(",", ":")) + "\n")
    write_json(directory / "reader.json", reader(experiment, scores))


def load(directory: Path = DIRECTORY) -> Experiment:
    payload = json.loads((directory / "run.json").read_bytes())
    for run in payload["rounds"]:
        run["trials"] = []
    with (directory / "trials.jsonl").open(encoding="utf-8") as file:
        for line in file:
            item = json.loads(line)
            number = item.pop("build")
            if not isinstance(number, int) or not 1 <= number <= len(payload["rounds"]):
                raise ValueError("Invalid graph number")
            payload["rounds"][number - 1]["trials"].append(item)
    return Experiment.model_validate(payload)
