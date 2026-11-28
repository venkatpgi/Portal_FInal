import json

import pytest
from fastapi import HTTPException

from helper_awaited_lock import (
    infect_gi_hema_awaited_labels,
    metab_renal_vasc_eye_awaited_labels,
    refuse_lock_if_awaited,
)


class _R:
    def __init__(self, **kw):
        for k, v in kw.items():
            setattr(self, k, v)


def test_infect_awaited_status_columns():
    r = _R(blood_culture_status="Result Awaited", hb_value_status=None)
    assert infect_gi_hema_awaited_labels(r) == ["Blood culture (Result Awaited)"]


def test_metab_awaited_scalar_and_readings():
    r = _R(
        lowest_glucose="Result Awaited",
        ph_readings_json=json.dumps([{"ph": "7.2"}, {"ph": "Result Awaited"}]),
    )
    labels = metab_renal_vasc_eye_awaited_labels(r)
    assert "Lowest glucose (Result Awaited)" in labels
    assert "pH reading (Result Awaited)" in labels


def test_refuse_lock_raises():
    with pytest.raises(HTTPException) as exc:
        refuse_lock_if_awaited(["Hb value (Result Awaited)"])
    assert exc.value.status_code == 422