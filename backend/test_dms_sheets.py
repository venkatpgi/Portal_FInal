import json
from datetime import date, datetime


from dms_sheets import new_readings, open_dates, sheet_mode

DOB = date(2026, 10, 28)
MORNING = datetime(2026, 11, 3, 7, 30)
NOON = datetime(2026, 11, 3, 12, 0)


def test_current_sheet_and_five_before_take_new_readings():
    """PI 2026-12-01: the current sheet and the 5 before it are open."""
    assert open_dates(NOON) == [date(2026, 10, 29), date(2026, 10, 30), date(2026, 10, 31),
                                date(2026, 11, 1), date(2026, 11, 2), date(2026, 11, 3)]
    # before 08:00 the current sheet is yesterday's; today's record stays open
    assert open_dates(MORNING)[0] == date(2026, 10, 28) and open_dates(MORNING)[-2:] == [
        date(2026, 11, 2), date(2026, 11, 3)]
    assert sheet_mode(date(2026, 11, 2), NOON, DOB, None, [])["mode"] == "open"
    assert sheet_mode(date(2026, 10, 29), NOON, DOB, None, [])["mode"] == "open"


def test_sheet_older_than_five_is_for_corrections():
    assert sheet_mode(date(2026, 10, 28), NOON, DOB, None, [])["mode"] == "correction"
    assert sheet_mode(DOB, NOON, DOB, None, [])["mode"] == "correction"


def test_recent_sheet_closes_when_its_helper_day_is_locked():
    m = sheet_mode(date(2026, 11, 1), NOON, DOB, None, ["Helper 4"])
    assert m["mode"] == "closed" and "locked" in m["reason"]


def test_closed_sheets_give_a_reason():
    assert sheet_mode(date(2026, 10, 27), NOON, DOB, None, [])["mode"] == "closed"
    assert sheet_mode(date(2026, 11, 4), NOON, DOB, None, [])["mode"] == "closed"
    assert sheet_mode(date(2026, 11, 1), NOON, DOB, date(2026, 10, 31), [])["mode"] == "closed"
    locked = sheet_mode(date(2026, 11, 1), NOON, DOB, None, ["Helper 2"])
    assert locked["mode"] == "closed" and "Helper 2 for this day is locked" in locked["reason"]


def test_open_sheet_stays_open_even_if_a_helper_is_locked():
    assert sheet_mode(date(2026, 11, 3), NOON, DOB, None, ["Helper 5"])["mode"] == "open"


STORED = json.dumps({"cv_b": [{"id": "a", "date": "2026-11-01", "time": "10:00", "fluid_bolus_given": "Yes"}],
                     "resp_c": [{"date": "2026-11-01", "time": "09:00", "apnea_episodes": 2}]})


def test_edit_and_blank_rows_are_not_new():
    incoming = {"cv_b": [{"id": "a", "date": "2026-11-01", "time": "11:00", "fluid_bolus_given": "No"},
                         {"id": "b", "date": "2026-11-01", "time": "12:00"}],
                "resp_c": [{"date": "2026-11-01", "time": "09:00", "apnea_episodes": 2}]}
    assert new_readings(STORED, json.dumps(incoming)) == []


def test_added_reading_is_new():
    incoming = {"cv_b": [{"id": "c", "date": "2026-11-01", "time": "14:00", "fluid_bolus_given": "Yes"}]}
    assert new_readings(STORED, json.dumps(incoming)) == ["cv_b 14:00"]
    assert new_readings(None, json.dumps(incoming)) == ["cv_b 14:00"]


def test_sheet_list_before_0800_ends_at_yesterday():
    """PI 2026-12-02: before 08:00 the newest listed sheet is yesterday's."""
    from dms_sheets import sheet_dates
    import dms_sheets
    dms_sheets._context = lambda db, eid: (DOB, None)
    dms_sheets.locked_helpers = lambda db, eid, dob: {}
    early = sheet_dates(None, "x", MORNING)
    assert early[0]["date"] == "2026-11-02" and early[0]["mode"] == "open"
    assert sheet_dates(None, "x", NOON)[0]["date"] == "2026-11-03"


# --- readings in the future (PI 2026-12-06) ---------------------------------
import json as _json
from datetime import datetime as _dt

from dms_sheets import future_readings


def _hourly(*rows, fio2=21):
    return _json.dumps({"resp_a_hourly": [
        {"id": str(i), "slot_time": t, "time": t, "max_fio2": fio2} for i, t in enumerate(rows)]})


NOW = _dt(2026, 12, 6, 11, 44)


def test_future_hours_on_todays_sheet_are_refused():
    assert future_readings("2026-12-06", _hourly("11:00", "12:00", "14:00"), None, NOW) == ["12:00", "14:00"]


def test_a_few_minutes_of_clock_drift_is_allowed():
    assert future_readings("2026-12-06", _hourly("11:48"), None, NOW) == []


def test_after_midnight_belongs_to_the_next_morning():
    assert future_readings("2026-12-05", _hourly("07:00"), None, NOW) == []
    assert future_readings("2026-12-06", _hourly("09:00"), None, _dt(2026, 12, 6, 7, 30)) == ["09:00"]


def test_saved_readings_never_block_a_save_unless_edited():
    stored = _hourly("12:00")
    assert future_readings("2026-12-06", stored, stored, NOW) == []
    assert future_readings("2026-12-06", _hourly("12:00", fio2=30), stored, NOW) == ["12:00"]


def test_blank_rows_and_time_ranges():
    assert future_readings("2026-12-06", _json.dumps({"gi_a": [{"id": "9", "time": "14:00"}]}), None, NOW) == []
    raw = _json.dumps({"resp_a": [{"id": "r", "time_range": "13:00-14:00", "mode": "CPAP"}]})
    assert future_readings("2026-12-06", raw, None, NOW) == ["13:00"]


# A correction on an earlier sheet sends back its after-midnight readings,
# which sit on the next date's record: they are not new (PI 2026-12-06).
def test_next_morning_readings_are_not_new():
    import json
    from dms_sheets import combine_stored, new_readings
    this = json.dumps({"resp_a_hourly": [{"id": "a", "time": "09:00", "fio2": 30}]})
    nxt = json.dumps({"resp_a_hourly": [{"id": "b", "time": "02:00", "fio2": 25}]})
    sent = json.dumps({"resp_a_hourly": [{"id": "a", "time": "09:00", "fio2": 35},
                                         {"id": "b", "time": "02:00", "fio2": 25}]})
    assert new_readings(this, sent) == ["resp_a_hourly 02:00"]
    assert new_readings(combine_stored(this, nxt), sent) == []
    assert new_readings(combine_stored(this, None), json.dumps(
        {"resp_a_hourly": [{"id": "c", "time": "03:00", "fio2": 25}]})) == ["resp_a_hourly 03:00"]


# A reading that carries its own date is judged by it (older records kept the
# after-midnight readings under their calendar date).
def test_future_check_uses_the_readings_own_date():
    import json
    from dms_sheets import future_readings
    now = datetime(2026, 12, 7, 9, 5)
    raw = lambda d, t: json.dumps({"resp_b": [{"id": "x", "date": d, "time": t, "ph": 7.3}]})
    assert future_readings("2026-12-07", raw("2026-12-07", "07:00"), None, now) == []
    assert future_readings("2026-12-07", raw("2026-12-08", "07:00"), None, now) == ["07:00"]
    assert future_readings("2026-12-07", raw("2026-12-07", "11:00"), None, now) == ["11:00"]
