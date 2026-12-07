"""Form B rules found in the 2026-12-07 audit."""
from types import SimpleNamespace

from main import clear_form_b_fields
from schemas import BirthResuscitationCreate, BirthResuscitationOut


def test_cleared_fields_empty_answers_but_never_ids_or_identity():
    e = SimpleNamespace(spo2_5min=50, transfusion_method="DCC", enrollment_id="01-A-001",
                        blender_activated=True, baby_uid="123", mother_name_first="X")
    clear_form_b_fields(e, ["spo2_5min", "transfusion_method", "enrollment_id",
                            "blender_activated", "baby_uid", "mother_name_first", "no_such"])
    assert e.spo2_5min is None and e.transfusion_method is None
    assert e.enrollment_id == "01-A-001" and e.blender_activated is True
    assert e.baby_uid is None          # an ordinary answer: a wrong UID can be removed
    assert e.mother_name_first == "X"  # identity (participant_pii) is never cleared here


def test_saved_out_of_range_value_still_reads_but_cannot_be_saved():
    out = BirthResuscitationOut.model_validate({"id": 1, "created_at": None, "spo2_exit_trial_gas": 0.0})
    assert out.spo2_exit_trial_gas == 0.0
    try:
        BirthResuscitationCreate(spo2_exit_trial_gas=0.0)
    except ValueError:
        return
    raise AssertionError("SpO2 0 should be refused on save")
