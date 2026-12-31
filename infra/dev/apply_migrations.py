"""Apply all idempotent SQL migrations to the DATABASE_URL configured in env/.env.

Usage: python infra/dev/apply_migrations.py
"""
from __future__ import annotations

import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "apps" / "api") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "apps" / "api"))


def main() -> None:
    from app.config import get_settings
    from app.db import apply_migrations, connect

    settings = get_settings()
    with connect(settings.database_url) as conn:
        apply_migrations(conn)
        conn.commit()
    print("Migrations applied.")


if __name__ == "__main__":
    main()
