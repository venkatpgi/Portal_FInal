"""Form I (study outcomes) date checks on the server (audit 2026-12-07).

Nothing checked Form I's dates: a death before birth, a death next year, or a
"death within 7 days" dated day 20 all saved. Each changed value is checked
(a value saved before this rule never blocks the rest of the record):

  every date        not before the date of birth, not after today
  date + time of    not in the future (5-min grace), not before the time of
  death             birth
  mortality <= 7 d  date of death at most 7 days after birth
  mortality <= 28 d date of death at most 28 days after birth
"""
from __future__ import annotations

from datetime import date, datetime, time, timedelta

from discharge_rules import FUTURE_GRACE, parse_hhmm

# date field -> (label, time field or None, max days after birth or None)
DEATHS = {
    "mortality_7d_date": ("All-cause mortality ≤ 7 days", "mortality_7d_time", 7),
    "mortality_28d_date": ("All-cause mortality ≤ 28 days", "mortality_28d_time", 28),
    "death36_date": ("Death by 36 weeks", "death36_time", None),
    "death40_date": ("Death by 40 weeks", "death40_time", None),
    "death44_date": ("Death by 44 weeks", "death44_time", None),
    "mortality_hospital_date": ("Mortality during hospital stay", "mortality_hospital_time", None),
    "mortality_after_discharge_date": ("Mortality after discharge", "mortality_after_discharge_time", None),
}
OTHER_DATES = {
    "completion_date": "Form I completion date",
    "bpd36_jensen_date": "BPD (Jensen) date of diagnosis",
    "bpd36_nichd_date": "BPD (NICHD) date of diagnosis",
    **{f"{k}{w}_date": f"{label} ({w} wk) date of diagnosis"
       for w in (36, 40, 44)
       for k, label in (("nec", "NEC"), ("ivh", "IVH"), ("cpvl", "cPVL"), ("rop", "ROP"))},
}


def _as_date(v):
    if v is None or isinstance(v, date):
        return v
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        return None


def study_outcome_errors(new: dict, old: dict, dob: date | None, tob: time | None,
                         now: datetime) -> list[str]:
    """new: the record's values after this save; old: before it. Only fields
    whose value (or, for a death, its date or time) changed are checked."""
    errs: list[str] = []
    changed = lambda *ks: any(new.get(k) != old.get(k) for k in ks)   # noqa: E731

    def check_date(field, label):
        d = _as_date(new.get(field))
        if not d:
            return None
        if d > now.date():
            errs.append(f"{label}: the date cannot be in the future.")
        elif dob and d < dob:
            errs.append(f"{label}: the date cannot be before the date of birth ({dob:%d/%m/%Y}).")
        return d

    for field, label in OTHER_DATES.items():
        if changed(field):
            check_date(field, label)

    for field, (label, tfield, max_days) in DEATHS.items():
        if not changed(field, tfield):
            continue
        raw_t = new.get(tfield)
        if raw_t not in (None, "") and parse_hhmm(raw_t) is None:
            errs.append(f"{label}: time of death must be HH:MM (24 h).")
            continue
        n = len(errs)
        d = check_date(field, label)
        if not d or len(errs) > n:
            continue
        if max_days is not None and dob and (d - dob).days > max_days:
            errs.append(f"{label}: the date of death is {(d - dob).days} days after birth; "
                        f"this answer is for a death within {max_days} days.")
            continue
        if raw_t in (None, ""):
            continue
        at = datetime.combine(d, parse_hhmm(raw_t))
        if at > now + FUTURE_GRACE:
            errs.append(f"{label}: the date & time of death cannot be in the future.")
        elif dob and tob and at < datetime.combine(dob, tob):
            errs.append(f"{label}: the time of death cannot be before the time of birth "
                        f"({datetime.combine(dob, tob):%d/%m/%Y %H:%M}).")
    return errs
