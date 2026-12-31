"""Check the effective container configuration without writing credentials to logs."""

import json
import os
import shutil
import subprocess
from pathlib import Path
from typing import TypedDict


class Port(TypedDict):
    host_ip: str
    target: int


class Build(TypedDict, total=False):
    target: str
    dockerfile: str


class Service(TypedDict, total=False):
    ports: list[Port]
    environment: dict[str, str]
    read_only: bool
    build: Build
    network_mode: str
    cap_drop: list[str]
    security_opt: list[str]
    mem_limit: str | int


def check(mode: str) -> None:
    imports = mode != "browse"
    files = ["compose.yaml"]
    if imports:
        files.append("compose.imports.yaml")
    if mode == "layout":
        files.append("compose.layout.yaml")
    command = ["docker", "compose"] if shutil.which("docker") else ["docker-compose"]
    for file in files:
        command.extend(["-f", file])
    # Guard against accidental interpolation of host-side live preferences.
    environment = {
        **os.environ,
        "CITEVAULT_ALLOW_UPLOAD": "true",
        "CITEVAULT_ENABLE_LIVE": "true",
        "CITEVAULT_GEMINI_API_KEY": "fixture-never-forward",
        "CITEVAULT_WORKER_EMBEDDINGS": "true",
    }
    output = subprocess.check_output(
        [*command, "config", "--format", "json"],
        env=environment,
        cwd=Path(__file__).resolve().parents[1],
        timeout=30,
    )
    services: dict[str, Service] = json.loads(output)["services"]
    if b"fixture-never-forward" in output:
        raise ValueError("A service received a provider credential.")
    expected = {
        "postgres": {"POSTGRES_PASSWORD"},
        "setup": {
            "POSTGRES_PASSWORD",
            "CITEVAULT_OWNER_PASSWORD",
            "CITEVAULT_APP_PASSWORD",
            "CITEVAULT_WORKER_PASSWORD",
            "CITEVAULT_INTAKE_PASSWORD",
            "CITEVAULT_AUDIT_PASSWORD",
        },
        "api": {"CITEVAULT_APP_PASSWORD", "CITEVAULT_SESSION_SECRET", "CITEVAULT_AUDIT_PASSWORD"},
        "web": set(),
    }
    if imports:
        expected["api"].add("CITEVAULT_INTAKE_PASSWORD")
        expected["worker"] = {"CITEVAULT_WORKER_PASSWORD"}
    if services.keys() != expected.keys():
        raise ValueError("Unexpected service list.")
    for name, item in services.items():
        variables = item.get("environment", {})
        secrets = {k for k in variables if k.endswith(("_PASSWORD", "_SECRET", "_API_KEY"))}
        if secrets != expected[name]:
            raise ValueError(f"Unexpected credentials on {name}.")
        ports = item.get("ports", [])
        if any(p["host_ip"] != "127.0.0.1" for p in ports) or bool(ports) != (
            name in {"web", "postgres"}
        ):
            raise ValueError(f"Unexpected port mapping on {name}.")
        if name != "postgres" and (
            not item.get("read_only")
            or not item.get("mem_limit")
            or "ALL" not in item.get("cap_drop", [])
            or "no-new-privileges:true" not in item.get("security_opt", [])
        ):
            raise ValueError(f"Missing runtime restriction on {name}.")
    api = services["api"]
    settings = api["environment"]
    if (
        api.get("network_mode") != "service:web"
        or settings["CITEVAULT_ENABLE_LIVE"] != "false"
        or settings["CITEVAULT_LIVE_QUERY_LIMIT"] != "0"
        or settings["CITEVAULT_ALLOW_UPLOAD"] != str(imports).lower()
    ):
        raise ValueError("Unexpected network or live API settings.")
    if imports:
        worker = services["worker"]
        if worker["environment"]["CITEVAULT_WORKER_EMBEDDINGS"] != "false":
            raise ValueError("External embeddings are forbidden in the local stack.")
        target = "docling" if mode == "layout" else "worker"
        if worker["build"]["target"] != target:
            raise ValueError("Incorrect worker image.")
    print(f"Checked {mode} settings for {len(services)} services.")


if __name__ == "__main__":
    for mode in ("browse", "imports", "layout"):
        check(mode)
