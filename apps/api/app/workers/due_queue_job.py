"""Scheduled worker pass for MIREX.

1. Advances mediator billing lock_state based on overdue invoices
   (invoiced -> grace_warning -> soft_locked -> hard_locked).
2. Builds the Due-Today WhatsApp follow-up queue for every active mediator.

Run:  python -m app.workers.due_queue_job [--advance-locks] [--json]
"""
from __future__ import annotations

import argparse
import json
from typing import Any

from ..db import db_connection
from ..services.billing_service import auto_advance_lock_state
from ..services.followup_service import list_followups, today_ist


def run_once(advance_locks: bool = False) -> dict[str, Any]:
    with db_connection() as conn:
        lock_changes = auto_advance_lock_state(conn) if advance_locks else []
        mediators = conn.execute("SELECT id, name FROM mediators WHERE status = 'active' ORDER BY name").fetchall()
        queues: dict[str, Any] = {}
        for m in mediators:
            items = list_followups(conn, m["id"], mediator_name=m["name"], bucket="all")
            queues[str(m["id"])] = {"mediator_name": m["name"], "count": len(items), "followups": items}
        conn.commit()
    return {"as_of": today_ist().isoformat(), "lock_changes": lock_changes, "queues": queues}


def main() -> None:
    parser = argparse.ArgumentParser(description="MIREX due-today follow-up and billing lock worker")
    parser.add_argument("--advance-locks", action="store_true", help="auto-advance billing lock states from due dates")
    parser.add_argument("--json", action="store_true", help="emit JSON")
    args = parser.parse_args()
    result = run_once(advance_locks=args.advance_locks)
    if args.json:
        print(json.dumps(result, default=str, indent=2))
    else:
        print(f"MIREX due queue as of {result['as_of']}")
        print(f"Lock state changes: {len(result['lock_changes'])}")
        for q in result["queues"].values():
            print(f"  {q['mediator_name']}: {q['count']} due follow-up(s)")


if __name__ == "__main__":
    main()
