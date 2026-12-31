"""Dependency-free .xlsx reader for the payout sheet importer.

Reads the first worksheet of an .xlsx (Office Open XML) workbook using only the
standard library (zipfile + xml.etree). Returns rows of string cells so the
existing CSV parser / conflict engine can evaluate them unchanged.
"""
from __future__ import annotations

import io
import re
import zipfile
from datetime import date, timedelta
from xml.etree import ElementTree as ET

from ..errors import api_error

_DATE_HEADERS = {
    "paid_date",
    "paid date",
    "date",
    "payment_date",
    "paid_on",
    "paid on",
}

_EXCEL_EPOCH = date(1899, 12, 30)


def _local(tag: str) -> str:
    return tag.rsplit("}", 1)[-1]


def _col_index(ref: str) -> int:
    letters = re.match(r"[A-Za-z]+", ref or "")
    if not letters:
        return 0
    idx = 0
    for ch in letters.group(0).upper():
        idx = idx * 26 + (ord(ch) - ord("A") + 1)
    return idx - 1


def _excel_serial_to_iso(serial_text: str) -> str:
    try:
        value = float(serial_text)
    except ValueError:
        return serial_text
    if value <= 0 or value > 2958465:
        return serial_text
    return (_EXCEL_EPOCH + timedelta(days=int(value))).isoformat()


def xlsx_bytes_to_rows(data: bytes) -> list[list[str]]:
    if not data or not data.startswith(b"PK"):
        raise api_error(422, "INVALID_XLSX", "File is not a valid .xlsx workbook")
    try:
        archive = zipfile.ZipFile(io.BytesIO(data))
    except zipfile.BadZipFile as exc:
        raise api_error(422, "INVALID_XLSX", "File is not a valid .xlsx workbook") from exc

    with archive:
        names = set(archive.namelist())
        shared: list[str] = []
        if "xl/sharedStrings.xml" in names:
            root = ET.fromstring(archive.read("xl/sharedStrings.xml"))
            for si in root:
                if _local(si.tag) != "si":
                    continue
                parts = [node.text or "" for node in si.iter() if _local(node.tag) == "t"]
                shared.append("".join(parts))

        sheet_name = next(
            (n for n in sorted(names) if n.startswith("xl/worksheets/sheet") and n.endswith(".xml")),
            None,
        )
        if sheet_name is None:
            raise api_error(422, "INVALID_XLSX", "Workbook contains no worksheet")
        try:
            sheet = ET.fromstring(archive.read(sheet_name))
        except ET.ParseError as exc:
            raise api_error(422, "INVALID_XLSX", "Could not read worksheet XML") from exc

    rows: list[list[str]] = []
    header_width = 0
    date_cols: set[int] = set()
    for row_el in sheet.iter():
        if _local(row_el.tag) != "row":
            continue
        cells: dict[int, str] = {}
        for cell in row_el:
            if _local(cell.tag) != "c":
                continue
            idx = _col_index(cell.attrib.get("r", ""))
            ctype = cell.attrib.get("t", "")
            value = ""
            if ctype == "inlineStr":
                parts = [node.text or "" for node in cell.iter() if _local(node.tag) == "t"]
                value = "".join(parts)
            else:
                v_el = next((n for n in cell if _local(n.tag) == "v"), None)
                raw = (v_el.text or "") if v_el is not None else ""
                if ctype == "s":
                    try:
                        value = shared[int(raw)]
                    except (ValueError, IndexError):
                        value = ""
                elif ctype == "b":
                    value = "TRUE" if raw.strip() == "1" else "FALSE"
                else:
                    value = raw
                    if idx in date_cols and ctype in ("", "n"):
                        value = _excel_serial_to_iso(raw)
            cells[idx] = value
        if not cells:
            continue
        width = max(cells) + 1
        current = [cells.get(i, "") for i in range(width)]
        if not rows:
            header_width = width
            norm = [re.sub(r"\s+", " ", (c or "").replace("\ufeff", "").strip().lower()) for c in current]
            date_cols = {i for i, h in enumerate(norm) if h in _DATE_HEADERS}
        rows.append(current)

    if not rows:
        return []
    # Normalise row widths so the CSV writer produces a rectangular table.
    width = max(header_width, max(len(r) for r in rows))
    return [r + [""] * (width - len(r)) for r in rows]
