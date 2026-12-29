from __future__ import annotations

import csv
import io

from app.csv_sanitizer import FORMULA_PREFIXES, is_formula_injection, safe_download_filename, sanitize_cell
from tests.helpers import buyer_login, idem_headers, mediator_login


def _parse_csv(response) -> list[list[str]]:
    assert response.status_code == 200, response.text
    text = response.content.decode("utf-8")
    return list(csv.reader(io.StringIO(text, newline="")))


def _assert_no_raw_formula_cells(rows: list[list[str]]) -> None:
    for row in rows:
        for cell in row:
            if not cell:
                continue
            # Any cell that would be interpreted as a formula MUST be prefixed with an apostrophe.
            if is_formula_injection(cell):
                raise AssertionError(f"Unsanitized formula cell exported: {cell!r}")


def test_unit_sanitizer_covers_every_prefix():
    assert set(FORMULA_PREFIXES) == {"=", "+", "-", "@", "\t", "\r"}
    for prefix in FORMULA_PREFIXES:
        payload = f"{prefix}CMD()"
        assert is_formula_injection(payload)
        assert sanitize_cell(payload) == "'" + payload
    assert sanitize_cell(" =1+1") == "' =1+1"
    assert sanitize_cell("-2+3") == "'-2+3"
    assert sanitize_cell("normal text") == "normal text"
    assert sanitize_cell(None) == ""
    assert safe_download_filename("a\r\nb.csv") == "a_b.csv"


def test_buyer_export_sanitizes_malicious_order_and_campaign_cells(client, seeded, db):
    a1, a2, a3, a6 = (seeded["orders"][k] for k in ("a1", "a2", "a3", "a6"))
    payloads = {
        "campaign": '=HYPERLINK("http://evil.example","Click")',
        "reviewer_eq": "=SUM(1,2)",
        "reviewer_plus": "+1+1",
        "reviewer_minus": "-2+3",
        "reviewer_at": "@SUM(A1)",
        "reviewer_tab": "\t=1+1",
        "payout_cr": "\r=2+2",
    }
    db.execute("UPDATE campaigns SET title = %s WHERE id = (SELECT campaign_id FROM orders WHERE id = %s)", (payloads["campaign"], a1))
    db.execute("UPDATE orders SET reviewer_name = %s WHERE id = %s", (payloads["reviewer_eq"], a1))
    db.execute("UPDATE orders SET reviewer_name = %s WHERE id = %s", (payloads["reviewer_plus"], a2))
    db.execute("UPDATE orders SET reviewer_name = %s WHERE id = %s", (payloads["reviewer_minus"], a3))
    db.execute("UPDATE orders SET reviewer_name = %s WHERE id = %s", (payloads["reviewer_at"], a6))
    db.execute("UPDATE orders SET payout_ref = %s WHERE id = %s", (payloads["payout_cr"], a1))
    db.execute("UPDATE orders SET payout_ref = %s WHERE id = %s", (payloads["reviewer_tab"], a2))
    db.commit()

    buyer_login(client, seeded["buyers"]["cross_mediator"])
    resp = client.get("/api/buyer/orders/export.csv")
    assert resp.status_code == 200
    rows = _parse_csv(resp)
    _assert_no_raw_formula_cells(rows)
    flat = {cell for row in rows for cell in row}
    assert "'" + payloads["campaign"] in flat
    assert "'" + payloads["reviewer_eq"] in flat
    assert "'" + payloads["reviewer_plus"] in flat
    assert "'" + payloads["reviewer_minus"] in flat
    assert "'" + payloads["reviewer_at"] in flat
    assert "'" + payloads["reviewer_tab"] in flat
    assert "'" + payloads["payout_cr"] in flat
    # Header stays intact.
    assert rows[0][0] == "order_id" and "notes" not in rows[0]


def test_mediator_export_sanitizes_seller_buyer_notes_upi_cells(client, seeded, db):
    a2 = seeded["orders"]["a2"]
    db.execute(
        "UPDATE sellers SET name = %s WHERE id = (SELECT seller_id FROM orders WHERE id = %s)",
        ('=cmd|\' /C calc\'!A0', a2),
    )
    db.execute("UPDATE buyers SET display_name = %s WHERE id = (SELECT buyer_id FROM orders WHERE id = %s)", ("+SUM(A1)", a2))
    db.execute("UPDATE orders SET notes = %s, upi_id = %s WHERE id = %s", ("@SUM(1,1)", "-1+1", a2))
    db.commit()

    mediator_login(client, "owner@arclight.test")
    resp = client.get("/api/mediator/exports/seller.csv")
    assert resp.status_code == 200
    rows = _parse_csv(resp)
    _assert_no_raw_formula_cells(rows)
    flat = {cell for row in rows for cell in row}
    assert "'=cmd|' /C calc'!A0" in flat
    assert "'+SUM(A1)" in flat
    assert "'@SUM(1,1)" in flat
    assert "'-1+1" in flat


def test_import_flags_formula_injection_and_never_applies(client, seeded, db):
    mediator_login(client, "owner@arclight.test")
    ledger_before = db.execute("SELECT COUNT(*)::int AS c FROM billing_ledger_entries").fetchone()["c"]
    a2 = seeded["orders"]["a2"]

    buf = io.StringIO()
    writer = csv.writer(buf, lineterminator="\n")
    writer.writerow(["order_id", "paid_date", "amount", "upi_ref"])
    writer.writerow(["=CMD()", "2026-12-01", "1500.00", "UTR1"])
    writer.writerow(["AMZ-1002", "=TODAY()", "1500.00", "UTR2"])
    writer.writerow(["AMZ-1002", "2026-12-01", "-1500.00", "UTR3"])
    writer.writerow(["AMZ-1002", "2026-12-01", "1500.00", "@SUM(A1)"])
    writer.writerow(["\t=1", "2026-12-01", "1500.00", "UTR5"])
    writer.writerow(["AMZ-1002", "2026-12-01", "1500.00", "\r=2"])
    # A valid row followed by a formula-poisoned duplicate of the same order.
    writer.writerow(["AMZ-1002", "2026-12-01", "1500.00", "UTR-VALID"])
    writer.writerow(["AMZ-1002", "2026-12-01", "1500.00", "=CMD()"])

    dry = client.post(
        "/api/mediator/imports/dry-run",
        json={"rows_text": buf.getvalue(), "filename": "formula_attack.csv"},
        headers=idem_headers(),
    )
    assert dry.status_code == 201, dry.text
    rows = dry.json()["rows"]
    assert len(rows) == 8
    for r in rows[:6]:
        assert r["match_status"] == "formula_injection", r
        assert "Formula-injection prefix" in r["conflict_reason"]
    assert rows[6]["match_status"] == "matched"
    assert rows[7]["match_status"] == "formula_injection"
    assert dry.json()["matched_rows"] == 1 and dry.json()["conflict_rows"] == 7

    # Force-overriding formula rows must not apply them; only the single valid row applies.
    force_ids = [r["id"] for r in rows if r["match_status"] == "formula_injection"]
    applied = client.post(
        f"/api/mediator/imports/{dry.json()['import_id']}/apply",
        json={"force_override_row_ids": force_ids},
        headers=idem_headers(),
    )
    assert applied.status_code == 200, applied.text
    assert applied.json()["applied_rows"] == 1
    order = db.execute("SELECT * FROM orders WHERE id = %s", (a2,)).fetchone()
    assert order["status"] == "PAID" and order["payout_ref"] == "UTR-VALID"
    assert db.execute("SELECT COUNT(*)::int AS c FROM billing_ledger_entries").fetchone()["c"] == ledger_before + 1
    # No formula payload ever reached payout_ref.
    refs = [r["payout_ref"] for r in db.execute("SELECT payout_ref FROM orders WHERE payout_ref IS NOT NULL").fetchall()]
    assert not any(ref.startswith(("=", "+", "-", "@", "\t", "\r")) or "CMD" in ref for ref in refs)


def test_csv_export_headers_and_download_safety(client, seeded):
    buyer_login(client, seeded["buyers"]["cross_mediator"])
    resp = client.get("/api/buyer/orders/export.csv")
    assert resp.status_code == 200
    cd = resp.headers["content-disposition"]
    assert cd == 'attachment; filename="mirex-buyer-orders.csv"'
    assert "\r" not in cd and "\n" not in cd
    assert resp.headers["content-type"].startswith("text/csv")
    assert resp.headers["x-content-type-options"] == "nosniff"
    assert resp.headers["cache-control"] == "no-store"

    mediator_login(client, "owner@arclight.test")
    mresp = client.get("/api/mediator/exports/seller.csv")
    assert mresp.status_code == 200
    assert mresp.headers["content-disposition"] == 'attachment; filename="mirex-seller-export.csv"'
    rows = _parse_csv(mresp)
    assert rows[0][:4] == ["order_id", "marketplace_order_id", "normalized_order_id", "seller_name"]
    # All rows belong to Arclight's sellers, never Northstar's.
    assert all("Kaveri Sourcing" not in r[3] for r in rows[1:])
