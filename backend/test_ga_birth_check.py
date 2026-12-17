"""Gestation at birth lower than at the Gestation Log check (ga_birth_check.py,
PI 2026-12-10): only lower is flagged, and only as a warning + data query.
Identities made up."""
from datetime import date, datetime
from types import SimpleNamespace as NS

from data_checks import CHECKS, check_birth_ga_mismatch
from ga_birth_check import expected_from_log, ga_mismatch


def entry(**kw):
    e = {"id": 1252, "site_name": "PGIMER", "mother_uid": "2026 0368 0070", "check_date": date(2026, 12, 7),
         "gestation_weeks": 38, "gestation_days": 6, "found_iufd": False}
    e.update(kw)
    return e


def test_the_reported_case_is_flagged():
    m = ga_mismatch([entry()], "PGIMER", "202603680070", date(2026, 12, 8), 38, 5)
    assert m["expected_days"] == 39 * 7 and m["birth_days"] == 38 * 7 + 5 and m["entry"] == 1252
    assert m["message"] == "Gestation at birth 38w 5d does not match gestation log entry #1252: 38w 6d on 07/12/2026, 1 day before the birth, so 39w 0d is expected."


def test_any_difference_from_check_plus_days_is_flagged():
    # PI 2026-12-12: must be exactly the check plus the days since, higher or lower
    cr = "202603680070"
    assert ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 8), 39, 0) is None
    for w, d in ((38, 5), (38, 6), (39, 1), (39, 3), (40, 3)):
        assert ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 8), w, d) is not None, (w, d)
    assert ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 10), 39, 2) is None
    assert ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 10), 38, 6) is not None


def test_save_needs_a_reason_not_a_refusal_of_the_value():
    # PI 2026-12-17: any gestation may be saved, with a reason (test_ga_mismatch_reason.py)
    import main
    assert not hasattr(main, "_refuse_ga_mismatch") and hasattr(main, "_require_ga_mismatch_reason")


def test_not_checkable_is_not_a_mismatch():
    cr = "202603680070"
    assert ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 8), None, None) is None  # no GA at birth
    assert ga_mismatch([entry()], "PGIMER", cr, None, 38, 5) is None                     # no date of birth
    assert ga_mismatch([entry()], "PGIMER", "", date(2026, 12, 8), 38, 5) is None        # no CR
    assert ga_mismatch([entry()], "AIIMS", cr, date(2026, 12, 8), 38, 5) is None         # other site
    assert ga_mismatch([entry(gestation_weeks=None)], "PGIMER", cr, date(2026, 12, 8), 38, 5) is None
    assert ga_mismatch([entry(found_iufd=True)], "PGIMER", cr, date(2026, 12, 8), 38, 5) is None
    assert ga_mismatch([entry(check_date=date(2026, 12, 9))], "PGIMER", cr, date(2026, 12, 8), 38, 5) is None


def test_earlier_pregnancy_entry_ignored():
    old = entry(check_date=date(2025, 6, 1))
    assert expected_from_log([old], "PGIMER", "202603680070", date(2026, 12, 8)) is None


def test_latest_check_used():
    rows = [entry(id=1, check_date=date(2026, 11, 1), gestation_weeks=34, gestation_days=0), entry()]
    assert expected_from_log(rows, "PGIMER", "202603680070", date(2026, 12, 8))["entry"] == 1252


def test_linked_entry_used_even_with_other_cr():
    rows = [entry(id=7, mother_uid="202699999999", gestation_weeks=30, gestation_days=0), entry()]
    m = ga_mismatch(rows, "PGIMER", "202603680070", date(2026, 12, 8), 30, 1, ga_check_id=7)
    assert m is None                                            # 30w 0d + 1 day
    m = ga_mismatch(rows, "PGIMER", "202603680070", date(2026, 12, 8), 29, 6, ga_check_id=7)
    assert m["entry"] == 7 and m["expected_days"] == 30 * 7 + 1


def test_data_query():
    c = next(c for c in CHECKS if c.check_id == "BIRTH_GA_MISMATCH")
    assert c.area == "Log of All Births"
    ga = [NS(**entry())]
    births = [NS(id=500, site_name="PGIMER", mother_uid="202603680070", date_of_birth=date(2026, 12, 8),
                 gestation_weeks=38, gestation_days=5, ga_check_id=None, created_at=None),
              NS(id=501, site_name="PGIMER", mother_uid="202603680070", date_of_birth=date(2026, 12, 8),
                 gestation_weeks=39, gestation_days=0, ga_check_id=None, created_at=None)]
    ctx = {"ga": ga, "births": births, "now": datetime(2026, 12, 10),
           "pre_trial": lambda b: b.date_of_birth < date(2026, 10, 14)}
    out = check_birth_ga_mismatch(ctx)
    assert [f["record_key"] for f in out] == ["500"]
    assert out[0]["facts"] == {"entry": 500, "ga_entry": 1252, "birth_ga": "38w 5d", "expected_ga": "39w 0d",
                               "reason": None}
    assert "202603680070" not in out[0]["detail"]
    births[0].date_of_birth = date(2026, 10, 1)   # pre-trial
    ga[0].check_date = date(2026, 9, 30)
    assert check_birth_ga_mismatch(ctx) == []


def test_checked_on_the_day_of_birth_must_match():
    # PI 2026-12-12: checked on the day of birth (38w 6d), any difference is flagged
    cr = "202603680070"
    assert ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 7), 38, 6) is None
    lower = ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 7), 38, 5)
    higher = ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 7), 39, 0)
    assert lower is not None and higher is not None
    assert lower["message"] == "Gestation at birth 38w 5d does not match gestation log entry #1252: 38w 6d on 07/12/2026, the day of birth, so the two must be the same."
