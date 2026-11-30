"""Sheet days (PI 2026-11-30): the DMS and Helpers follow the NICU paper flow
sheet, 08:00 to 08:00, named by the date the sheet starts.

The first sheet is the one the baby is born into:
  born at or after 08:00 -> the sheet of the date of birth (birth to next 08:00)
  born before 08:00      -> the sheet of the day before (birth to 08:00 on the
                            date of birth; option B, as the ward does on paper)

Sheet N (the stored nicu_day) = first sheet date + (N - 1). Age is separate:
day of life, PMA, length of stay and follow-up count from the date (and time)
of birth, never from sheets.

Same rule in frontend-app/src/utils/sheetDay.js: keep the two in step.
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta
from typing import Any, Optional

SHEET_START_HOUR = 8


def birth_hour(tob: Any) -> Optional[int]:
    """Hour of a time of birth (time, datetime or 'HH:MM[:SS]'), or None."""
    if tob is None or tob == "":
        return None
    if isinstance(tob, (time, datetime)):
        return tob.hour
    s = str(tob).strip()
    if len(s) >= 4 and ":" in s:
        try:
            h = int(s.split(":")[0])
        except ValueError:
            return None
        return h if 0 <= h <= 23 else None
    return None


def first_sheet_date(dob: Optional[date], tob: Any = None) -> Optional[date]:
    """Date of the sheet the baby is born into. Unknown time of birth = the
    date of birth (as before)."""
    if dob is None:
        return None
    if isinstance(dob, datetime):
        dob = dob.date()
    h = birth_hour(tob)
    if h is not None and h < SHEET_START_HOUR:
        return dob - timedelta(days=1)
    return dob


def sheet_date(first: Optional[date], nicu_day: Optional[int]) -> Optional[date]:
    if first is None or nicu_day is None or int(nicu_day) < 1:
        return None
    return first + timedelta(days=int(nicu_day) - 1)


def sheet_number(first: Optional[date], on: Optional[date]) -> Optional[int]:
    if first is None or on is None:
        return None
    if isinstance(on, datetime):
        on = on.date()
    return (on - first).days + 1


def first_sheet_for(birth_row) -> Optional[date]:
    """First sheet date from a Form B row (BirthResuscitation) or None."""
    if birth_row is None:
        return None
    return first_sheet_date(getattr(birth_row, "date_of_birth", None), getattr(birth_row, "time_of_birth", None))
