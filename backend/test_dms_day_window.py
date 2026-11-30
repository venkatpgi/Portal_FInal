from dms_day_window import DMS_DAY_START_HOUR, entry_in_window, next_ymd, window_start


def test_entry_in_8am_window_same_day():
    anchor = "2026-01-10"
    e = {"date": anchor, "time": "14:30", "glucose": 80}
    assert entry_in_window(anchor, e, anchor) is True


def test_entry_overnight_on_next_sheet():
    anchor = "2026-01-10"
    nxt = next_ymd(anchor)
    e = {"date": nxt, "time": "03:00", "glucose": 70}
    assert entry_in_window(anchor, e, nxt) is True


def test_legacy_pre8_on_anchor_excluded_from_anchor():
    anchor = "2026-01-10"
    e = {"date": anchor, "time": "02:00", "glucose": 60}
    assert entry_in_window(anchor, e, anchor) is False
    prev = "2026-01-09"
    assert entry_in_window(prev, e, anchor) is True

def test_born_before_0800_readings_go_to_night_sheet_from_birth():
    dob, tob = "2026-11-30", "03:00"
    early = {"date": dob, "time": "05:00", "glucose": 60}
    assert entry_in_window("2026-11-29", early, dob, dob, tob) is True
    assert entry_in_window(dob, early, dob, dob, tob) is False
    assert window_start("2026-11-29", dob, tob).strftime("%Y-%m-%d %H:%M") == "2026-11-30 03:00"


def test_born_evening_first_sheet_starts_at_birth():
    dob, tob = "2026-11-30", "20:00"
    assert window_start(dob, dob, tob).strftime("%H:%M") == "20:00"
    assert entry_in_window(dob, {"date": "2026-12-01", "time": "07:30"}, "2026-12-01", dob, tob) is True
