"""Generate the demo payout sheet files (CSV + XLSX) served from apps/web/public.

Rows mirror the seeded Arclight orders and cover every conflict type:
matched, already paid, amount mismatch, unknown order, duplicate in file,
invalid future date, and formula injection.

Usage:
  python infra/dev/make_demo_sheet.py
"""
from __future__ import annotations

import csv
import io
import zipfile
from pathlib import Path
from xml.sax.saxutils import escape

ROOT = Path(__file__).resolve().parents[2]
PUBLIC = ROOT / "apps" / "web" / "public"

HEADER = ["order_id", "paid_date", "amount", "upi_ref"]
ROWS = [
    ["AMZ-1002", "2026-12-20", "1500.00", "UTR-DEMO-1002"],
    ["FLK-2003", "2026-12-20", "1200.00", "UTR-DEMO-2003"],
    ["FLK-2001", "2026-12-20", "1500.00", "UTR-DEMO-2001"],
    ["NYK-3005", "2026-12-20", "1100.00", "UTR-DEMO-3005"],
    ["AMZ-9999", "2026-12-20", "500.00", "UTR-DEMO-9999"],
    ["AMZ-1002", "2026-12-20", "1500.00", "UTR-DEMO-DUP"],
    ["AMZ-7777", "2099-01-01", "500.00", "UTR-DEMO-FUTURE"],
    ['=HYPERLINK("http://evil.example")', "2026-12-20", "500.00", "=CMD()"],
]


def write_csv(path: Path) -> None:
    buf = io.StringIO()
    csv.writer(buf, lineterminator="\n").writerows([HEADER, *ROWS])
    path.write_text(buf.getvalue(), encoding="utf-8")


def _cell(ref: str, value: str) -> str:
    # Keep everything as inline strings so dates and formula payloads stay literal.
    return f'<c r="{ref}" t="inlineStr"><is><t xml:space="preserve">{escape(value)}</t></is></c>'


def write_xlsx(path: Path) -> None:
    sheet_rows = []
    for r_idx, row in enumerate([HEADER, *ROWS], start=1):
        cells = "".join(_cell(f"{chr(ord('A') + c_idx)}{r_idx}", value) for c_idx, value in enumerate(row))
        sheet_rows.append(f'<row r="{r_idx}">{cells}</row>')
    sheet_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        "<sheetData>" + "".join(sheet_rows) + "</sheetData></worksheet>"
    )
    workbook_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="payouts" sheetId="1" r:id="rId1"/></sheets></workbook>'
    )
    rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>'
        "</Relationships>"
    )
    wb_rels_xml = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        "</Relationships>"
    )
    content_types = (
        '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
        '<Default Extension="xml" ContentType="application/xml"/>'
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>'
        '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>'
        "</Types>"
    )
    with zipfile.ZipFile(path, "w", zipfile.ZIP_DEFLATED) as zf:
        zf.writestr("[Content_Types].xml", content_types)
        zf.writestr("_rels/.rels", rels_xml)
        zf.writestr("xl/workbook.xml", workbook_xml)
        zf.writestr("xl/_rels/workbook.xml.rels", wb_rels_xml)
        zf.writestr("xl/worksheets/sheet1.xml", sheet_xml)


def main() -> None:
    PUBLIC.mkdir(parents=True, exist_ok=True)
    write_csv(PUBLIC / "demo-payout-sheet.csv")
    write_xlsx(PUBLIC / "demo-payout-sheet.xlsx")
    print("Wrote apps/web/public/demo-payout-sheet.csv and .xlsx")


if __name__ == "__main__":
    main()
