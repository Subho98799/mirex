"""Project-local embedded PostgreSQL helper (binaries live in .venv, data in .pgdata).

Usage:
  python infra/dev/db_server.py serve [--pgdata .pgdata/dev] [--migrate] [--dsn-file .data/dev_database_url.txt]
  python infra/dev/db_server.py dsn   [--pgdata .pgdata/dev]
"""
from __future__ import annotations

import argparse
import sys
import time
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "apps" / "api") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "apps" / "api"))


def start(pgdata: str):
    from embedded_postgres import get_server

    path = Path(pgdata)
    if not path.is_absolute():
        path = REPO_ROOT / path
    path.parent.mkdir(parents=True, exist_ok=True)
    return get_server(path, cleanup_mode="stop")


def main() -> None:
    parser = argparse.ArgumentParser(description="MIREX local embedded Postgres helper")
    sub = parser.add_subparsers(dest="cmd", required=True)
    for name in ("serve", "dsn"):
        p = sub.add_parser(name)
        p.add_argument("--pgdata", default=".pgdata/dev")
        if name == "serve":
            p.add_argument("--migrate", action="store_true")
            p.add_argument("--dsn-file", default=".data/dev_database_url.txt")
            p.add_argument("--seed", action="store_true")
    args = parser.parse_args()

    server = start(args.pgdata)
    uri = server.get_uri()
    if args.cmd == "dsn":
        print(uri)
        return

    dsn_file = Path(args.dsn_file)
    if not dsn_file.is_absolute():
        dsn_file = REPO_ROOT / dsn_file
    dsn_file.parent.mkdir(parents=True, exist_ok=True)
    dsn_file.write_text(uri, encoding="utf-8")

    import os

    os.environ["DATABASE_URL"] = uri
    os.environ.setdefault("APP_ENV", "development")
    os.environ.setdefault("OTP_DEV_MODE", "true")
    os.environ.setdefault("STORAGE_BACKEND", "local")
    from app.config import get_settings
    from app.db import apply_migrations, connect

    get_settings.cache_clear()
    if args.migrate or args.seed:
        with connect(uri) as conn:
            apply_migrations(conn)
            conn.commit()
        if args.seed:
            from infra.seed.seed_demo import seed

            with connect(uri) as conn:
                seed(conn, reset=True, extras=True)

    print(f"MIREX embedded Postgres ready: {uri}")
    print(f"DSN written to: {dsn_file}")
    print("Press Ctrl+C to stop.")
    try:
        while True:
            time.sleep(3600)
    except KeyboardInterrupt:
        print("\nStopping embedded Postgres…")


if __name__ == "__main__":
    main()
