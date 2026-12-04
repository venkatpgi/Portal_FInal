"""Day of life from Form B date + time of birth (mirrors frontend dayOfLife.js)."""
from __future__ import annotations

from datetime import date, datetime, time
from typing import Optional, Union

from dms_day_window import combine_local

DAY_SECONDS = 86400


def birth_moment(dob: Optional[date], tob_hm: Optional[Union[str, time]]) -> Optional[datetime]:
    if not dob:
        return None
    # Form B time_of_birth is a TIME column: SQLAlchemy hands back
    # datetime.time, not text (crashed the Form H resp prefill for every baby
    # with a DMS steroid dose, 2026-12-03).
    if isinstance(tob_hm, time):
        tob_hm = tob_hm.strftime("%H:%M")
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