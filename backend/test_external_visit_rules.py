"""Form K (external hospital visit) checks (audit 2026-12-07)."""
from datetime import date, datetime, time

from external_visit_rules import visit_errors, visit_week_error

NOW = datetime(2026, 12, 7, 10, 30)
DOB, TOB = date(2026, 10, 1), time(8, 15)


def errs(new, old=None):
    return visit_errors(new, old or {}, DOB, TOB, NOW)


def test_visit_week():
    assert "not possible" in visit_week_error(5, 30)
    assert "not possible" in visit_week_error(99, 30)
    assert "before birth" in visit_week_error(28, 30)
    assert visit_week_error(36, 30) is None
    assert visit_week_error(44, None) is None


def test_dates():
    assert "before the date of birth" in errs({"nec_date": date(2026, 9, 1)})[0]
    assert "future" in errs({"completion_date": date(2026, 12, 8)})[0]
    assert errs({"treat_date_left": date(2026, 11, 20)}) == []


def test_death_time():
    assert "HH:MM" in errs({"death_time": "25:99"})[0]
    assert "future" in errs({"death_date": date(2026, 12, 7), "death_time": "22:00"})[0]
    assert "before the time of birth" in errs({"death_date": DOB, "death_time": "07:00"})[0]
    assert errs({"death_date": DOB, "death_time": "09:00"}) == []


def test_unchanged_values_never_block():
    old = {"nec_date": date(2020, 1, 1), "death_time": "99:99"}
    assert errs(dict(old), old) == []
