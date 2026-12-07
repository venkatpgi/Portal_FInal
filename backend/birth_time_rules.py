"""Form B date / time of birth checks on the server (audit 2026-12-07).

The web refuses a birth in the future or before the Form A screening
(clinicalDateBounds.js), but the server took both, so the tablet app or an
old browser tab could save them. Checked only when the birth date or time
CHANGES, so a record saved before this rule still autosaves. Times are IST
wall clock, naive, like the rest of the project.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta

FUTURE_GRACE = timedelta(minutes=5)     # tablet / server clock drift


def birth_time_error(dob: date | None, tob: time | None,
                     screened_at: datetime | None, now: datetime) -> str | None:
    if not dob:
        return None
    born = datetime.combine(dob, tob or time(0, 0))
    if dob > now.date() or (tob and born > now + FUTURE_GRACE):
        return "Date & time of birth cannot be in the future."
    if screened_at and tob and born < screened_at.replace(second=0, microsecond=0):
        return ("Date & time of birth cannot be before the screening date & time on Form A "
                f"({screened_at:%d/%m/%Y %H:%M}). Check the birth time, or correct Form A first.")
    if screened_at and not tob and dob < screened_at.date():
        return (f"Date of birth cannot be before the screening date on Form A ({screened_at:%d/%m/%Y}).")
    return None
