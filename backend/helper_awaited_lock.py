"""Block Helper day lock when any field is still "Result Awaited"."""

from __future__ import annotations

import json
from typing import Any, List, Sequence

RESULT_AWAITED = "Result Awaited"


def _is_awaited(raw: Any) -> bool:
    if raw is None:
        return False
    return str(raw).strip() == RESULT_AWAITED


def _readings_awaited(raw_json: Any, value_key: str) -> bool:
    if not raw_json:
        return False
    try:
        rows = json.loads(raw_json) if isinstance(raw_json, str) else raw_json
    except (TypeError, json.JSONDecodeError):
        return False
    if not isinstance(rows, list):
        return False
    for row in rows:
        if isinstance(row, dict) and _is_awaited(row.get(value_key)):
            return True
    return False


def infect_gi_hema_awaited_labels(record: Any) -> List[str]:
    checks = (
        ("blood_culture_status", "Blood culture (Result Awaited)"),
        ("hb_value_status", "Hb value (Result Awaited)"),
        ("peak_tsb_status", "Peak TSB (Result Awaited)"),
    )
    return [label for attr, label in checks if _is_awaited(getattr(record, attr, None))]


def metab_renal_vasc_eye_awaited_labels(record: Any) -> List[str]:
    labels: List[str] = []
    scalar = (
        ("lowest_glucose", "Lowest glucose"),
        ("highest_glucose", "Highest glucose"),
        ("sodium_value", "Sodium"),
        ("potassium_value", "Potassium"),
        ("ionized_calcium_value", "Ionized calcium"),
        ("creatinine_value", "Serum creatinine"),
    )
    for attr, name in scalar:
        if _is_awaited(getattr(record, attr, None)):
            labels.append(f"{name} (Result Awaited)")
    if _readings_awaited(getattr(record, "ph_readings_json", None), "ph"):
        labels.append("pH reading (Result Awaited)")
    for attr, name, key in (
        ("sodium_readings_json", "Sodium reading", "value"),
        ("potassium_readings_json", "Potassium reading", "value"),
        ("calcium_readings_json", "Calcium reading", "value"),
    ):
        if _readings_awaited(getattr(record, attr, None), key):
            labels.append(f"{name} (Result Awaited)")
    return labels


def resp_cv_neuro_awaited_labels(_record: Any) -> List[str]:
    return []


def refuse_lock_if_awaited(labels: Sequence[str]) -> None:
    from fastapi import HTTPException

    if labels:
        detail = (
            "Cannot lock this day while a result is still marked "
            f'"Result Awaited": {", ".join(labels)}'
        )
        raise HTTPException(status_code=422, detail=detail)