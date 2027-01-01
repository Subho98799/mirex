"""Deterministic MIREX demo seed.

Seeds:
  - 2 mediators (Arclight Media @ 400 paise/deal, Northstar Growth @ 500 paise/deal)
  - 3 sellers (2 for Arclight, 1 for Northstar)
  - 6 campaigns (3 each)
  - 3 buyers, one of whom is a member of BOTH mediators (cross-mediator buyer)
  - Orders across the lifecycle, including a cross-mediator order-id collision
  - Identical proof SHA-256 across two mediators (anonymized collision alert demo)
  - 1 pending (dry_run) CSV payout import for Arclight covering every conflict type
  - Demo staff accounts

Usage:
  python infra/seed/seed_demo.py --reset
"""
from __future__ import annotations

import argparse
import hashlib
import json
import struct
import sys
import zlib
from datetime import timedelta
from pathlib import Path
from uuid import UUID

REPO_ROOT = Path(__file__).resolve().parents[2]
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))
if str(REPO_ROOT / "apps" / "api") not in sys.path:
    sys.path.insert(0, str(REPO_ROOT / "apps" / "api"))

import psycopg  # noqa: E402

from app.config import get_settings  # noqa: E402
from app.db import apply_migrations, connect, reset_database  # noqa: E402
from app.security import Principal, hash_password  # noqa: E402
from app.services.billing_service import generate_invoice, mark_invoice_paid, record_billing_entry  # noqa: E402
from app.services.followup_service import today_ist  # noqa: E402
from app.services.sheet_sync_service import dry_run_import  # noqa: E402
from app.services.tenant_guard import write_audit  # noqa: E402


def _png_1x1(rgb: tuple[int, int, int]) -> bytes:
    def chunk(tag: bytes, data: bytes) -> bytes:
        return struct.pack(">I", len(data)) + tag + data + struct.pack(">I", zlib.crc32(tag + data) & 0xFFFFFFFF)

    ihdr = struct.pack(">IIBBBBB", 1, 1, 8, 2, 0, 0, 0)
    raw = b"\x00" + bytes(rgb)
    return b"\x89PNG\r\n\x1a\n" + chunk(b"IHDR", ihdr) + chunk(b"IDAT", zlib.compress(raw)) + chunk(b"IEND", b"")


def _write_local_object(object_key: str, data: bytes) -> None:
    settings = get_settings()
    if settings.storage_backend != "local":
        return
    path = settings.local_storage_path / object_key
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)


def seed(conn: psycopg.Connection, reset: bool = True, extras: bool = False) -> dict:
    settings = get_settings()
    if settings.is_production:
        raise RuntimeError(
            "Refusing to load demo seed data in production (APP_ENV=production). "
            "Create a real admin with apps/api/scripts/create_admin.py instead."
        )
    if reset:
        reset_database(conn)

    today = today_ist()
    mediator_pw = hash_password(settings.seed_mediator_password)
    admin_pw = hash_password(settings.seed_admin_password)

    # --- Platform admin ------------------------------------------------------
    admin = conn.execute(
        "INSERT INTO platform_admins (email, password_hash) VALUES (%s, %s) RETURNING *",
        ("admin@mirex.test", admin_pw),
    ).fetchone()

    # --- Mediators & staff ---------------------------------------------------
    med_a = conn.execute(
        """
        INSERT INTO mediators (name, slug, invite_code, rate_paise_per_deal, billing_grace_days)
        VALUES ('Arclight Media', 'arclight', 'ARCLIGHT25', 400, 7) RETURNING *
        """
    ).fetchone()
    med_b = conn.execute(
        """
        INSERT INTO mediators (name, slug, invite_code, rate_paise_per_deal, billing_grace_days)
        VALUES ('Northstar Growth', 'northstar', 'NORTHSTAR25', 500, 7) RETURNING *
        """
    ).fetchone()

    owner_a = conn.execute(
        """
        INSERT INTO mediator_users (mediator_id, email, phone_e164, role, password_hash)
        VALUES (%s, 'owner@arclight.test', '+919900000011', 'owner', %s) RETURNING *
        """,
        (med_a["id"], mediator_pw),
    ).fetchone()
    conn.execute(
        """
        INSERT INTO mediator_users (mediator_id, email, phone_e164, role, password_hash)
        VALUES (%s, 'verifier@arclight.test', '+919900000012', 'verifier', %s),
               (%s, 'payout@arclight.test', '+919900000013', 'payout_ops', %s)
        """,
        (med_a["id"], mediator_pw, med_a["id"], mediator_pw),
    )
    owner_b = conn.execute(
        """
        INSERT INTO mediator_users (mediator_id, email, phone_e164, role, password_hash)
        VALUES (%s, 'owner@northstar.test', '+919900000021', 'owner', %s) RETURNING *
        """,
        (med_b["id"], mediator_pw),
    ).fetchone()

    # --- Sellers (3) ---------------------------------------------------------
    seller_a1 = conn.execute(
        "INSERT INTO sellers (mediator_id, name, code, contact_masked) VALUES (%s, 'Skyline Traders', 'SKY', '+91 ****** 4101') RETURNING *",
        (med_a["id"],),
    ).fetchone()
    seller_a2 = conn.execute(
        "INSERT INTO sellers (mediator_id, name, code, contact_masked) VALUES (%s, 'Orbit Retail', 'ORB', '+91 ****** 4102') RETURNING *",
        (med_a["id"],),
    ).fetchone()
    seller_b1 = conn.execute(
        "INSERT INTO sellers (mediator_id, name, code, contact_masked) VALUES (%s, 'Kaveri Sourcing', 'KAV', '+91 ****** 5201') RETURNING *",
        (med_b["id"],),
    ).fetchone()

    # --- Campaigns (6) -------------------------------------------------------
    def make_campaign(mediator_id, seller_id, title, platform, review_type, mrp, user_less, refund, window, slots, rules):
        return conn.execute(
            """
            INSERT INTO campaigns
                (mediator_id, seller_id, title, platform, review_type, mrp_paise, user_less_paise,
                 refund_paise, return_window_days, total_slots, remaining_slots, rules_text)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s) RETURNING *
            """,
            (mediator_id, seller_id, title, platform, review_type, mrp, user_less, refund, window, slots, slots, rules),
        ).fetchone()

    camp_a1 = make_campaign(med_a["id"], seller_a1["id"], "Amazon Home Essentials — Image Review", "amazon", "image", 199900, 49900, 150000, 30, 25, "Order, deliver, review with image, then share Day-30 no-return proof for refund.")
    camp_a2 = make_campaign(med_a["id"], seller_a1["id"], "Flipkart Fashion — Text Review", "flipkart", "text", 149900, 39900, 120000, 30, 20, "Keep the product, post an honest text review, share Day-30 no-return proof.")
    camp_a3 = make_campaign(med_a["id"], seller_a2["id"], "Nykaa Beauty — Rating Review", "nykaa", "rating", 99900, 29900, 80000, 30, 15, "Rate the product after delivery; refund is released after the return window.")
    camp_b1 = make_campaign(med_b["id"], seller_b1["id"], "Amazon Kitchen — Exchange Review", "amazon", "exchange", 249900, 79900, 200000, 35, 30, "Exchange workflow: deliver, review, Day-35 no-return proof.")
    camp_b2 = make_campaign(med_b["id"], seller_b1["id"], "Myntra Style — Rating Review", "myntra", "rating", 179900, 59900, 140000, 30, 20, "Rate after delivery, keep product for 30 days, submit no-return proof.")
    camp_b3 = make_campaign(med_b["id"], seller_b1["id"], "Blinkit Grocery — Text Review", "blinkit", "text", 89900, 24900, 70000, 30, 40, "Grocery bundle review; no-return window 30 days.")

    # --- Buyers (3), one cross-mediator buyer --------------------------------
    buyer1 = conn.execute(
        "INSERT INTO buyers (phone_e164, whatsapp_number, display_name, email) VALUES ('+919800000001', '+919800000001', 'Aarav Sharma', 'aarav@example.test') RETURNING *"
    ).fetchone()
    buyer2 = conn.execute(
        "INSERT INTO buyers (phone_e164, whatsapp_number, display_name, email) VALUES ('+919800000002', '+919800000002', 'Meera Iyer', 'meera@example.test') RETURNING *"
    ).fetchone()
    buyer3 = conn.execute(
        "INSERT INTO buyers (phone_e164, whatsapp_number, display_name, email) VALUES ('+919800000003', '+919800000003', 'Rohan Das', 'rohan@example.test') RETURNING *"
    ).fetchone()

    conn.execute(
        """
        INSERT INTO buyer_mediator_memberships (buyer_id, mediator_id, joined_via_invite_code) VALUES
            (%s, %s, 'ARCLIGHT25'), (%s, %s, 'NORTHSTAR25'),
            (%s, %s, 'ARCLIGHT25'),
            (%s, %s, 'NORTHSTAR25')
        """,
        (buyer1["id"], med_a["id"], buyer1["id"], med_b["id"], buyer2["id"], med_a["id"], buyer3["id"], med_b["id"]),
    )

    # --- Orders --------------------------------------------------------------
    def make_order(
        *,
        mediator_id,
        campaign,
        buyer,
        reviewer,
        status,
        marketplace_order_id=None,
        normalized=None,
        paid_amount=0,
        ordered_at=None,
        delivered_at=None,
        return_due_at=None,
        upi_id=None,
        whatsapp=None,
        paid_at=None,
        payout_method=None,
        payout_ref=None,
        notes=None,
        version=1,
    ):
        return conn.execute(
            """
            INSERT INTO orders
                (mediator_id, campaign_id, seller_id, buyer_id, marketplace_order_id, normalized_order_id,
                 reviewer_name, paid_amount_paise, expected_refund_paise, ordered_at, delivered_at,
                 return_due_at, upi_id, whatsapp_number, status, paid_at, payout_method, payout_ref,
                 notes, version)
            VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s)
            RETURNING *
            """,
            (
                mediator_id, campaign["id"], campaign["seller_id"], buyer["id"], marketplace_order_id,
                normalized, reviewer, paid_amount, campaign["refund_paise"], ordered_at, delivered_at,
                return_due_at, upi_id, whatsapp, status, paid_at, payout_method, payout_ref, notes, version,
            ),
        ).fetchone()

    # A1: PAID (billing ledger entry #1 for Arclight)
    a1 = make_order(
        mediator_id=med_a["id"], campaign=camp_a1, buyer=buyer1, reviewer="Aarav S.",
        status="PAID", marketplace_order_id="AMZ-1001", normalized="AMZ-1001", paid_amount=199900,
        ordered_at=today - timedelta(days=45), delivered_at=today - timedelta(days=42),
        return_due_at=today - timedelta(days=12), upi_id="aarav@okaxis", whatsapp="+919800000001",
        paid_at=today - timedelta(days=3), payout_method="UPI", payout_ref="UTR-SEED-A1",
        notes="Seed: completed deal, unbilled.", version=3,
    )
    # A2: SELLER_APPROVED, payable via sheet (matched row)
    a2 = make_order(
        mediator_id=med_a["id"], campaign=camp_a1, buyer=buyer1, reviewer="Aarav S.",
        status="SELLER_APPROVED", marketplace_order_id="AMZ-1002", normalized="AMZ-1002", paid_amount=199900,
        ordered_at=today - timedelta(days=48), delivered_at=today - timedelta(days=45),
        return_due_at=today - timedelta(days=15), upi_id="aarav@okaxis", whatsapp="+919800000001",
        notes="Seed: approved seller payout awaiting sheet sync.", version=4,
    )
    # A3: SELLER_APPROVED, payable via sheet (matched row)
    a3 = make_order(
        mediator_id=med_a["id"], campaign=camp_a2, buyer=buyer1, reviewer="Aarav S.",
        status="SELLER_APPROVED", marketplace_order_id="FLK-2003", normalized="FLK-2003", paid_amount=149900,
        ordered_at=today - timedelta(days=38), delivered_at=today - timedelta(days=35),
        return_due_at=today - timedelta(days=5), upi_id="aarav@okaxis", whatsapp="+919800000001",
        notes="Seed: approved seller payout awaiting sheet sync.", version=4,
    )
    # A4: PAID already (for already_paid conflict)
    a4 = make_order(
        mediator_id=med_a["id"], campaign=camp_a2, buyer=buyer2, reviewer="Meera I.",
        status="PAID", marketplace_order_id="FLK-2001", normalized="FLK-2001", paid_amount=149900,
        ordered_at=today - timedelta(days=50), delivered_at=today - timedelta(days=47),
        return_due_at=today - timedelta(days=17), upi_id="meera@ybl", whatsapp="+919800000002",
        paid_at=today - timedelta(days=10), payout_method="UPI", payout_ref="UTR-SEED-A4",
        notes="Seed: paid before this import.", version=3,
    )
    # A5: RETURN_WINDOW_PENDING, due today, missing UPI + final proof -> follow-up queue; amount mismatch row
    a5 = make_order(
        mediator_id=med_a["id"], campaign=camp_a3, buyer=buyer2, reviewer="Meera I.",
        status="RETURN_WINDOW_PENDING", marketplace_order_id="NYK-3005", normalized="NYK-3005", paid_amount=99900,
        ordered_at=today - timedelta(days=38), delivered_at=today - timedelta(days=35),
        return_due_at=today, upi_id=None, whatsapp="+919800000002",
        notes="Seed: return window due today, awaiting UPI + no-return proof.", version=3,
    )
    # A6: REVIEW_SUBMITTED with a pending review proof -> verification queue demo
    a6 = make_order(
        mediator_id=med_a["id"], campaign=camp_a1, buyer=buyer1, reviewer="Aarav S.",
        status="REVIEW_SUBMITTED", marketplace_order_id="AMZ-1006", normalized="AMZ-1006", paid_amount=199900,
        ordered_at=today - timedelta(days=6), delivered_at=today - timedelta(days=3),
        return_due_at=today + timedelta(days=27), upi_id="aarav@okaxis", whatsapp="+919800000001",
        notes="Seed: review proof pending mediator verification.", version=3,
    )

    # B1: cross-mediator order-id collision with A2 (AMZ-1002), payable state
    b1 = make_order(
        mediator_id=med_b["id"], campaign=camp_b1, buyer=buyer3, reviewer="Rohan D.",
        status="SELLER_APPROVED", marketplace_order_id="AMZ-1002", normalized="AMZ-1002", paid_amount=249900,
        ordered_at=today - timedelta(days=44), delivered_at=today - timedelta(days=41),
        return_due_at=today - timedelta(days=6), upi_id="rohan@paytm", whatsapp="+919800000003",
        notes="Seed: same marketplace order id as another tenant (anonymized collision).", version=4,
    )
    # B2: PAID (billing ledger entry for Northstar)
    b2 = make_order(
        mediator_id=med_b["id"], campaign=camp_b2, buyer=buyer3, reviewer="Rohan D.",
        status="PAID", marketplace_order_id="MYN-5002", normalized="MYN-5002", paid_amount=179900,
        ordered_at=today - timedelta(days=36), delivered_at=today - timedelta(days=33),
        return_due_at=today - timedelta(days=3), upi_id="rohan@paytm", whatsapp="+919800000003",
        paid_at=today - timedelta(days=4), payout_method="UPI", payout_ref="UTR-SEED-B2",
        notes="Seed: completed deal, unbilled.", version=3,
    )

    # --- Proofs --------------------------------------------------------------
    # Identical PNG bytes used by A1 and B2 -> cross-mediator proof hash collision.
    shared_bytes = _png_1x1((34, 211, 238))
    shared_sha = hashlib.sha256(shared_bytes).hexdigest()
    shared_key_a = f"proofs/{med_a['id']}/{a1['id']}/final_no_return/shared-seed.png"
    shared_key_b = f"proofs/{med_b['id']}/{b2['id']}/final_no_return/shared-seed.png"
    _write_local_object(shared_key_a, shared_bytes)
    _write_local_object(shared_key_b, shared_bytes)

    order_bytes = _png_1x1((56, 189, 248))
    order_sha = hashlib.sha256(order_bytes).hexdigest()
    order_key = f"proofs/{med_a['id']}/{a1['id']}/order/seed-order.png"
    _write_local_object(order_key, order_bytes)

    review_bytes = _png_1x1((52, 211, 153))
    review_sha = hashlib.sha256(review_bytes).hexdigest()
    review_key = f"proofs/{med_a['id']}/{a6['id']}/review/seed-review.png"
    _write_local_object(review_key, review_bytes)

    def add_proof(order, stage, key, data, sha, status="approved", uploader=None, note=None):
        return conn.execute(
            """
            INSERT INTO order_proofs
                (order_id, mediator_id, stage, object_key, mime_type, size_bytes, sha256_hex,
                 verified_status, reviewer_note, uploaded_by_buyer_id)
            VALUES (%s, %s, %s, %s, 'image/png', %s, %s, %s, %s, %s) RETURNING *
            """,
            (order["id"], order["mediator_id"], stage, key, len(data), sha, status, note, uploader or order["buyer_id"]),
        ).fetchone()

    add_proof(a1, "order", order_key, order_bytes, order_sha, "approved")
    add_proof(a1, "review", f"proofs/{med_a['id']}/{a1['id']}/review/seed-review.png", review_bytes, review_sha, "approved")
    _write_local_object(f"proofs/{med_a['id']}/{a1['id']}/review/seed-review.png", review_bytes)
    add_proof(a1, "final_no_return", shared_key_a, shared_bytes, shared_sha, "approved")
    add_proof(b2, "final_no_return", shared_key_b, shared_bytes, shared_sha, "approved")
    add_proof(a6, "review", review_key, review_bytes, review_sha, "pending", note=None)

    # --- Billing ledger entries (unbilled completed deals) -------------------
    record_billing_entry(conn, med_a["id"], a1["id"])
    record_billing_entry(conn, med_a["id"], a4["id"])
    record_billing_entry(conn, med_b["id"], b2["id"])

    # --- Pending CSV import (dry_run) for Arclight ---------------------------
    csv_text = "\n".join(
        [
            "order_id,paid_date,amount,upi_ref",
            f"AMZ-1002,{(today - timedelta(days=1)).isoformat()},1500.00,UTR-1002",
            f"FLK-2003,{(today - timedelta(days=1)).isoformat()},1200.00,UTR-2003",
            f"FLK-2001,{(today - timedelta(days=2)).isoformat()},1500.00,UTR-2001",
            f"NYK-3005,{(today - timedelta(days=1)).isoformat()},1100.00,UTR-3005",
            f"AMZ-9999,{(today - timedelta(days=1)).isoformat()},500.00,UTR-9999",
            f"AMZ-1002,{(today - timedelta(days=1)).isoformat()},1500.00,UTR-DUP",
            "AMZ-7777,2099-01-01,500.00,UTR-FUTURE",
            f'=HYPERLINK("http://evil.example"),{(today - timedelta(days=1)).isoformat()},500.00,=CMD()',
        ]
    )
    principal_a = Principal(
        sub=owner_a["id"],
        role="mediator_user",
        mediator_id=med_a["id"],
        mediator_user_id=owner_a["id"],
        email=owner_a["email"],
        display_name=med_a["name"],
        user_role="owner",
    )
    pending_import = dry_run_import(
        conn,
        principal_a,
        filename="seller_payout_pending.csv",
        source_type="csv",
        text=csv_text,
        seller_id=None,
    )

    extra_summary: dict = {}
    if extras:
        # Rich local demo data for buyer/mediator/admin panels. Off by default so
        # tests and E2E keep their exact deterministic base dataset.
        def make_pending_slot(mediator_id, campaign, buyer, reviewer, note):
            sr = conn.execute(
                "INSERT INTO slot_requests (campaign_id, mediator_id, buyer_id, reviewer_name, note) VALUES (%s, %s, %s, %s, %s) RETURNING *",
                (campaign["id"], mediator_id, buyer["id"], reviewer, note),
            ).fetchone()
            order = conn.execute(
                """
                INSERT INTO orders
                    (mediator_id, campaign_id, seller_id, buyer_id, slot_request_id, reviewer_name,
                     expected_refund_paise, whatsapp_number, status)
                VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'REQUESTED')
                RETURNING *
                """,
                (
                    mediator_id, campaign["id"], campaign["seller_id"], buyer["id"], sr["id"],
                    reviewer, campaign["refund_paise"], buyer["whatsapp_number"],
                ),
            ).fetchone()
            return sr, order

        _, o_sr1 = make_pending_slot(med_a["id"], camp_a2, buyer1, "Aarav S.", "Please approve for the Flipkart fashion deal.")
        _, o_sr2 = make_pending_slot(med_a["id"], camp_a3, buyer2, "Meera I.", "Need a slot this week for the Nykaa beauty review.")
        _, o_sr3 = make_pending_slot(med_b["id"], camp_b3, buyer3, "Rohan D.", "Blinkit grocery bundle request.")

        # Open appeal for the mediator queue and the buyer appeal view.
        a7 = make_order(
            mediator_id=med_a["id"], campaign=camp_a3, buyer=buyer2, reviewer="Meera I.",
            status="APPEAL_OPEN", marketplace_order_id="NYK-3007", normalized="NYK-3007", paid_amount=99900,
            ordered_at=today - timedelta(days=20), delivered_at=today - timedelta(days=17),
            return_due_at=today + timedelta(days=13), upi_id="meera@ybl", whatsapp="+919800000002",
            notes="Seed: open appeal awaiting mediator response.", version=4,
        )
        conn.execute(
            """
            INSERT INTO appeals (order_id, mediator_id, buyer_id, reason, status, prior_order_status)
            VALUES (%s, %s, %s, %s, 'open', 'REVIEW_SUBMITTED')
            """,
            (a7["id"], med_a["id"], buyer2["id"], "Review proof was rejected even though my review is live on the marketplace account."),
        )

        # Northstar: one paid invoice (history) plus one fresh unbilled completed deal.
        inv = generate_invoice(conn, admin["id"], med_b["id"], today - timedelta(days=40), today + timedelta(days=1))
        mark_invoice_paid(conn, admin["id"], inv["id"], f"INV-{today.strftime('%Y-%m')}-NS01")
        b3 = make_order(
            mediator_id=med_b["id"], campaign=camp_b3, buyer=buyer3, reviewer="Rohan D.",
            status="PAID", marketplace_order_id="BLK-6003", normalized="BLK-6003", paid_amount=89900,
            ordered_at=today - timedelta(days=30), delivered_at=today - timedelta(days=27),
            return_due_at=today + timedelta(days=3), upi_id="rohan@paytm", whatsapp="+919800000003",
            paid_at=today - timedelta(days=1), payout_method="UPI", payout_ref="UTR-SEED-B3",
            notes="Seed: completed deal, unbilled.", version=3,
        )
        record_billing_entry(conn, med_b["id"], b3["id"])
        extra_summary = {
            "pending_slot_orders": [str(o_sr1["id"]), str(o_sr2["id"]), str(o_sr3["id"])],
            "appeal_order": str(a7["id"]),
            "northstar_paid_invoice": str(inv["id"]),
            "b3": str(b3["id"]),
        }

    write_audit(
        conn,
        mediator_id=None,
        actor_type="system",
        actor_id=None,
        entity_type="system",
        entity_id=None,
        action="DEMO_SEED_LOADED",
        source="admin",
        after={"mediators": 2, "sellers": 3, "campaigns": 6, "buyers": 3, "pending_import_id": str(pending_import["import_id"])},
    )
    conn.commit()

    return {
        "mediators": {"arclight": str(med_a["id"]), "northstar": str(med_b["id"])},
        "owners": {"arclight": owner_a["email"], "northstar": owner_b["email"]},
        "admin": admin["email"],
        "invite_codes": {"arclight": "ARCLIGHT25", "northstar": "NORTHSTAR25"},
        "buyers": {"cross_mediator": buyer1["phone_e164"], "arclight_only": buyer2["phone_e164"], "northstar_only": buyer3["phone_e164"]},
        "orders": {"a1": str(a1["id"]), "a2": str(a2["id"]), "a3": str(a3["id"]), "a4": str(a4["id"]), "a5": str(a5["id"]), "a6": str(a6["id"]), "b1": str(b1["id"]), "b2": str(b2["id"])},
        "pending_import_id": str(pending_import["import_id"]),
        "pending_import_summary": pending_import["conflict_summary"],
        "proof_hashes": {"shared_sha256": shared_sha, "review_sha256": review_sha},
        "passwords": {"mediator": settings.seed_mediator_password, "admin": settings.seed_admin_password},
        "extras": extra_summary,
    }


def main() -> None:
    parser = argparse.ArgumentParser(description="Seed MIREX demo data")
    parser.add_argument("--reset", action="store_true", help="truncate all tables before seeding")
    parser.add_argument("--dsn", default=None, help="PostgreSQL DSN (defaults to DATABASE_URL)")
    parser.add_argument("--no-migrate", action="store_true", help="skip applying migrations first")
    parser.add_argument("--extras", action="store_true", help="add rich local demo data (pending slot requests, appeal, paid invoice)")
    args = parser.parse_args()

    settings = get_settings()
    if settings.is_production:
        print(
            "Refusing to load demo seed data in production (APP_ENV=production). "
            "Create a real admin with apps/api/scripts/create_admin.py instead.",
            file=sys.stderr,
        )
        raise SystemExit(3)

    with connect(args.dsn) as conn:
        if not args.no_migrate:
            apply_migrations(conn)
        try:
            summary = seed(conn, reset=args.reset, extras=args.extras)
        except psycopg.errors.UniqueViolation:
            conn.rollback()
            print("Database already contains seed data. Re-run with --reset.", file=sys.stderr)
            raise SystemExit(2)
    print(json.dumps(summary, indent=2, default=str))


if __name__ == "__main__":
    main()
