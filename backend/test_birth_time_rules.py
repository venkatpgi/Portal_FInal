from datetime import date, datetime, time

from birth_time_rules import birth_time_error

NOW = datetime(2026, 12, 7, 12, 0)
SCREENED = datetime(2026, 12, 7, 9, 47, 30)


def test_normal_birth_after_screening():
    assert birth_time_error(date(2026, 12, 7), time(10, 30), SCREENED, NOW) is None
    assert birth_time_error(date(2026, 12, 7), time(9, 47), SCREENED, NOW) is None   # same minute


def test_future_refused():
    assert "future" in birth_time_error(date(2026, 12, 20), time(10, 0), SCREENED, NOW)
    assert "future" in birth_time_error(date(2026, 12, 7), time(13, 0), SCREENED, NOW)
    assert birth_time_error(date(2026, 12, 7), time(12, 3), SCREENED, NOW) is None   # clock drift


def test_before_screening_refused():
    assert "before the screening" in birth_time_error(date(2026, 12, 7), time(9, 0), SCREENED, NOW)
    assert "before the screening" in birth_time_error(date(2026, 12, 1), None, SCREENED, NOW)
    assert birth_time_error(date(2026, 12, 1), time(9, 0), None, NOW) is None       # no Form A time
