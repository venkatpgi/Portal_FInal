"""DMS readings that cannot belong to the sheet (audit 2026-12-07)."""
import json
from datetime import date, time

from dms_sheets import misplaced_readings

DOB, TOB = date(2026, 12, 7), time(10, 0)


def check(*rows, stored=None, day="2026-12-07"):
    return misplaced_readings(day, json.dumps({"cv_a": list(rows)}), json.dumps(stored or {}), DOB, TOB)


def r(rid, d, t, v="50"):
    return {"id": rid, "date": d, "time": t, "sbp": v}


def test_refused():
    assert "before birth" in check(r("a", "2026-12-07", "09:00"))[0]
    assert "HH:MM" in check(r("b", "2026-12-07", "99:99"))[0]
    assert "blank" in check({"id": "c", "sbp": "50"})[0]
    assert "not on this sheet" in check(r("d", "2026-12-01", "12:00"))[0]


def test_allowed():
    assert check(r("a", "2026-12-07", "10:00")) == []
    assert check(r("b", "2026-12-08", "03:00")) == []                       # after midnight
    assert check(r("c", "2026-12-09", "09:00"), day="2026-12-08") == []
    assert check({"id": "e", "date": "2026-12-07", "time": "11:00", "sbp": ""}) == []   # empty row
    assert check({"id": "f", "time_range": "11:00-12:00", "date": "2026-12-07", "fio2": "30"}) == []


def test_unchanged_saved_reading_never_blocks():
    old = r("a", "2026-12-01", "99:99")
    assert check(old, stored={"cv_a": [old]}) == []
