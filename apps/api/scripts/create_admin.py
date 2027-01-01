"""Create (or reset the password of) a platform admin account.

Usage:
  python apps/api/scripts/create_admin.py --email admin@yourdomain.com
  ADMIN_PASSWORD='...' python apps/api/scripts/create_admin.py --email admin@yourdomain.com

If --password is omitted, the script prompts on stdin (hidden input).
Refuses weak passwords shorter than 12 characters and demo .test emails.
"""
from __future__ import annotations

import argparse
import getpass
import os
import sys
from pathlib import Path

REPO_ROOT = Path(__file__).resolve().parents[3]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "apps" / "api") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "apps" / "api"))

from app.config import get_settings  # noqa: E402
from app.db import connect  # noqa: E402
from app.security import hash_password  # noqa: E402


def main() -> None:
    parser = argparse.ArgumentParser(description="Create or update a Mirex platform admin")
    parser.add_argument("--email", required=True, help="Admin email address")
    parser.add_argument("--password", default=None, help="Password (or set ADMIN_PASSWORD env)")
    parser.add_argument("--dsn", default=None, help="PostgreSQL DSN (defaults to DATABASE_URL)")
    args = parser.parse_args()

    email = args.email.strip().lower()
    if not email or "@" not in email or email.endswith(".test"):
        print("Refusing invalid or demo .test email address.", file=sys.stderr)
        raise SystemExit(2)

    password = args.password or os.environ.get("ADMIN_PASSWORD") or getpass.getpass("Admin password: ")
    if len(password) < 12:
        print("Password must be at least 12 characters.", file=sys.stderr)
        raise SystemExit(2)
    if password in {get_settings().seed_admin_password, get_settings().seed_mediator_password}:
        print("Password must not be the demo seed password.", file=sys.stderr)
        raise SystemExit(2)

    pw_hash = hash_password(password)
    with connect(args.dsn) as conn:
        row = conn.execute(
            """
            INSERT INTO platform_admins (email, password_hash)
            VALUES (%s, %s)
            ON CONFLICT (email) DO UPDATE SET password_hash = EXCLUDED.password_hash
            RETURNING id, email
            """,
            (email, pw_hash),
        ).fetchone()
        conn.commit()
    print(f"Platform admin ready: {row['email']} (id {row['id']})")


if __name__ == "__main__":
    main()
