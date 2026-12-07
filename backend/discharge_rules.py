"""Form H discharge date / date and time of death checks (audit 2026-12-07).

Form H's discharge date is the discharge date everywhere (helper cut-off,
death/alive checks, Form I), but neither the web nor the server checked it:
a date before birth, a date in the future, or a time of death later today
all saved. Checked only when the outcome, the date or the time CHANGES, so a
record saved before this rule still saves. Times are IST wall clock, naive.
"""
from __future__ import annotations

import re
from datetime import date, datetime, time, timedelta

FUTURE_GRACE = timedelta(minutes=5)     # tablet / server clock drift
_HHMM = re.compile(r"^\s*(\d{1,2}):(\d{2})")


def parse_hhmm(raw) -> time | None:
    m = _HHMM.match(str(raw or ""))
    if not m:
        return None
    h, mi = int(m.group(1)), int(m.group(2))
    return time(h, mi) if h < 24 and mi < 60 else None


def discharge_error(outcome: str | None, discharge_date: date | None, death_time,
                    dob: date | None, tob: time | None, now: datetime) -> str | None:
    died = outcome == "Died"
    what = "Date of death" if died else "Discharge date"
    if discharge_date:
        if discharge_date > now.date():
            return f"{what} cannot be in the future."
        if dob and discharge_date < dob:
            return f"{what} cannot be before the date of birth ({dob:%d/%m/%Y}, Form B)."
    if died and death_time not in (None, ""):
        t = parse_hhmm(death_time)
        if t is None:
            return "Time of death must be HH:MM (24 h)."
        if discharge_date:
            died_at = datetime.combine(discharge_date, t)
            if died_at > now + FUTURE_GRACE:
                return "Date & time of death cannot be in the future."
            if dob and tob and died_at < datetime.combine(dob, tob):
                return ("Date & time of death cannot be before the date & time of birth "
                        f"({datetime.combine(dob, tob):%d/%m/%Y %H:%M}, Form B).")
    return None
