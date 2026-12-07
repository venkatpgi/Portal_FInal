"""Form K (external hospital visit) server checks (audit 2026-12-07).

Nothing was checked: a visit at 5 or 99 weeks, a death before birth or next
year, a time of death "25:99", and dates of diagnosis in the future all saved.

  visit week      22-60 weeks PMA, and not below the gestation at birth
  every date      not before the date of birth, not after today
  time of death   HH:MM; with its date not in the future (5-min grace) and
                  not before the time of birth

Only values that change are checked, so a visit saved before this rule
still saves.
"""
from __future__ import annotations

from datetime import date, datetime, time

from discharge_rules import FUTURE_GRACE, parse_hhmm

MIN_WEEKS, MAX_WEEKS = 22, 60

DATES = {
    "death_date": "Date of death",
    "resp_support_date": "Respiratory support date",
    "nec_date": "NEC date of diagnosis",
    "ivh_right_date": "IVH (right) date", "ivh_left_date": "IVH (left) date",
    "cpvl_right_date": "cPVL (right) date", "cpvl_left_date": "cPVL (left) date",
    "treat_date_right": "ROP treatment date (right)", "treat_date_left": "ROP treatment date (left)",
    "completion_date": "Completion date",
}


def _as_date(v):
    if v is None or isinstance(v, date):
        return v
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        return None


def visit_week_error(weeks: int, birth_ga_weeks: int | None) -> str | None:
    if weeks < MIN_WEEKS or weeks > MAX_WEEKS:
        return f"Visit at {weeks} weeks PMA is not possible (allowed {MIN_WEEKS}-{MAX_WEEKS})."
    if birth_ga_weeks and weeks < birth_ga_weeks:
        return f"Visit at {weeks} weeks PMA is before birth (born at {birth_ga_weeks} weeks)."
    return None


def visit_errors(new: dict, old: dict, dob: date | None, tob: time | None, now: datetime) -> list[str]:
    errs: list[str] = []
    for field, label in DATES.items():
        if new.get(field) == old.get(field):
            continue
        d = _as_date(new.get(field))
        if not d:
            continue
        if d > now.date():
            errs.append(f"{label} cannot be in the future.")
        elif dob and d < dob:
            errs.append(f"{label} cannot be before the date of birth ({dob:%d/%m/%Y}).")
    if (new.get("death_time"), new.get("death_date")) != (old.get("death_time"), old.get("death_date")):
        raw = new.get("death_time")
        if raw not in (None, ""):
            t = parse_hhmm(raw)
            d = _as_date(new.get("death_date"))
            if t is None:
                errs.append("Time of death must be HH:MM (24 h).")
            elif d and not errs:
                at = datetime.combine(d, t)
                if at > now + FUTURE_GRACE:
                    errs.append("Date & time of death cannot be in the future.")
                elif dob and tob and at < datetime.combine(dob, tob):
                    errs.append("Time of death cannot be before the time of birth "
                                f"({datetime.combine(dob, tob):%d/%m/%Y %H:%M}).")
    return errs
