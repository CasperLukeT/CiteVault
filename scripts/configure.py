"""Write a new local development environment without overwriting existing secrets."""

import os
import secrets
from pathlib import Path

root = Path(__file__).resolve().parents[1]
example = root / ".env.example"
target = root / ".env"

if target.exists():
    existing = target.read_text(encoding="utf-8-sig")
    keys = {line.partition("=")[0].strip() for line in existing.splitlines()}
    missing = [
        key for key in ("CITEVAULT_INTAKE_PASSWORD", "CITEVAULT_AUDIT_PASSWORD") if key not in keys
    ]
    if missing:
        with target.open("a", encoding="utf-8") as output:
            for key in missing:
                output.write(f"\n{key}={secrets.token_hex(32)}\n")
        print("Added missing role passwords. Existing values are unchanged.")
    else:
        print("Keeping existing .env")
    raise SystemExit(0)

descriptor = os.open(target, os.O_CREAT | os.O_EXCL | os.O_WRONLY, 0o600)
with os.fdopen(descriptor, "w", encoding="utf-8") as output:
    for line in example.read_text(encoding="utf-8").splitlines():
        if line.endswith(("_PASSWORD=", "_SECRET=")):
            line += secrets.token_hex(32)
        output.write(line + "\n")
