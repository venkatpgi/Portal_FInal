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
    assert m["message"] == ("Gestation at birth 38w 5d is lower than at gestation log entry #1252: "
                            "38w 6d on 07/12/2026. A baby cannot be younger at birth than at the check "
                            "(1 day later: 39w 0d).")


def test_only_lower_than_the_check_is_flagged():
    cr = "202603680070"
    for w, d in ((38, 6), (39, 0), (39, 1), (40, 3)):          # same as the check, or any higher
        assert ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 8), w, d) is None, (w, d)
    # copied the check figure 3 days later: not flagged (PI 2026-12-10)
    assert ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 10), 38, 6) is None
    assert ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 10), 38, 5) is not None


def test_save_is_never_refused():
    import main
    assert not hasattr(main, "_refuse_ga_mismatch")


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
    m = ga_mismatch(rows, "PGIMER", "202603680070", date(2026, 12, 8), 39, 0, ga_check_id=7)
    assert m is None                                            # 39w 0d is above 30w 0d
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
    assert out[0]["facts"] == {"entry": 500, "ga_entry": 1252, "birth_ga": "38w 5d", "expected_ga": "39w 0d"}
    assert "202603680070" not in out[0]["detail"]
    births[0].date_of_birth = date(2026, 10, 1)   # pre-trial
    ga[0].check_date = date(2026, 9, 30)
    assert check_birth_ga_mismatch(ctx) == []


def test_checked_on_the_day_of_birth_not_flagged():
    # PI 2026-12-11: a check on the day of birth is never queried, even lower
    cr = "202603680070"
    assert ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 7), 38, 5) is None
    assert ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 7), 37, 6) is None
    assert ga_mismatch([entry()], "PGIMER", cr, date(2026, 12, 8), 38, 5) is not None
