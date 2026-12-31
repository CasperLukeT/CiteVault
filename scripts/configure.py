"""Write a new local development environment without overwriting existing secrets."""

import secrets
from pathlib import Path

root = Path(__file__).resolve().parents[1]
example = root / ".env.example"
target = root / ".env"

if target.exists():
    existing = target.read_text(encoding="utf-8-sig")
    if "CITEVAULT_INTAKE_PASSWORD" not in existing:
        with target.open("a", encoding="utf-8") as output:
            output.write("\nCITEVAULT_INTAKE_PASSWORD=" + secrets.token_hex(32) + "\n")
        print("Added a password for the draft submission role. Existing values are unchanged.")
    else:
        print("Keeping existing .env")
    raise SystemExit(0)

with target.open("x", encoding="utf-8") as output:
    for line in example.read_text(encoding="utf-8").splitlines():
        if line.endswith(("_PASSWORD=", "_SECRET=")):
            line += secrets.token_hex(32)
        output.write(line + "\n")
