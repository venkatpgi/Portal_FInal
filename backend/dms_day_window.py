"""DMS NICU sheet window: 08:00 on anchor date → 08:00 next calendar day (local).

record_date on each row is the anchor (same calendar date as Helper NICU day).
"""
from __future__ import annotations

import re
from datetime import date, datetime, timedelta
from typing import Any, Optional

DMS_DAY_START_HOUR = 8


def _norm_ymd(raw: Any) -> Optional[str]:
    if raw is None or raw == "":
        return None
    s = str(raw).strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}", s):
        return s[:10]
    return s[:10] if len(s) >= 10 else None


def _parse_hm(hm: Any) -> Optional[tuple[int, int]]:
    if hm is None:
        return None
    m = re.match(r"^(\d{1,2}):(\d{2})", str(hm).strip())
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2))
    if h < 0 or h > 23 or mi < 0 or mi > 59:
        return None
    return h, mi


def combine_local(ymd: str, hm: str) -> Optional[datetime]:
    y = _norm_ymd(ymd)
    t = _parse_hm(hm)
    if not y or not t:
        return None
    try:
        return datetime.strptime(f"{y} {t[0]:02d}:{t[1]:02d}", "%Y-%m-%d %H:%M")
    except ValueError:
        return None


def prev_ymd(ymd: str) -> Optional[str]:
    y = _norm_ymd(ymd)
    if not y:
        return None
    return (date.fromisoformat(y) - timedelta(days=1)).isoformat()


def next_ymd(ymd: str) -> Optional[str]:
    y = _norm_ymd(ymd)
    if not y:
        return None
    return (date.fromisoformat(y) + timedelta(days=1)).isoformat()


def _eight_on(ymd: str) -> Optional[datetime]:
    return combine_local(ymd, f"{DMS_DAY_START_HOUR:02d}:00")


def window_start(anchor_ymd: str, dob_ymd: Optional[str] = None, tob_hm: Optional[str] = None) -> Optional[datetime]:
    anchor = _norm_ymd(anchor_ymd)
    if not anchor:
        return None
    dob = _norm_ymd(dob_ymd) if dob_ymd else None
    if dob and anchor == dob:
        eight = _eight_on(anchor)
        if tob_hm:
            bt = combine_local(anchor, tob_hm)
            if bt and eight:
                if bt < eight:
                    return bt
                return bt
        return eight
    prev = prev_ymd(anchor)
    if prev:
        return _eight_on(prev)
    return _eight_on(anchor)


def window_end(anchor_ymd: str, dob_ymd: Optional[str] = None, tob_hm: Optional[str] = None) -> Optional[datetime]:
    anchor = _norm_ymd(anchor_ymd)
    if not anchor:
        return None
    dob = _norm_ymd(dob_ymd) if dob_ymd else None
    if dob and anchor == dob:
        eight = _eight_on(anchor)
        if tob_hm:
            bt = combine_local(anchor, tob_hm)
            if bt and eight and bt >= eight:
                nxt = next_ymd(anchor)
                return combine_local(nxt, f"{DMS_DAY_START_HOUR:02d}:00") if nxt else None
        return eight
    # Each helper calendar day ends at 08:00 on that anchor date (exclusive).
    return _eight_on(anchor)


def entry_datetime(entry: dict, stored_record_date: Optional[str]) -> Optional[datetime]:
    if not isinstance(entry, dict):
        return None
    raw_d = entry.get("date")
    ymd = _norm_ymd(raw_d) if raw_d not in (None, "") else _norm_ymd(stored_record_date)
    hm = entry.get("time") or entry.get("slot_time")
    if not ymd or not hm:
        return None
    return combine_local(ymd, hm)


def entry_in_window(
    anchor_ymd: str,
    entry: dict,
    stored_record_date: Optional[str],
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> bool:
    """True if reading belongs to the 8am–8am sheet anchored on anchor_ymd."""
    anchor = _norm_ymd(anchor_ymd)
    stored = _norm_ymd(stored_record_date)
    if not anchor:
        return False
    start = window_start(anchor, dob_ymd, tob_hm)
    end = window_end(anchor, dob_ymd, tob_hm)
    if not start or not end:
        return stored == anchor

    dt = entry_datetime(entry, stored_record_date)
    if dt:
        return start <= dt < end

    # No parseable time — match entry calendar date to anchor, or legacy flat row on anchor sheet.
    ed = _norm_ymd(entry.get("date"))
    if ed == anchor:
        return True
    return stored == anchor


def entry_in_helper_window(
    helper_calendar_ymd: str,
    entry: dict,
    stored_record_date: Optional[str],
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> bool:
    return entry_in_window(helper_calendar_ymd, entry, stored_record_date, dob_ymd, tob_hm)


def mml_row_may_contain_helper_window(helper_calendar_ymd: str, stored_record_date: Optional[str]) -> bool:
    anchor = _norm_ymd(helper_calendar_ymd)
    stored = _norm_ymd(stored_record_date)
    if not anchor or not stored:
        return False
    if stored == anchor:
        return True
    return stored == next_ymd(anchor)