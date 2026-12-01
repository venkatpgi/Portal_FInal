from datetime import time

from site_hours import outside_hours, outside_hours_reason


def test_gmch_a_day_hours():
    assert outside_hours("GMCH-A", time(9, 59)) is True
    assert outside_hours("GMCH-A", time(10, 0)) is False
    assert outside_hours("GMCH-A", "16:59") is False
    assert outside_hours("GMCH-A", "17:00") is True
    assert outside_hours("GMCH-A", "02:30") is True


def test_other_sites_and_unknown_time_enrol_all_day():
    assert outside_hours("PGIMER", time(2, 0)) is False
    assert outside_hours("GMCH-A", None) is False


def test_reason_text():
    assert outside_hours_reason("GMCH-A") == "Outside site enrolment hours (10:00-17:00)"
