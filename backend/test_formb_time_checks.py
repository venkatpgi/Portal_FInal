"""Form B time cross-checks (gap list B5, user 2026-12-12)."""
from formb_time_checks import deferred_clamp_note, mmss_to_seconds, ppv_total_note, problems, spo2_time_note


def test_mmss():
    assert mmss_to_seconds("01:00") == 60
    assert mmss_to_seconds("8:05") == 485
    assert mmss_to_seconds("NA") is None
    assert mmss_to_seconds("") is None


def test_spo2_85_at_5_min_but_8_minutes_to_80():
    n = spo2_time_note(85, 480)
    assert "85%" in n and "08:00" in n


def test_spo2_no_note_when_fits():
    assert spo2_time_note(85, 240) == ""     # above 80% by 04:00
    assert spo2_time_note(85, 300) == ""     # exactly 05:00
    assert spo2_time_note(80, 480) == ""     # 80% is not above 80%
    assert spo2_time_note(70, 480) == ""
    assert spo2_time_note(None, 480) == "" and spo2_time_note(85, None) == ""


def test_ppv_longer_than_total():
    n = ppv_total_note(120, "60")
    assert "120 sec" in n and "(60 sec)" in n
    # an old MM:SS value is still read
    assert "(60 sec)" in ppv_total_note(120, "01:00")


def test_ppv_no_note_when_fits_or_na():
    assert ppv_total_note(60, "60") == ""
    assert ppv_total_note(30, "60") == ""
    assert ppv_total_note(120, "NA") == ""
    assert ppv_total_note(None, "01:00") == "" and ppv_total_note(120, None) == ""


def test_problems_from_row():
    row = {"spo2_5min": 85, "time_to_spo2_80": 480, "ppv_duration": 120, "total_resus_time": "60"}
    assert len(problems(row)) == 2

    class R:
        spo2_5min, time_to_spo2_80, ppv_duration, total_resus_time = 90, 120, 30, "120"
    assert problems(R()) == []


def test_query_only_after_explicit_save():
    """Autosave rows (explicitly_saved not set) raise no query (user 2026-12-12)."""
    from datetime import datetime
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from models import Base, BirthResuscitation, Screening
    import data_checks
    eng = create_engine("sqlite://")
    Base.metadata.create_all(eng, tables=[BirthResuscitation.__table__, Screening.__table__])
    db = sessionmaker(bind=eng)()
    bad = dict(spo2_5min=85, time_to_spo2_80=480, ppv_duration=120, total_resus_time="60")
    db.add(BirthResuscitation(enrollment_id="01-A-001", screening_id="S1", **bad))
    db.add(BirthResuscitation(enrollment_id="01-A-002", screening_id="S2", explicitly_saved=True, **bad))
    db.commit()
    found = data_checks.check_formb_time_conflict({"db": db, "now": datetime(2026, 12, 12), "site_of_eid": {}})
    assert [f["record_key"] for f in found] == ["01-A-002/formb/times"]


def test_deferred_clamping_under_30_sec():
    """User 2026-12-18: Deferred clamping needs 35 to be at least 30 sec."""
    assert "is the same as Time of Birth (11)" in deferred_clamp_note("Deferred clamping", 0)
    assert "is only 20 sec after" in deferred_clamp_note("Deferred clamping", 20)
    assert deferred_clamp_note("Deferred clamping", 30) == ""
    assert deferred_clamp_note("Deferred clamping", None) == ""
    assert deferred_clamp_note("Intact cord milking", 0) == ""
    row = {"placental_transfusion": "Yes", "transfusion_method": "Deferred clamping", "cord_clamp_time": 20}
    assert len(problems(row)) == 1
    assert len(problems({**row, "placental_transfusion": True})) == 1
    assert problems({**row, "placental_transfusion": "No"}) == []
    assert problems({**row, "placental_transfusion": False}) == []


def test_schema_stores_total_resus_time_in_seconds():
    from schemas import BirthResuscitationCreate as B
    f = B.coerce_total_resus_time_seconds
    assert f("150") == "150" and f(150) == "150"
    assert f("02:30") == "150"          # older app sends MM:SS
    assert f("NA") == "NA" and f("") is None and f(None) is None


def test_initial_steps_not_required_but_baby_not_normal():
    from formb_time_checks import initial_steps_note
    n = initial_steps_note(True, False, True, False, None)
    assert "19. Respiratory effort is Absent/poor" in n and "Check the data" in n
    assert "21. HR < 100 is Yes" in initial_steps_note(False, False, False, False, False)
    assert initial_steps_note(False, False, True, False, None) == ""     # all normal
    assert initial_steps_note(True, True, False, True, False) == ""      # Required
    assert initial_steps_note(True, True, False, False, True) == ""      # Not done


def test_ppv_longer_than_efforts_is_a_warning_and_query():
    """PI 2026-12-27: 36 >= 28 warns and raises a data query, never refuses."""
    from formb_time_checks import ppv_efforts_note, problems
    n = ppv_efforts_note(90, 60)
    assert n.startswith("28. Duration of PPV (90 sec) is longer than 36.") and "Check both" in n
    assert ppv_efforts_note(60, 90) == ""
    assert "is the same as 28. Duration of PPV" in ppv_efforts_note(60, 60)   # equal: user 2026-12-28
    assert ppv_efforts_note(90, "NA") == "" and ppv_efforts_note(None, 60) == ""
    assert any("36. Time to spontaneous" in p for p in problems({"ppv_duration": 90, "time_to_respiration": 60}))
    assert not problems({"ppv_duration": 90, "time_to_respiration": 60, "randomised": False})


def test_total_time_not_less_than_efforts_and_cord_after_birth():
    """User 2026-12-28 (time keeping SOP): 45 >= 36; cord clamped at least 1 sec after birth."""
    from formb_time_checks import efforts_total_note, cord_same_as_birth_note
    assert "is less than 36" in efforts_total_note(120, 100)
    assert efforts_total_note(120, 120) == "" and efforts_total_note(100, 120) == ""
    assert efforts_total_note("NA", 100) == "" and efforts_total_note(120, "NA") == ""
    assert "at least 1 sec" in cord_same_as_birth_note(0)
    assert cord_same_as_birth_note(1) == "" and cord_same_as_birth_note(None) == ""
    deferred_zero = {"placental_transfusion": "Yes", "transfusion_method": "Deferred clamping", "cord_clamp_time": 0}
    assert len(problems(deferred_zero)) == 1   # the same-as-birth note, not two
