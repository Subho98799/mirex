from __future__ import annotations

import re
from datetime import date
from typing import Any

# Default proof stages per campaign. The order screenshot is always required at order
# submission; review/rating and seller feedback are collected after delivery.
DEFAULT_PROOF_REQUIREMENTS: dict[str, dict[str, bool]] = {
    "order": {"enabled": True, "required": True},
    "review": {"enabled": True, "required": True},
    "final_no_return": {"enabled": True, "required": True},
    "seller_feedback": {"enabled": True, "required": False},
}

CUSTOM_FIELD_TYPES = ("text", "textarea", "number", "date", "url", "select")
FIELD_KEY_RE = re.compile(r"^[a-z][a-z0-9_]{1,39}$")
NUMBER_RE = re.compile(r"^-?\d+(\.\d+)?$")
DATE_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")
URL_RE = re.compile(r"^https?://", re.IGNORECASE)
MAX_CUSTOM_FIELDS = 30


def normalize_proof_requirements(raw: Any) -> dict[str, dict[str, bool]]:
    """Merge stored per-stage config with defaults and coerce booleans."""
    result = {stage: dict(cfg) for stage, cfg in DEFAULT_PROOF_REQUIREMENTS.items()}
    if isinstance(raw, dict):
        for stage, cfg in raw.items():
            if stage not in result or not isinstance(cfg, dict):
                continue
            enabled = bool(cfg.get("enabled", result[stage]["enabled"]))
            required = bool(cfg.get("required", result[stage]["required"]))
            result[stage]["enabled"] = enabled
            result[stage]["required"] = required and enabled
    # The order screenshot is mandatory: an order cannot be submitted without it.
    result["order"] = {"enabled": True, "required": True}
    return result


def validate_custom_fields(raw: Any) -> list[dict[str, Any]]:
    """Validate and normalise mediator-defined deal fields. Raises ValueError on bad input."""
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError("custom_fields must be a list")
    if len(raw) > MAX_CUSTOM_FIELDS:
        raise ValueError(f"At most {MAX_CUSTOM_FIELDS} custom fields are allowed")
    seen: set[str] = set()
    cleaned: list[dict[str, Any]] = []
    for i, item in enumerate(raw):
        if not isinstance(item, dict):
            raise ValueError(f"Custom field #{i + 1} must be an object")
        key = str(item.get("key") or "").strip().lower()
        if not FIELD_KEY_RE.match(key):
            raise ValueError(f"Custom field #{i + 1} key must be 2-40 lowercase letters, digits or underscores")
        if key in seen:
            raise ValueError(f"Duplicate custom field key: {key}")
        seen.add(key)
        label = str(item.get("label") or "").strip()
        if not label or len(label) > 80:
            raise ValueError(f"Custom field {key} needs a label of 1-80 characters")
        field_type = str(item.get("field_type") or "text").strip().lower()
        if field_type not in CUSTOM_FIELD_TYPES:
            raise ValueError(f"Custom field {key} type must be one of {', '.join(CUSTOM_FIELD_TYPES)}")
        entry: dict[str, Any] = {
            "key": key,
            "label": label,
            "field_type": field_type,
            "required": bool(item.get("required", False)),
        }
        placeholder = str(item.get("placeholder") or "").strip()
        if placeholder:
            entry["placeholder"] = placeholder[:120]
        if field_type == "select":
            options = item.get("options")
            if not isinstance(options, list) or not options:
                raise ValueError(f"Custom field {key} needs at least one option")
            cleaned_options: list[str] = []
            for opt in options:
                text = str(opt).strip()
                if not text or len(text) > 60:
                    raise ValueError(f"Custom field {key} options must be 1-60 characters")
                if text not in cleaned_options:
                    cleaned_options.append(text)
            if len(cleaned_options) > 30:
                raise ValueError(f"Custom field {key} can have at most 30 options")
            entry["options"] = cleaned_options
        cleaned.append(entry)
    return cleaned


def validate_custom_values(defs: list[dict[str, Any]], values: Any) -> dict[str, str]:
    """Validate buyer-supplied custom field values against the campaign definitions."""
    if values is None:
        values = {}
    if not isinstance(values, dict):
        raise ValueError("custom_field_values must be an object")
    cleaned: dict[str, str] = {}
    for d in defs:
        key = d["key"]
        raw = values.get(key)
        text = "" if raw is None else str(raw).strip()
        if not text:
            if d.get("required"):
                raise ValueError(f"{d['label']} is required")
            continue
        ftype = d["field_type"]
        if ftype == "number":
            if not NUMBER_RE.match(text):
                raise ValueError(f"{d['label']} must be a number")
        elif ftype == "date":
            if not DATE_RE.match(text):
                raise ValueError(f"{d['label']} must be a date (YYYY-MM-DD)")
            try:
                date.fromisoformat(text)
            except ValueError:
                raise ValueError(f"{d['label']} must be a valid date")
        elif ftype == "url":
            if not URL_RE.match(text):
                raise ValueError(f"{d['label']} must be an http(s) URL")
        elif ftype == "select":
            if text not in d.get("options", []):
                raise ValueError(f"{d['label']} must be one of the listed options")
        limit = 2000 if ftype == "textarea" else 500
        if len(text) > limit:
            raise ValueError(f"{d['label']} must be at most {limit} characters")
        cleaned[key] = text
    return cleaned
