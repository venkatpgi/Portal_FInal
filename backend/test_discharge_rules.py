"""Form H discharge date / time of death rules (audit 2026-12-07)."""
from datetime import date, datetime, time

from discharge_rules import discharge_error, parse_hhmm

NOW = datetime(2026, 12, 7, 10, 30)
DOB, TOB = date(2026, 12, 1), time(8, 15)


def test_discharge_before_birth_or_future_refused():
    assert "before the date of birth" in discharge_error("Discharged", date(2026, 11, 30), None, DOB, TOB, NOW)
    assert "future" in discharge_error("Discharged", date(2026, 12, 8), None, DOB, TOB, NOW)
    assert discharge_error("Discharged", date(2026, 12, 7), None, DOB, TOB, NOW) is None
    assert discharge_error("Discharged", DOB, None, DOB, TOB, NOW) is None


def test_death_time_checks():
    assert "Date of death" in discharge_error("Died", date(2026, 11, 2), "10:00", DOB, TOB, NOW)
    assert "future" in discharge_error("Died", date(2026, 12, 7), "23:59", DOB, TOB, NOW)
    assert discharge_error("Died", date(2026, 12, 7), "10:33", DOB, TOB, NOW) is None   # 5-min grace
    assert "before the date & time of birth" in discharge_error("Died", DOB, "08:00", DOB, TOB, NOW)
    assert discharge_error("Died", DOB, "08:15", DOB, TOB, NOW) is None
    assert "HH:MM" in discharge_error("Died", DOB, "25:00", DOB, TOB, NOW)


def test_no_birth_record_or_no_date():
    assert discharge_error("Discharged", date(2026, 1, 1), None, None, None, NOW) is None
    assert discharge_error(None, None, None, DOB, TOB, NOW) is None


def test_parse_hhmm():
    assert parse_hhmm("07:05") == time(7, 5)
    assert parse_hhmm("07:05:00") == time(7, 5)
    assert parse_hhmm("") is None
