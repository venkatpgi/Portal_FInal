"""Day of life from Form B date + time of birth (mirrors frontend dayOfLife.js)."""
from __future__ import annotations

from datetime import date, datetime
from typing import Optional

from dms_day_window import combine_local

DAY_SECONDS = 86400


def birth_moment(dob: Optional[date], tob_hm: Optional[str]) -> Optional[datetime]:
    if not dob:
        return None
    hm = (tob_hm or "").strip()
    if not hm:
        hm = "00:00"
    return combine_local(dob.isoformat(), hm)


def day_of_life_at(birth: datetime, event: datetime) -> Optional[int]:
    """Birth to under 24 h = DOL 1; matches Helper DayOfLifeNote."""
    if event < birth:
        return None
    secs = (event - birth).total_seconds()
    return int(secs // DAY_SECONDS) + 1