"""DMS 5.2.D postnatal steroids → Form H steroid_age_days (DOL at first dose)."""
from __future__ import annotations

import json
from datetime import datetime
from typing import Any, Optional

from day_of_life import birth_moment, day_of_life_at
from dms_day_window import combine_local, entry_datetime
from models import BirthResuscitation, MinimalMonitoringDayLog


def _mml_steroid_drug_from_entry(entry: dict) -> Optional[str]:
    if not isinstance(entry, dict):
        return None
    steroids = entry.get("postnatal_steroids")
    if isinstance(steroids, list):
        for v in steroids:
            s = str(v).strip()
            if s:
                return s
    elif isinstance(steroids, str) and steroids.strip():
        return steroids.strip().split(",")[0].strip()
    return None


def _parse_mml_steroid_dose(raw: Any) -> Optional[float]:
    import re

    if raw is None or raw == "":
        return None
    m = re.match(r"^\s*(\d+(?:\.\d+)?)", str(raw))
    return float(m.group(1)) if m else None


def _entry_has_postnatal_steroid(entry: dict) -> bool:
    if not isinstance(entry, dict) or entry.get("stopped") is True:
        return False
    if _mml_steroid_drug_from_entry(entry):
        return True
    return _parse_mml_steroid_dose(entry.get("steroid_dose")) is not None


def _steroid_event_datetime(entry: dict, record_date: Optional[str]) -> Optional[datetime]:
    if not isinstance(entry, dict):
        return None
    dt = entry_datetime(entry, record_date)
    if dt:
        return dt
    rd = (record_date or "").strip()[:10]
    if rd and _entry_has_postnatal_steroid(entry):
        return combine_local(rd, "08:00")
    return None


def first_postnatal_steroid_dol_from_mml(db, enrollment_id: str) -> Optional[int]:
    """Earliest DOL when DMS documents a postnatal steroid dose."""
    birth_row = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )
    if not birth_row or not birth_row.date_of_birth:
        return None
    birth = birth_moment(birth_row.date_of_birth, birth_row.time_of_birth)
    if not birth:
        return None

    earliest: Optional[datetime] = None
    rows = (
        db.query(MinimalMonitoringDayLog)
        .filter(MinimalMonitoringDayLog.enrollment_id == enrollment_id)
        .all()
    )
    for row in rows:
        record_date = getattr(row, "record_date", None)
        saw_json_steroid = False
        data = getattr(row, "entries_json", None)
        if isinstance(data, str):
            try:
                data = json.loads(data)
            except (TypeError, ValueError):
                data = None
        if isinstance(data, dict):
            block = data.get("resp_d")
            if isinstance(block, list):
                for entry in block:
                    if not _entry_has_postnatal_steroid(entry):
                        continue
                    saw_json_steroid = True
                    dt = _steroid_event_datetime(entry, record_date)
                    if dt and (earliest is None or dt < earliest):
                        earliest = dt
        if not saw_json_steroid:
            legacy_drug = (getattr(row, "postnatal_steroids", None) or "").strip()
            legacy_dose = getattr(row, "steroid_dose", None)
            if legacy_drug or (
                legacy_dose is not None and str(legacy_dose).strip() != ""
            ):
                rd = (record_date or "").strip()[:10]
                if rd:
                    dt = combine_local(rd, "08:00")
                    if dt and (earliest is None or dt < earliest):
                        earliest = dt

    if earliest is None:
        return None
    return day_of_life_at(birth, earliest)