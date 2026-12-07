"""Form I date checks (audit 2026-12-07)."""
from datetime import date, datetime, time

from study_outcome_rules import study_outcome_errors

NOW = datetime(2026, 12, 7, 10, 30)
DOB, TOB = date(2026, 11, 1), time(8, 15)


def errs(new, old=None):
    return study_outcome_errors(new, old or {}, DOB, TOB, NOW)


def test_death_before_birth_and_future():
    assert "before the date of birth" in errs({"death36_date": date(2026, 10, 30)})[0]
    assert "future" in errs({"mortality_hospital_date": date(2027, 2, 1)})[0]
    assert "future" in errs({"mortality_hospital_date": date(2026, 12, 7), "mortality_hospital_time": "23:00"})[0]
    assert errs({"mortality_hospital_date": date(2026, 12, 7), "mortality_hospital_time": "10:34"}) == []


def test_time_of_death_before_birth():
    assert "before the time of birth" in errs({"mortality_7d_date": DOB, "mortality_7d_time": "08:00"})[0]
    assert errs({"mortality_7d_date": DOB, "mortality_7d_time": "08:15"}) == []


def test_7_and_28_day_windows():
    assert "within 7 days" in errs({"mortality_7d_date": date(2026, 11, 21)})[0]
    assert errs({"mortality_7d_date": date(2026, 11, 8)}) == []
    assert "within 28 days" in errs({"mortality_28d_date": date(2026, 11, 30)})[0]
    assert errs({"mortality_28d_date": date(2026, 11, 29)}) == []


def test_diagnosis_and_completion_dates():
    assert "NEC (40 wk)" in errs({"nec40_date": date(2026, 10, 1)})[0]
    assert "completion date" in errs({"completion_date": date(2026, 12, 8)})[0]
    assert "HH:MM" in errs({"death40_date": DOB, "death40_time": "7pm"})[0]


def test_unchanged_old_values_never_block():
    old = {"death36_date": date(2026, 10, 1), "nec36_date": date(2030, 1, 1)}
    assert errs(dict(old), old) == []


def test_no_birth_record():
    assert study_outcome_errors({"death36_date": date(2020, 1, 1)}, {}, None, None, NOW) == []


def test_bad_time_without_date():
    assert "HH:MM" in errs({"death36_time": "99:99"})[0]
