"""Form H Q49 Integrated Oxygen Exposure from the Form J sheets (2026-12-17)."""
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from fio2_auc_rules import fio2_totals, oxygen_exposure
from main import apply_form_h_changes
from models import AuditLog, BirthResuscitation, FiO2AUC, NeonatalMorbidities

EID = "01-D-990"


def w(day, block, *rows):
    return {"day": day, "block": block, "entries": [{"fio2": f, "dur": d} for f, d in rows]}


def test_percent_hours_over_every_day():
    week = [w(d, b, ("40", "12")) for d in range(1, 8) for b in ("0-12h", "12-24h")]
    assert oxygen_exposure(week) == 6720.0                       # 40 % for 7 days
    later = week + [w(30, "0-12h", ("30", "6"))]                  # no day cap
    assert oxygen_exposure(later) == 6720.0 + 180.0
    logs = [w(1, "0-12h", ("40", "6"), ("30", "6")), w(1, "12-24h", ("21", "12"))]
    assert oxygen_exposure(logs) == 40 * 6 + 30 * 6 + 21 * 12     # room air counts (total, not excess)
    assert oxygen_exposure(logs) == round(fio2_totals(logs)["total_auc"] * 100, 1)


def test_nothing_logged_is_none():
    assert oxygen_exposure(None) is None
    assert oxygen_exposure([]) is None
    assert oxygen_exposure([w(1, "0-12h", ("", "")), w(2, "0-12h", ("40", "0"))]) is None
    assert oxygen_exposure([{"day": 1, "block": "0-12h", "fio2": 50, "dur": 2}]) == 100.0   # old shape


def _db():
    eng = create_engine("sqlite://")
    for m in (AuditLog, BirthResuscitation, FiO2AUC, NeonatalMorbidities):
        m.__table__.create(eng)
    return sessionmaker(bind=eng)()


def test_save_takes_the_sheets_not_the_page():
    db = _db()
    db.add(FiO2AUC(enrollment_id=EID, fio2_logs=[w(1, "0-12h", ("50", "12"))]))
    rec = NeonatalMorbidities(enrollment_id=EID)
    apply_form_h_changes(db, rec, {"enrollment_id": EID, "oxygen_exposure": 9999, "o2_days": 3})
    assert rec.oxygen_exposure == 600.0
    assert rec.o2_days == 3


def test_old_hand_typed_value_kept_without_sheets():
    db = _db()
    rec = NeonatalMorbidities(enrollment_id=EID, oxygen_exposure=1234)
    apply_form_h_changes(db, rec, {"oxygen_exposure": 55})
    assert rec.oxygen_exposure == 1234                           # page cannot type it any more
    db.add(FiO2AUC(enrollment_id=EID, fio2_logs=[w(1, "0-12h", ("30", "10"))]))
    apply_form_h_changes(db, rec, {})
    assert rec.oxygen_exposure == 300.0                          # replaced once sheets exist


def test_both_ways_hours_and_above_room_air():
    # PI 2026-12-21: keep 21 % in Q49 and also store hours and the part above room air
    from fio2_auc_rules import oxygen_exposure_parts
    logs = [w(1, "0-12h", ("40", "6"), ("30", "6")), w(1, "12-24h", ("21", "12"))]
    p = oxygen_exposure_parts(logs)
    assert p == {"total": 40 * 6 + 30 * 6 + 21 * 12, "hours": 24.0, "above_air": 19 * 6 + 9 * 6 + 0}
    assert p["above_air"] == p["total"] - 21 * p["hours"]
    assert oxygen_exposure_parts([]) is None
    assert oxygen_exposure_parts([w(1, "0-12h", ("20", "2"))])["above_air"] == 0   # never negative


def test_save_stores_all_three_and_ignores_the_page():
    db = _db()
    db.add(FiO2AUC(enrollment_id=EID, fio2_logs=[w(1, "0-12h", ("50", "12"))]))
    rec = NeonatalMorbidities(enrollment_id=EID)
    apply_form_h_changes(db, rec, {"enrollment_id": EID, "oxygen_exposure_hours": 1, "oxygen_exposure_above_air": 1})
    assert (rec.oxygen_exposure, rec.oxygen_exposure_hours, rec.oxygen_exposure_above_air) == (600.0, 12.0, 348.0)
