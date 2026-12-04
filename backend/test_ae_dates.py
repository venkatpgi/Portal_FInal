"""AE row dates (PI 2026-11-07, 2026-12-04): readable, not before birth, end not
before start, neither after the end of stay (death / discharge / LAMA) nor in
the future; grade 5 needs a death. Rules in safety_dates.py."""
from datetime import date

import pytest
from fastapi import HTTPException

from main import _check_ae_dates

DIED = {"dob": date(2026, 11, 20), "end": date(2026, 11, 28), "died": True, "today": date(2026, 12, 4)}
ADMITTED = {"dob": date(2026, 11, 20), "end": None, "died": False, "today": date(2026, 12, 4)}


DISCHARGED = {"dob": date(2026, 11, 20), "end": date(2026, 11, 28), "died": False, "today": date(2026, 12, 4)}


def test_end_after_death_in_hospital_is_refused():
    with pytest.raises(HTTPException) as e:
        _check_ae_dates([{"start_date": "2026-11-27", "end_date": "2026-11-30"}], [], DIED)
    assert "after 28/11/2026, when the baby died" in e.value.detail


def test_end_after_discharge_is_fine_start_is_not():
    """PI 2026-12-04: an AE can outlast the stay; it cannot start after it."""
    _check_ae_dates([{"start_date": "2026-11-27", "end_date": "2026-12-02"}], [], DISCHARGED)
    with pytest.raises(HTTPException) as e:
        _check_ae_dates([{"start_date": "2026-11-30"}], [], DISCHARGED)
    assert "when the baby left the hospital" in e.value.detail


def test_start_before_birth_is_refused():
    with pytest.raises(HTTPException) as e:
        _check_ae_dates([{"start_date": "2026-11-19"}], [], ADMITTED)
    assert "before the date of birth 20/11/2026" in e.value.detail


def test_future_date_is_refused_while_admitted():
    with pytest.raises(HTTPException) as e:
        _check_ae_dates([{"start_date": "2026-11-25", "end_date": "2026-12-05"}], [], ADMITTED)
    assert "in the future" in e.value.detail


def test_dates_on_the_limits_are_fine():
    _check_ae_dates([{"start_date": "2026-11-20", "end_date": "2026-11-28", "grade": "4"}], [], DIED)
    # grade 5 (death) has no end date: ongoing at death (PI 2026-12-04)
    _check_ae_dates([{"start_date": "2026-11-20", "grade": "5", "ongoing": "Ongoing at death"}], [], DIED)
    _check_ae_dates([{"start_date": "2026-11-20", "end_date": "2026-12-04"}], [], ADMITTED)


def test_rows_saved_earlier_are_not_blocked():
    old = [{"row_id": "a", "start_date": "2026-11-01", "end_date": None, "grade": "5"}]
    _check_ae_dates([{"row_id": "a", "start_date": "2026-11-01", "end_date": None, "grade": "5"}], old, ADMITTED)


def test_end_before_start_and_end_without_start():
    with pytest.raises(HTTPException) as e:
        _check_ae_dates([{"start_date": "2026-11-25", "end_date": "2026-11-22"}], [], ADMITTED)
    assert "before the start date" in e.value.detail
    with pytest.raises(HTTPException) as e:
        _check_ae_dates([{"end_date": "2026-11-22"}], [], ADMITTED)
    assert "needs a start date" in e.value.detail


def test_grade_5_needs_a_death():
    with pytest.raises(HTTPException) as e:
        _check_ae_dates([{"start_date": "2026-11-25", "grade": "5"}], [], ADMITTED)
    assert "grade 5 means death" in e.value.detail
