"""Site enrolment hours (PI 2026-12-01).

A site that enrols only part of the day (staff shortage) records its hours
here. An eligible birth in the Log of All Births whose time of birth falls
outside those hours, with no Form A, is not a missed screening: it gets the
reason OUTSIDE_HOURS_REASON (shown, never written into the row), raises no
BIRTH_PRETERM_NO_FORM_A query, and is counted on its own line in the
"Eligible births to consent" report. Sites not listed enrol all day.
Changing the hours is a site arrangement: record it in the DMP / note-to-file.
"""
from __future__ import annotations

from datetime import time
from typing import Any, Optional

# site -> (start, end): enrolment from start up to but not including end.
SITE_ENROLMENT_HOURS: dict[str, tuple[str, str]] = {
    "GMCH-A": ("10:00", "17:00"),
}


def _minutes(t: Any) -> Optional[int]:
    if t is None or t == "":
        return None
    if isinstance(t, time):
        return t.hour * 60 + t.minute
    s = str(t).strip()
    try:
        h, m = s.split(":")[:2]
        return int(h) * 60 + int(m)
    except (ValueError, TypeError):
        return None


def hours_of(site: Optional[str]) -> Optional[tuple[str, str]]:
    return SITE_ENROLMENT_HOURS.get(site or "")


def hours_label(site: Optional[str]) -> Optional[str]:
    h = hours_of(site)
    return f"{h[0]}-{h[1]}" if h else None


def outside_hours(site: Optional[str], time_of_birth: Any) -> bool:
    """True only when the site has set hours and the time of birth is known
    and falls outside them."""
    h = hours_of(site)
    m = _minutes(time_of_birth)
    if not h or m is None:
        return False
    start, end = _minutes(h[0]), _minutes(h[1])
    return not (start <= m < end)


def outside_hours_reason(site: Optional[str]) -> str:
    return f"Outside site enrolment hours ({hours_label(site)})"
