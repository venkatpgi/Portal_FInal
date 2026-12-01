"""Sheet windows (PI 2026-11-30): 08:00 on the sheet date -> 08:00 next day,
named by the start date; the first sheet starts at birth; a birth before
08:00 gets the night sheet dated the day before (option B)."""
from dms_day_window import entry_in_window, window_end, window_start


def test_afternoon_and_overnight_belong_to_the_sheet_that_started_that_morning():
    sheet = "2026-01-10"
    assert entry_in_window(sheet, {"date": "2026-01-10", "time": "14:30"}, "2026-01-10") is True
    assert entry_in_window(sheet, {"date": "2026-01-11", "time": "03:00"}, "2026-01-11") is True
    assert entry_in_window("2026-01-11", {"date": "2026-01-11", "time": "03:00"}, "2026-01-11") is False


def test_before_0800_on_a_date_belongs_to_the_previous_sheet():
    e = {"date": "2026-01-10", "time": "02:00"}
    assert entry_in_window("2026-01-10", e, "2026-01-10") is False
    assert entry_in_window("2026-01-09", e, "2026-01-10") is True


def test_born_evening_no_reading_on_two_sheets():
    dob, tob = "2026-11-30", "20:00"
    e = {"date": "2026-12-01", "time": "03:00"}
    sheets = [s for s in ("2026-11-29", "2026-11-30", "2026-12-01") if entry_in_window(s, e, "2026-12-01", dob, tob)]
    assert sheets == ["2026-11-30"]
    assert window_start(dob, dob, tob).strftime("%Y-%m-%d %H:%M") == "2026-11-30 20:00"
    assert window_end(dob, dob, tob).strftime("%Y-%m-%d %H:%M") == "2026-12-01 08:00"


def test_born_before_0800_first_sheet_is_the_night_before_from_birth():
    dob, tob = "2026-11-30", "03:00"
    early = {"date": dob, "time": "05:00"}
    assert entry_in_window("2026-11-29", early, dob, dob, tob) is True
    assert entry_in_window(dob, early, dob, dob, tob) is False
    assert window_start("2026-11-29", dob, tob).strftime("%Y-%m-%d %H:%M") == "2026-11-30 03:00"
    assert window_end("2026-11-29", dob, tob).strftime("%Y-%m-%d %H:%M") == "2026-11-30 08:00"


def test_pi_case_01_A_786_born_0700():
    """Born 1 Dec 07:00: 07:11 reading -> first sheet (30 Nov); 12:13 -> sheet 1 Dec."""
    dob, tob = "2026-12-01", "07:00"
    r1 = {"date": dob, "time": "07:11", "pao2": "67"}
    r2 = {"date": dob, "time": "12:13", "pao2": "63"}
    assert entry_in_window("2026-11-30", r1, dob, dob, tob) is True
    assert entry_in_window("2026-12-01", r1, dob, dob, tob) is False
    assert entry_in_window("2026-12-01", r2, dob, dob, tob) is True
