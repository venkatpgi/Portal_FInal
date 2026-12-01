from dms_day_window import DMS_DAY_START_HOUR, entry_in_window, next_ymd, window_start


def test_entry_afternoon_belongs_to_next_helper_anchor():
    anchor = "2026-01-11"
    e = {"date": "2026-01-10", "time": "14:30", "glucose": 80}
    assert entry_in_window(anchor, e, "2026-01-10") is True


def test_entry_overnight_before_anchor_8am():
    anchor = "2026-01-10"
    e = {"date": anchor, "time": "03:00", "glucose": 70}
    assert entry_in_window(anchor, e, anchor) is True


def test_pre8_next_morning_on_day2_anchor_only():
    dob = "2026-01-10"
    day2 = "2026-01-11"
    e = {"date": day2, "time": "07:00", "ph": 6.5}
    assert entry_in_window(dob, e, dob, dob, "07:00") is False
    assert entry_in_window(day2, e, dob, dob, "07:00") is True


def test_birth_day_ph_split_at_8am():
    dob = "2026-01-01"
    day2 = "2026-01-02"
    day3 = "2026-01-03"
    early = {"date": dob, "time": "07:15", "ph": 7.0}
    late = {"date": dob, "time": "08:15", "ph": 7.1}
    after_day2_end = {"date": day2, "time": "08:30", "ph": 7.2}
    assert entry_in_window(dob, early, dob, dob, "07:00") is True
    assert entry_in_window(day2, early, dob, dob, "07:00") is False
    assert entry_in_window(dob, late, dob, dob, "07:00") is False
    assert entry_in_window(day2, late, dob, dob, "07:00") is True
    assert entry_in_window(day2, after_day2_end, dob, dob, "07:00") is False
    assert entry_in_window(day3, after_day2_end, dob, dob, "07:00") is True


def test_pre8_on_anchor_morning_belongs_to_that_helper_day():
    anchor = "2026-01-10"
    e = {"date": anchor, "time": "02:00", "glucose": 60}
    assert entry_in_window(anchor, e, anchor) is True