"""birth_moment takes Form B's TIME column as datetime.time (2026-12-03 crash)."""
from datetime import date, time

from day_of_life import birth_moment, day_of_life_at


def test_birth_moment_accepts_time_objects_and_text():
    a = birth_moment(date(2026, 11, 27), time(16, 43, 33))
    b = birth_moment(date(2026, 11, 27), "16:43")
    assert a == b
    assert birth_moment(date(2026, 11, 27), None) == birth_moment(date(2026, 11, 27), "00:00")


def test_day_of_life_from_time_object():
    born = birth_moment(date(2026, 11, 30), time(3, 0))
    assert day_of_life_at(born, birth_moment(date(2026, 11, 30), "04:00")) == 1
    assert day_of_life_at(born, birth_moment(date(2026, 12, 1), "10:00")) == 2
