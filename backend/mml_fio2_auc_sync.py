"""DMS 5.2.A hourly max FiO₂ → Helper 3 (FiO₂ AUC) write-through on save."""

from __future__ import annotations

import json
import re
from datetime import date
from typing import Any, Dict, List, Optional, Tuple

from sqlalchemy.orm import Session

from mml_resp_a_autofill import parse_resp_a_entries


def _normalize_hhmm(value: Any) -> str:
    s = str(value or "").strip()
    m = re.match(r"^(\d{1,2}):(\d{2})", s)
    if not m:
        return ""
    h, mi = int(m.group(1)), int(m.group(2))
    if h < 0 or h > 23 or mi < 0 or mi > 59:
        return ""
    return f"{h:02d}:{mi:02d}"


def _add_hours_hhmm(hhmm: str, hours: int) -> str:
    base = _normalize_hhmm(hhmm)
    if not base:
        return ""
    h, mi = (int(base[:2]), int(base[3:5]))
    total = (h * 60 + mi + hours * 60) % (24 * 60)
    return f"{total // 60:02d}:{total % 60:02d}"


def default_fio2_start_times(nicu_day: int, birth_time: Any) -> Tuple[str, str]:
    del nicu_day  # same TOB clock each Helper calendar day
    tob = _normalize_hhmm(birth_time)
    if tob:
        return tob, _add_hours_hhmm(tob, 12)
    return "00:00", "12:00"


def _hhmm_to_minutes(hhmm: str) -> Optional[int]:
    m = re.match(r"^(\d{1,2}):(\d{2})$", str(hhmm or "").strip())
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2))
    if h < 0 or h > 23 or mi < 0 or mi > 59:
        return None
    return h * 60 + mi


def _parse_time_range(value: Any) -> Tuple[Optional[int], Optional[int]]:
    s = str(value or "").strip()
    if not s:
        return None, None
    parts = re.split(r"\s*[–—−-]\s*|\s+to\s+", s, flags=re.I)
    parts = [p.strip() for p in parts if p.strip()]

    def to_min(raw: str) -> Optional[int]:
        t = raw.strip()
        m = re.match(r"^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$", t, re.I)
        if not m:
            return _hhmm_to_minutes(t)
        h, mi = int(m.group(1)), int(m.group(2))
        ap = (m.group(3) or "").upper()
        if ap == "PM" and h < 12:
            h += 12
        if ap == "AM" and h == 12:
            h = 0
        if h < 0 or h > 23:
            return None
        return h * 60 + mi

    if len(parts) == 1:
        fm = to_min(parts[0])
        return fm, None
    if len(parts) >= 2:
        return to_min(parts[0]), to_min(parts[1])
    return None, None


def _hourly_from_resp_a_hourly(entries_json: Any) -> List[Dict[str, Any]]:
    entries = entries_json
    if isinstance(entries, str):
        try:
            entries = json.loads(entries)
        except json.JSONDecodeError:
            return []
    if not isinstance(entries, dict):
        return []
    out: List[Dict[str, Any]] = []
    lst = entries.get("resp_a_hourly")
    if not isinstance(lst, list):
        return out
    for row in lst:
        if not isinstance(row, dict):
            continue
        slot = row.get("slot_time") or ""
        fio2 = row.get("max_fio2")
        if fio2 is None or fio2 == "":
            continue
        try:
            fv = float(fio2)
        except (TypeError, ValueError):
            continue
        if fv < 21 or fv > 100:
            continue
        mins = _hhmm_to_minutes(str(slot))
        if mins is None:
            continue
        out.append({"from_min": mins, "to_min": mins + 60, "fio2": fv})
    out.sort(key=lambda x: x["from_min"])
    return out


def _hourly_from_resp_a_slots(entries_json: Any, record_date: str) -> List[Dict[str, Any]]:
    rows = parse_resp_a_entries({"entries_json": entries_json, "record_date": record_date}, record_date)
    out: List[Dict[str, Any]] = []
    for row in rows:
        slot = row.get("slot_time") or ""
        fio2 = row.get("max_fio2")
        if slot and fio2 not in (None, ""):
            mins = _hhmm_to_minutes(str(slot))
            if mins is None:
                continue
            try:
                fv = float(fio2)
            except (TypeError, ValueError):
                continue
            if 21 <= fv <= 100:
                out.append({"from_min": mins, "to_min": mins + 60, "fio2": fv})
            continue
        frm, to = _parse_time_range(row.get("time_range") or row.get("time"))
        if frm is None or to is None or to <= frm:
            continue
        if fio2 in (None, ""):
            continue
        try:
            fv = float(fio2)
        except (TypeError, ValueError):
            continue
        if not (21 <= fv <= 100):
            continue
        out.append({"from_min": frm, "to_min": to, "fio2": fv})
    out.sort(key=lambda x: x["from_min"])
    return out


def collect_mml_fio2_spans(entries_json: Any, record_date: str) -> List[Dict[str, Any]]:
    hourly = _hourly_from_resp_a_hourly(entries_json)
    if hourly:
        return hourly
    return _hourly_from_resp_a_slots(entries_json, record_date)


BOUNDARY_MIN = 12 * 60


def spans_to_fio2_blocks(spans: List[Dict[str, Any]]) -> Tuple[List[Dict[str, Any]], List[Dict[str, Any]]]:
    w1: List[Dict[str, Any]] = []
    w2: List[Dict[str, Any]] = []
    for s in spans:
        fio2 = s["fio2"]
        frm, to = int(s["from_min"]), int(s["to_min"])
        dur_h = round((to - frm) / 60.0, 2)
        if dur_h <= 0:
            continue
        entry = {"fio2": str(int(fio2) if fio2 == int(fio2) else fio2), "dur": str(dur_h), "source": "dms"}
        if to <= BOUNDARY_MIN:
            w1.append(entry)
        elif frm >= BOUNDARY_MIN:
            w2.append(entry)
        else:
            w1.append({**entry, "dur": str(round((BOUNDARY_MIN - frm) / 60.0, 2))})
            w2.append({
                "fio2": entry["fio2"],
                "dur": str(round((to - BOUNDARY_MIN) / 60.0, 2)),
                "source": "dms",
            })
    return w1, w2


def _window_blank(entries: Any) -> bool:
    if not entries or not isinstance(entries, list):
        return True
    if len(entries) == 1:
        e = entries[0] if isinstance(entries[0], dict) else {}
        if str(e.get("fio2") or "").strip() == "":
            return True
    return False


def _window_nurse_edited(entries: Any) -> bool:
    for e in entries or []:
        if not isinstance(e, dict):
            continue
        if str(e.get("fio2") or "").strip() == "":
            continue
        if e.get("source") != "dms":
            return True
    return False


def merge_dms_fio2_logs(
    existing_logs: Any,
    nicu_day: int,
    w1: List[Dict[str, Any]],
    w2: List[Dict[str, Any]],
    birth_time: Any = None,
) -> List[Dict[str, Any]]:
    logs = [dict(x) for x in (existing_logs or []) if isinstance(x, dict)]
    index = {(int(l.get("day") or 0), str(l.get("block") or "")): i for i, l in enumerate(logs)}

    s1, s2 = default_fio2_start_times(nicu_day, birth_time)

    def typed_start(block: str) -> str:
        i = index.get((nicu_day, block))
        return _normalize_hhmm(logs[i].get("start_time")) if i is not None else ""

    def apply(block: str, rows: List[Dict[str, Any]]) -> None:
        if not rows:
            return
        key = (nicu_day, block)
        # A start typed on the other window wins over TOB: the two 12-hour
        # windows stay 12 h apart (same rule as utils/fio2StartTimes.js).
        other = typed_start("12-24h" if block == "0-12h" else "0-12h")
        start_default = _add_hours_hhmm(other, 12) if other else (s1 if block == "0-12h" else s2)
        if key not in index:
            logs.append({
                "day": nicu_day,
                "block": block,
                "start_time": start_default,
                "entries": rows,
            })
            index[key] = len(logs) - 1
            return
        cur = logs[index[key]]
        if not str(cur.get("start_time") or "").strip() and start_default:
            cur["start_time"] = start_default
        entries = list(cur.get("entries") or [])
        if _window_nurse_edited(entries):
            return
        if _window_blank(entries) or all(isinstance(e, dict) and e.get("source") == "dms" for e in entries):
            cur["entries"] = rows
        # else: mixed — leave untouched

    apply("0-12h", w1)
    apply("12-24h", w2)
    return logs


def nicu_day_for_calendar(day1: date, record_date: date) -> Optional[int]:
    if not day1 or not record_date:
        return None
    n = (record_date - day1).days + 1
    return n if n >= 1 else 1


def sync_fio2_auc_from_minimal_monitoring(
    db: Session,
    enrollment_id: str,
    record_date: str,
    entries_json: Any,
) -> None:
    from models import BirthResuscitation, FiO2AUC

    try:
        rec_d = date.fromisoformat(str(record_date).strip()[:10])
    except (TypeError, ValueError):
        return

    birth = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )
    if not birth or not birth.date_of_birth:
        return
    day1 = birth.date_of_birth
    nicu_day = nicu_day_for_calendar(day1, rec_d)
    if nicu_day is None:
        return

    spans = collect_mml_fio2_spans(entries_json, str(record_date)[:10])
    if not spans:
        return

    w1, w2 = spans_to_fio2_blocks(spans)
    if not w1 and not w2:
        return

    record = (
        db.query(FiO2AUC)
        .filter(FiO2AUC.enrollment_id == enrollment_id)
        .order_by(FiO2AUC.created_at.desc())
        .first()
    )
    if record is None:
        record = FiO2AUC(enrollment_id=enrollment_id, fio2_logs=[])
        db.add(record)

    tob = birth.time_of_birth if birth else None
    record.fio2_logs = merge_dms_fio2_logs(
        record.fio2_logs, nicu_day, w1, w2, birth_time=tob
    )
    # Totals follow the logs (audit 2026-12-07: they stayed behind until the
    # page was next opened and autosaved).
    from fio2_auc_rules import fio2_totals
    for k, v in fio2_totals(record.fio2_logs).items():
        setattr(record, k, v)