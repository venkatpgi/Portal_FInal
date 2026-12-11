"""Gestation at birth lower than at the Gestation Log check (PI 2026-12-10).

A baby cannot be younger at birth than at the mother's Gestation Log check: a
woman checked at 38w 6d on 07/12 and logged as born at 38w 5d on 08/12 means
one of the two records is wrong (PGIMER entry #1252). Only a birth gestation
LOWER than the gestation recorded at the check is flagged; a birth that
merely differs from "check + days since" is not (PI 2026-12-10: hand-counted
gestations slip by a day in both logs; any-difference flagged 43% of PGIMER
births, this rule about 4%).

- Log of All Births: a warning on the form; the save is never refused.
- Data query BIRTH_GA_MISMATCH (data_checks.py) for every saved one,
  including those saved before this rule (pre-trial left out).

Not flagged when the check was on the day of birth (PI 2026-12-11): the triage
check and the birth record are counted separately the same day.

"expected_days" (check + days since) is still worked out, to suggest a value.

Which Gestation Log entry: the one the birth was added from (ga_check_id),
else her latest entry at the same site with the same CR number, checked on or
before the birth date, with a reliable gestation, whose expected gestation at
birth is still a possible pregnancy (at most 44w 6d -- an older entry belongs
to an earlier pregnancy, as a mother keeps her CR number).
"""
from __future__ import annotations

from typing import Iterable, Optional

from ga_log_status import _as_date, _ga_days, norm_cr

MAX_PREGNANCY_DAYS = 44 * 7 + 6


def fmt_ga(days: Optional[int]) -> str:
    return "-" if days is None else f"{days // 7}w {days % 7}d"


def _dmy(d) -> str:
    return d.strftime("%d/%m/%Y") if d else "-"


def expected_from_log(entries: Iterable[dict], site_name, mother_uid, date_of_birth,
                      ga_check_id=None) -> Optional[dict]:
    """The Gestation Log entry that predicts this birth's gestation, with the
    prediction: {"entry", "check_date", "check_ga_days", "expected_days"}, or
    None when there is none. entries: dicts with id, site_name, mother_uid,
    check_date, gestation_weeks, gestation_days, found_iufd."""
    dob = _as_date(date_of_birth)
    if dob is None:
        return None
    entries = list(entries)

    def prediction(e):
        check = _as_date(e.get("check_date"))
        ga0 = _ga_days(e.get("gestation_weeks"), e.get("gestation_days"))
        if e.get("found_iufd") or check is None or ga0 is None or check > dob:
            return None
        expected = ga0 + (dob - check).days
        if expected > MAX_PREGNANCY_DAYS:
            return None
        return {"entry": e["id"], "check_date": check, "check_ga_days": ga0, "expected_days": expected}

    if ga_check_id is not None:
        linked = next((e for e in entries if e.get("id") == ga_check_id), None)
        return prediction(linked) if linked else None
    cr = norm_cr(mother_uid)
    if not cr:
        return None
    found = [p for p in (prediction(e) for e in entries
                         if e.get("site_name") == site_name and norm_cr(e.get("mother_uid")) == cr) if p]
    if not found:
        return None
    return max(found, key=lambda p: (p["check_date"], p["entry"]))


def ga_mismatch(entries: Iterable[dict], site_name, mother_uid, date_of_birth,
                gestation_weeks, gestation_days, ga_check_id=None) -> Optional[dict]:
    """The prediction (as expected_from_log) plus "birth_days" and "message"
    when the birth's gestation is lower than at the check; None otherwise or
    when it cannot be checked."""
    birth = _ga_days(gestation_weeks, gestation_days)
    if birth is None:
        return None
    p = expected_from_log(entries, site_name, mother_uid, date_of_birth, ga_check_id)
    if p is None or birth >= p["check_ga_days"]:
        return None
    gap = (_as_date(date_of_birth) - p["check_date"]).days
    if gap == 0:
        return None   # checked on the day of birth: not flagged (PI 2026-12-11)
    p["birth_days"] = birth
    p["message"] = (
        f"Gestation at birth {fmt_ga(birth)} is lower than at gestation log entry #{p['entry']}: "
        f"{fmt_ga(p['check_ga_days'])} on {_dmy(p['check_date'])}. A baby cannot be younger at birth "
        f"than at the check ({gap} day{'' if gap == 1 else 's'} later: {fmt_ga(p['expected_days'])})."
    )
    return p


def log_rows(db, site_name) -> list:
    """The site's Gestation Log entries as dicts (CR decrypted)."""
    from models import GACheckEntry
    return [{"id": r.id, "site_name": r.site_name, "mother_uid": r.mother_uid, "check_date": r.check_date,
             "gestation_weeks": r.gestation_weeks, "gestation_days": r.gestation_days,
             "found_iufd": r.found_iufd}
            for r in db.query(GACheckEntry).filter(GACheckEntry.site_name == site_name).all()]
