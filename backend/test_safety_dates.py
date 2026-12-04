"""SAE list and Form Y dates (PI 2026-12-04, safety_dates.py)."""
from datetime import date

from safety_dates import form_y_problems, sae_list_problems, to_day, BAD

LIM = {"dob": date(2026, 11, 20), "end": date(2026, 11, 28), "died": True, "today": date(2026, 12, 4)}


def test_short_year_is_not_a_date():
    assert to_day("2-10-30") is BAD
    assert to_day("2026-11-25T10:30") == date(2026, 11, 25)
    assert to_day("") is None


def test_sae_list_rows():
    rows = [{"start_date": "2026-11-19"},                                   # before birth
            {"start_date": "2026-11-25", "notification_24h": "2026-11-24"},  # notified before start
            {"start_date": "2026-11-29"},                                   # after death
            {"start_date": "2026-11-25", "notify_10d": "2026-12-09"},       # future
            {"start_date": "2026-11-25", "end_date": "2026-11-27", "notification_24h": "2026-11-26",
             "notify_resolution": "2026-12-02"}]                            # fine (paperwork after death ok)
    out = sae_list_problems(rows, [], LIM)
    assert [m.split(":")[0] for m in out] == ["SAE row 1", "SAE row 2", "SAE row 3", "SAE row 4"]
    assert "before the start date" in out[1]


def test_sae_list_old_rows_not_blocked():
    old = [{"row_id": "x", "start_date": "2026-11-19"}]
    assert sae_list_problems([{"row_id": "x", "start_date": "2026-11-19"}], old, LIM) == []


def test_form_y():
    p = {"onset_datetime": "2026-11-25T10:00", "report_date": "2026-11-24", "date_of_death": "2026-11-28"}
    out = form_y_problems(p, None, LIM)
    assert out == ["Form Y: Report date 24/11/2026 is before the onset date 25/11/2026."]
    assert form_y_problems({"onset_datetime": "2026-11-29T01:00"}, None, LIM)[0].endswith("when the baby died.")
    ok = {"onset_datetime": "2026-11-25T10:00", "end_datetime": "2026-11-28T17:00", "report_date": "2026-11-26",
          "date_of_death": "2026-11-28", "reporter_date": "2026-12-01", "investigator_date": "2026-12-02"}
    assert form_y_problems(ok, None, LIM) == []


def test_sae_and_form_y_end_dates():
    """End dates may pass discharge, not a death in hospital (PI 2026-12-04)."""
    discharged = dict(LIM, died=False)
    assert sae_list_problems([{"start_date": "2026-11-25", "end_date": "2026-12-01"}], [], discharged) == []
    assert sae_list_problems([{"start_date": "2026-11-25", "end_date": "2026-12-01"}], [], LIM)[0].endswith("when the baby died.")
    assert form_y_problems({"onset_datetime": "2026-11-25T10:00", "end_datetime": "2026-12-01T10:00"}, None, discharged) == []
