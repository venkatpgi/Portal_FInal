"""Form B time cross-checks (gap list B5, user 2026-12-12)."""
from formb_time_checks import mmss_to_seconds, ppv_total_note, problems, spo2_time_note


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
    n = ppv_total_note(120, "01:00")
    assert "120 sec" in n and "01:00 = 60 sec" in n


def test_ppv_no_note_when_fits_or_na():
    assert ppv_total_note(60, "01:00") == ""
    assert ppv_total_note(30, "01:00") == ""
    assert ppv_total_note(120, "NA") == ""
    assert ppv_total_note(None, "01:00") == "" and ppv_total_note(120, None) == ""


def test_problems_from_row():
    row = {"spo2_5min": 85, "time_to_spo2_80": 480, "ppv_duration": 120, "total_resus_time": "01:00"}
    assert len(problems(row)) == 2

    class R:
        spo2_5min, time_to_spo2_80, ppv_duration, total_resus_time = 90, 120, 30, "02:00"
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
    bad = dict(spo2_5min=85, time_to_spo2_80=480, ppv_duration=120, total_resus_time="01:00")
    db.add(BirthResuscitation(enrollment_id="01-A-001", screening_id="S1", **bad))
    db.add(BirthResuscitation(enrollment_id="01-A-002", screening_id="S2", explicitly_saved=True, **bad))
    db.commit()
    found = data_checks.check_formb_time_conflict({"db": db, "now": datetime(2026, 12, 12), "site_of_eid": {}})
    assert [f["record_key"] for f in found] == ["01-A-002/formb/times"]
