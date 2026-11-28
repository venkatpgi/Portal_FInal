"""DMS 5.4.A (gi_a) feed volumes → per-NICU-day ml/kg/d for Form H (PI 2026-11-28).

Mirrors Helper 4 / MinimalMonitoringLog.jsx: sum EF row volume_ml entries on
each sheet (legacy flat cumulative_feed_volume when entries_json is absent),
then derive ml/kg/day with the same effective-weight rule as
effectiveFeedWeightKg (DMS 5.7.A once ≥ birth weight, else birth weight).
"""
from __future__ import annotations

import json
from datetime import date, timedelta
from typing import Any, Iterable

from hospital_course import FULL_FEEDS_ML_KG_DAY


def _feed_ml(raw: Any) -> float | None:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    try:
        n = float(s)
    except (TypeError, ValueError):
        return None
    return n if n == n else None  # NaN guard


def _row_on_sheet(row: dict, record_date: str | None) -> bool:
    if not record_date:
        return True
    d = row.get("date")
    if d is None or d == "":
        return True
    return str(d)[:10] == record_date[:10]


def _gi_a_entry_has_data(entry: dict) -> bool:
    if not isinstance(entry, dict):
        return False
    ignore = {"id", "date", "time", "slot_time"}
    for k, v in entry.items():
        if k in ignore:
            continue
        if v is None:
            continue
        if isinstance(v, str) and not v.strip():
            continue
        return True
    return False


def parse_gi_a_feed_volumes_ml(
    entries_json: Any,
    legacy_cumulative: Any = None,
    record_date: str | None = None,
) -> list[float]:
    """Per-reading EF volumes (ml) for one DMS sheet."""
    values: list[float] = []
    parsed = entries_json
    if isinstance(entries_json, str):
        try:
            parsed = json.loads(entries_json)
        except (TypeError, ValueError):
            parsed = None
    gi_a = (parsed or {}).get("gi_a") if isinstance(parsed, dict) else None
    if isinstance(gi_a, list) and gi_a:
        for e in gi_a:
            if not isinstance(e, dict):
                continue
            if not _row_on_sheet(e, record_date):
                continue
            if not _gi_a_entry_has_data(e):
                continue
            is_new_shape = e.get("status") is not None
            if is_new_shape and e.get("status") != "EF":
                continue
            n = _feed_ml(e.get("volume_ml") if is_new_shape else e.get("cumulative_feed_volume"))
            if n is not None:
                values.append(n)
        return values
    if entries_json is None and legacy_cumulative is not None:
        n = _feed_ml(legacy_cumulative)
        if n is not None:
            values.append(n)
    return values


def sum_gi_a_cumulative_ml(
    entries_json: Any,
    legacy_cumulative: Any = None,
    record_date: str | None = None,
) -> float | None:
    vols = parse_gi_a_feed_volumes_ml(entries_json, legacy_cumulative, record_date)
    if not vols:
        return None
    return sum(vols)


def _weight_at_or_before(mml_rows: Iterable, as_of: str) -> float | None:
    """Latest DMS growth_a weight (kg) on or before as_of (YYYY-MM-DD)."""
    best_key = None
    best_val = None
    for row in mml_rows:
        if not row.entries_json:
            continue
        try:
            parsed = json.loads(row.entries_json) if isinstance(row.entries_json, str) else row.entries_json
        except (TypeError, ValueError):
            continue
        block = (parsed or {}).get("growth_a")
        if not isinstance(block, list):
            continue
        sheet = str(row.record_date)[:10] if row.record_date else None
        for entry in block:
            if not isinstance(entry, dict):
                continue
            raw_date = entry.get("date") or sheet
            entry_date = str(raw_date)[:10] if raw_date else None
            if not entry_date or entry_date > as_of:
                continue
            raw_val = entry.get("weight_g")
            if raw_val in (None, ""):
                continue
            try:
                val = float(raw_val) / 1000.0
            except (TypeError, ValueError):
                continue
            key = (entry_date, entry.get("time") or "")
            if best_key is None or key > best_key:
                best_key = key
                best_val = val
    return best_val


def effective_feed_weight_kg(dms_kg: float | None, birth_weight_kg: float | None) -> float | None:
    if dms_kg is not None and birth_weight_kg is not None:
        return dms_kg if dms_kg >= birth_weight_kg else birth_weight_kg
    return birth_weight_kg if birth_weight_kg is not None else dms_kg


def ml_kg_per_day(cumulative_ml: float | None, weight_kg: float | None) -> float | None:
    if cumulative_ml is None or weight_kg is None or not (weight_kg > 0):
        return None
    return round((cumulative_ml / weight_kg) * 10) / 10


def nicu_day_for_record_date(day1: date | None, record_date: date | None) -> int | None:
    if not day1 or not record_date:
        return None
    return (record_date - day1).days + 1


def dms_feed_ml_kg_by_nicu_day(
    day1: date | None,
    birth_weight_g: float | None,
    mml_rows: list,
) -> dict[int, float]:
    """NICU day → ml/kg/d computed from DMS gi_a alone."""
    if not mml_rows:
        return {}
    birth_kg = (birth_weight_g / 1000.0) if birth_weight_g and birth_weight_g > 0 else None
    out: dict[int, float] = {}
    for row in mml_rows:
        rd = row.record_date
        if not rd:
            continue
        rd_s = rd.isoformat() if hasattr(rd, "isoformat") else str(rd)[:10]
        nicu_day = nicu_day_for_record_date(day1, rd if isinstance(rd, date) else date.fromisoformat(rd_s[:10]))
        if not nicu_day or nicu_day < 1:
            continue
        cum = sum_gi_a_cumulative_ml(
            row.entries_json,
            getattr(row, "cumulative_feed_volume", None),
            rd_s,
        )
        if cum is None:
            continue
        dms_kg = _weight_at_or_before(mml_rows, rd_s)
        w = effective_feed_weight_kg(dms_kg, birth_kg)
        rate = ml_kg_per_day(cum, w)
        if rate is not None:
            out[nicu_day] = rate
    return out


def merge_feed_ml_kg_by_nicu_day(
    day1: date | None,
    birth_weight_g: float | None,
    helper_logs: list,
    mml_rows: list,
) -> list[tuple[int, float]]:
    """Helper 4 saved feed_volume wins; else DMS-derived ml/kg/d per NICU day."""
    dms = dms_feed_ml_kg_by_nicu_day(day1, birth_weight_g, mml_rows)
    merged: dict[int, float] = dict(dms)
    for log in helper_logs:
        d = getattr(log, "nicu_day", None)
        if not d:
            continue
        if getattr(log, "feed_volume_status", None):
            continue
        v = getattr(log, "feed_volume", None)
        if v is not None:
            merged[int(d)] = float(v)
    return sorted((d, v) for d, v in merged.items())


def age_at_full_feeds_ml_kg(helper4: list[tuple[int, float | None]]) -> int | None:
    """First NICU day with feed volume ≥ FULL_FEEDS_ML_KG_DAY → age in days."""
    days = [d for d, v in helper4 if d and v is not None and v >= FULL_FEEDS_ML_KG_DAY]
    return min(days) - 1 if days else None