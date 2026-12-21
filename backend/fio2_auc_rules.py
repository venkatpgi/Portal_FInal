"""Form J (FiO2 AUC) server rules (audit 2026-12-07).

1. Totals come from the saved logs, not from the client. The page sent its
   own totals and the server stored them as given, so a tablet save without
   totals wiped them, any number (a negative AUC, a 500 % mean) was kept, and
   the DMS write-through (mml_fio2_auc_sync.py) changed the logs but left the
   totals behind. Same formula as FiO2AUC.jsx:
     AUC        = sum(FiO2 / 100 x hours)
     mean FiO2  = AUC / hours logged x 100              (one decimal)
     excess AUC = max(0, AUC - 0.21 x hours logged)     (two decimals)

2. Each changed window is checked: block "0-12h" / "12-24h", day 1 up to the
   baby's current day, every duration more than 0 and at most 12 h, and a
   window's rows together at most 12 h. FiO2 itself (21-100 %) is checked by
   range_rules.py. A window saved before this rule never blocks a save.
"""
from __future__ import annotations

from datetime import date

BLOCKS = ("0-12h", "12-24h")
WINDOW_HOURS = 12.0
_SLACK = 0.01


def _num(v):
    try:
        n = float(str(v).strip())
    except (TypeError, ValueError):
        return None
    return n if n == n else None   # NaN


def _rows(log) -> list[dict]:
    rows = log.get("entries") if isinstance(log, dict) else None
    if isinstance(rows, list):
        return [r for r in rows if isinstance(r, dict)]
    # an older single-value shape: {day, block, fio2, dur}
    return [log] if isinstance(log, dict) and ("fio2" in log or "dur" in log) else []


def fio2_totals(logs) -> dict:
    auc = hours = 0.0
    for log in logs or []:
        for r in _rows(log):
            f, d = _num(r.get("fio2")), _num(r.get("dur"))
            if d is None or d <= 0:
                continue
            hours += d
            auc += (f or 0) / 100 * d
    return {
        "total_auc": round(auc, 3),
        "mean_daily_fio2": round(auc / hours * 100, 1) if hours > 0 else 0.0,
        "excess_o2_auc": round(max(0.0, auc - 0.21 * hours), 2),
    }


def oxygen_exposure(logs):
    """Form H Q49 "Integrated Oxygen Exposure" (2026-12-17, unit chosen by the
    user): area under the FiO2 curve in % x hours, i.e. sum(FiO2 % x hours)
    over every row of every day on the Oxygen Related Outcomes sheets (Form J,
    08:00 to 08:00, no day cap). 40 % for 7 days = 6720. Same rows as
    fio2_totals (total_auc x 100), one decimal. None when no hours are
    logged, so a record without sheets keeps what it had. Same formula as
    frontend-app/src/utils/oxygenExposure.js."""
    hours = pct_hours = 0.0
    for log in logs or []:
        for r in _rows(log):
            f, d = _num(r.get("fio2")), _num(r.get("dur"))
            if d is None or d <= 0:
                continue
            hours += d
            pct_hours += (f or 0) * d
    return round(pct_hours, 1) if hours > 0 else None


ROOM_AIR_PCT = 21


def oxygen_exposure_parts(logs):
    """Q49 both ways (PI 2026-12-21: "let us calculate both way"), from the same
    rows as oxygen_exposure: total = sum(FiO2 % x hours), 21 % included (Q49);
    hours = hours logged; above_air = sum((FiO2 % - 21) x hours), the oxygen
    above room air (a FiO2 at or below 21 % adds 0). Also total - 21 x hours
    when every row has a FiO2. None when no hours are logged. Same formula as
    frontend-app/src/utils/oxygenExposure.js (oxygenExposureParts)."""
    hours = pct_hours = above = 0.0
    for log in logs or []:
        for r in _rows(log):
            f, d = _num(r.get("fio2")), _num(r.get("dur"))
            if d is None or d <= 0:
                continue
            hours += d
            pct_hours += (f or 0) * d
            if f is not None:
                above += max(f - ROOM_AIR_PCT, 0) * d
    if hours <= 0:
        return None
    return {"total": round(pct_hours, 1), "hours": round(hours, 1), "above_air": round(above, 1)}


def _key(log) -> tuple:
    return (str(log.get("day")), str(log.get("block") or ""))


def fio2_log_errors(old_logs, new_logs, dob: date | None, today: date) -> list[str]:
    old = {_key(l): l for l in (old_logs or []) if isinstance(l, dict)}
    last_day = (today - dob).days + 2 if dob else None   # +1 day: sheets run 08:00 to 08:00
    errs: list[str] = []
    for log in new_logs or []:
        if not isinstance(log, dict) or old.get(_key(log)) == log:
            continue
        rows = _rows(log)
        if not any(str(r.get("fio2") or "").strip() or str(r.get("dur") or "").strip() for r in rows):
            continue   # an empty window (cleared or a stub) is always fine
        block = str(log.get("block") or "")
        day = _num(log.get("day"))
        where = f"Day {log.get('day')}, {block or 'no window'}"
        if block not in BLOCKS:
            errs.append(f"{where}: the window must be 0-12h or 12-24h.")
            continue
        if day is None or day != int(day) or day < 1:
            errs.append(f"{where}: the day must be 1 or more.")
            continue
        if last_day is not None and day > last_day:
            errs.append(f"{where}: this day has not come yet (the baby is on day {last_day - 1}).")
            continue
        total = 0.0
        for r in rows:
            raw = str(r.get("dur") or "").strip()
            if not raw:
                continue
            d = _num(raw)
            if d is None or d <= 0 or d > WINDOW_HOURS:
                errs.append(f"{where}: a duration of {raw} h is not possible (more than 0, at most 12 h).")
                break
            total += d
        else:
            if total > WINDOW_HOURS + _SLACK:
                errs.append(f"{where}: the rows add up to {total:g} h; a window holds at most 12 h.")
    return errs
