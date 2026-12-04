"""AE row dates (PI 2026-11-07, 2026-12-04): readable, end not before start,
neither after the end of stay (death / discharge / LAMA, stay_end.py)."""
from datetime import date

import pytest
from fastapi import HTTPException

from main import _check_ae_dates

END = {"date": date(2026, 11, 28), "died": True}


def test_dates_after_end_of_stay_are_refused():
    with pytest.raises(HTTPException) as e:
        _check_ae_dates([{"start_date": "2026-11-27", "end_date": "2026-11-30"}], [], END)
    assert "after 28/11/2026, when the baby died" in e.value.detail


def test_start_after_end_of_stay_is_refused():
    with pytest.raises(HTTPException):
        _check_ae_dates([{"start_date": "2026-11-29", "end_date": ""}], [], END)


def test_dates_on_the_last_day_are_fine():
    _check_ae_dates([{"start_date": "2026-11-28", "end_date": "2026-11-28"}], [], END)
    _check_ae_dates([{"start_date": "2026-11-20", "end_date": None}], [], None)


def test_rows_saved_earlier_are_not_blocked():
    old = [{"row_id": "a", "start_date": "2026-12-01", "end_date": None}]
    _check_ae_dates([{"row_id": "a", "start_date": "2026-12-01", "end_date": None}], old, END)


def test_end_before_start_still_refused():
    with pytest.raises(HTTPException) as e:
        _check_ae_dates([{"start_date": "2026-11-20", "end_date": "2026-11-10"}], [], END)
    assert "before the start date" in e.value.detail
