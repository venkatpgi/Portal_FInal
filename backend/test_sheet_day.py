from datetime import date, time

from sheet_day import first_sheet_date, sheet_date, sheet_number

DOB = date(2026, 11, 30)


def test_born_evening_first_sheet_is_date_of_birth():
    assert first_sheet_date(DOB, time(20, 0)) == DOB
    assert first_sheet_date(DOB, "21:30") == DOB


def test_born_before_0800_first_sheet_is_night_before():
    assert first_sheet_date(DOB, time(3, 0)) == date(2026, 11, 29)
    assert first_sheet_date(DOB, "07:55") == date(2026, 11, 29)


def test_born_at_0800_starts_the_day_sheet():
    assert first_sheet_date(DOB, time(8, 0)) == DOB


def test_unknown_time_keeps_date_of_birth():
    assert first_sheet_date(DOB, None) == DOB
    assert first_sheet_date(DOB, "") == DOB


def test_sheet_numbers_round_trip():
    first = first_sheet_date(DOB, "03:00")
    assert sheet_date(first, 1) == date(2026, 11, 29)
    assert sheet_date(first, 2) == DOB
    assert sheet_number(first, date(2026, 12, 2)) == 4
