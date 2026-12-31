"""Write a new local development environment without overwriting existing secrets."""

import secrets
from pathlib import Path

root = Path(__file__).resolve().parents[1]
example = root / ".env.example"
target = root / ".env"

if target.exists():
    print("Keeping existing .env")
    raise SystemExit(0)

with target.open("x", encoding="utf-8") as output:
    for line in example.read_text(encoding="utf-8").splitlines():
        if line.endswith(("_PASSWORD=", "_SECRET=")):
            line += secrets.token_hex(32)
        output.write(line + "\n")
