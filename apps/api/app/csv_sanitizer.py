from __future__ import annotations

import csv
import io
import re
from typing import Any, Iterable, Iterator, Sequence

FORMULA_PREFIXES: tuple[str, ...] = ("=", "+", "-", "@", "\t", "\r")


def is_formula_injection(value: Any) -> bool:
    """True when a spreadsheet cell could be interpreted as a formula/DDE payload."""
    if value is None:
        return False
    text = value if isinstance(value, str) else str(value)
    if not text:
        return False
    if text[0] in FORMULA_PREFIXES:
        return True
    # Excel trims leading spaces in some locales; treat " =CMD()" as hostile too.
    stripped = text.lstrip(" ")
    return bool(stripped) and stripped[0] in FORMULA_PREFIXES


def sanitize_cell(value: Any) -> str:
    """Neutralize spreadsheet formula injection by prefixing a single apostrophe."""
    if value is None:
        return ""
    if isinstance(value, bool):
        text = "true" if value else "false"
    elif isinstance(value, str):
        text = value
    else:
        text = str(value)
    if is_formula_injection(text):
        return "'" + text
    return text


def sanitize_row(row: Iterable[Any]) -> list[str]:
    return [sanitize_cell(cell) for cell in row]


def rows_to_csv_bytes(header: Sequence[Any], rows: Iterable[Sequence[Any]]) -> bytes:
    buf = io.StringIO(newline="")
    writer = csv.writer(buf, quoting=csv.QUOTE_MINIMAL, lineterminator="\r\n")
    writer.writerow(sanitize_row(header))
    for row in rows:
        writer.writerow(sanitize_row(row))
    return buf.getvalue().encode("utf-8")


def iter_csv_bytes(header: Sequence[Any], rows: Iterable[Sequence[Any]]) -> Iterator[bytes]:
    """Streaming CSV: yields header then one row per chunk, all cells sanitized."""
    buf = io.StringIO(newline="")
    writer = csv.writer(buf, quoting=csv.QUOTE_MINIMAL, lineterminator="\r\n")
    writer.writerow(sanitize_row(header))
    yield buf.getvalue().encode("utf-8")
    buf.seek(0)
    buf.truncate(0)
    for row in rows:
        writer.writerow(sanitize_row(row))
        yield buf.getvalue().encode("utf-8")
        buf.seek(0)
        buf.truncate(0)


_SAFE_NAME_RE = re.compile(r"[^A-Za-z0-9._-]+")


def safe_download_filename(name: str, fallback: str = "mirex-export.csv") -> str:
    """ASCII-safe attachment filename (no quotes, CR/LF, or path separators)."""
    cleaned = _SAFE_NAME_RE.sub("_", (name or "").strip()).strip("._")
    if not cleaned:
        cleaned = fallback
    if not cleaned.lower().endswith(".csv"):
        cleaned += ".csv"
    return cleaned[:120]
