"""Write a new local development environment without overwriting existing secrets."""

import os
import secrets
import tempfile
from pathlib import Path

root = Path(__file__).resolve().parents[1]
example = root / ".env.example"
target = root / ".env"
template = example.read_text(encoding="utf-8")


def generate() -> str:
    return "".join(
        line + (secrets.token_hex(32) if line.endswith(("_PASSWORD=", "_SECRET=")) else "") + "\n"
        for line in template.splitlines()
    )


if target.is_symlink():
    print("Keeping the linked .env unchanged.")
    raise SystemExit(0)

if target.exists():
    existing = target.read_text(encoding="utf-8-sig")
    # A common first step after cloning is to copy the blank example. Only
    # regenerate that exact template. Leave any customized file intact.
    if existing == template:
        with tempfile.NamedTemporaryFile(
            mode="w", encoding="utf-8", prefix=".env.", dir=root, delete=False
        ) as staged:
            staged.write(generate())
        temporary = Path(staged.name)
        try:
            if target.read_text(encoding="utf-8-sig") != existing:
                raise SystemExit("The environment was edited during setup. Run setup again.")
            temporary.replace(target)
        finally:
            temporary.unlink(missing_ok=True)
        print("Generated credentials for the unmodified example environment.")
        raise SystemExit(0)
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
    output.write(generate())
