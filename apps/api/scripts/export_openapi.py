"""Export the FastAPI OpenAPI schema to packages/contracts/openapi.json."""
from __future__ import annotations

import json
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(REPO_ROOT / "apps" / "api"))

from app.main import app  # noqa: E402


def main() -> None:
    out = REPO_ROOT / "packages" / "contracts" / "openapi.json"
    out.parent.mkdir(parents=True, exist_ok=True)
    schema = app.openapi()
    out.write_text(json.dumps(schema, indent=2, sort_keys=False) + "\n", encoding="utf-8")
    paths = schema.get("paths", {})
    ops = sum(len([m for m in methods if m in ("get", "post", "put", "patch", "delete")]) for methods in paths.values())
    print(f"Wrote {out} ({len(paths)} paths, {ops} operations)")


if __name__ == "__main__":
    main()
