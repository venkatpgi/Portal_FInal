"""Form B: Enrollment ID not next for its blender series asks to check (PI 2026-12-08)."""
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

from baby_uid_duplicate import enrollment_sequence_check, next_enrollment_for_series
from models import AuditLog, BirthResuscitation


def _db(rows):
    eng = create_engine("sqlite://")
    BirthResuscitation.__table__.create(eng)
    AuditLog.__table__.create(eng)  # other tests turn audit logging on
    db = sessionmaker(bind=eng)()
    for eid, sid, baby in rows:
        db.add(BirthResuscitation(enrollment_id=eid, screening_id=sid, baby_number=baby))
    db.commit()
    return db


def test_next_number_is_fine_and_a_gap_asks():
    db = _db([("01-D-001", "01-1", None), ("01-D-002", "01-2", 1), ("01-A-007", "01-3", 1)])
    assert enrollment_sequence_check(db, "01-D-003", "01-9", 1) == {"out_of_sequence": False}
    r = enrollment_sequence_check(db, "01-D-005", "01-9", 1)
    assert r["out_of_sequence"] and r["expected"] == "01-D-003" and r["last"] == "01-D-002"
    assert "next should be 01-D-003" in r["sequence_message"]
    # an earlier, unused number also asks
    assert enrollment_sequence_check(db, "01-D-001", "01-9", 1)["out_of_sequence"]


def test_series_is_per_site_and_letter():
    db = _db([("01-D-004", "01-1", 1), ("02-D-009", "02-1", 1)])
    assert not enrollment_sequence_check(db, "01-D-005", "01-9", 1)["out_of_sequence"]
    assert not enrollment_sequence_check(db, "01-B-001", "01-9", 1)["out_of_sequence"]
    r = enrollment_sequence_check(db, "01-B-002", "01-9", 1)
    assert r["expected"] == "01-B-001" and r["last"] is None and "first should be" in r["sequence_message"]


def test_own_saved_id_and_twin():
    db = _db([("01-D-001", "01-1", 1), ("01-D-002", "01-5", 1), ("01-D-003", "01-1", 2)])
    # baby already saved with its number: no question when reopened
    assert not enrollment_sequence_check(db, "01-D-001", "01-1", 1)["out_of_sequence"]
    # twin 2 of screening 01-5 counts twin 1's number
    assert not enrollment_sequence_check(db, "01-D-004", "01-5", 2)["out_of_sequence"]
    # baby 2 of 01-1 changing its number: its own old 003 does not count
    assert not enrollment_sequence_check(db, "01-D-003", "01-1", 2)["out_of_sequence"]


def test_not_a_full_id():
    db = _db([])
    assert enrollment_sequence_check(db, "01-D-", "01-9", 1) == {"out_of_sequence": False}
    assert enrollment_sequence_check(db, "NR-01-9", "01-9", 1) == {"out_of_sequence": False}


def test_test_babies_900_up_are_left_out():
    db = _db([("01-D-004", "01-1", 1), ("01-D-901", "01-2", 1), ("01-D-939", "01-3", 1)])
    assert not enrollment_sequence_check(db, "01-D-005", "01-9", 1)["out_of_sequence"]
    assert enrollment_sequence_check(db, "01-D-006", "01-9", 1)["expected"] == "01-D-005"
    # a test baby's own number is never asked about
    assert not enrollment_sequence_check(db, "01-D-950", "01-9", 1)["out_of_sequence"]


def test_next_for_series_while_typing():
    db = _db([("01-D-004", "01-1", 1), ("01-D-905", "01-2", 1), ("01-D-007", "01-9", 1)])
    # this baby's own saved 007 does not count; 905 is a test baby
    assert next_enrollment_for_series(db, "01-D", "01-9", 1) == {
        "series": "01-D-", "last": "01-D-004", "expected": "01-D-005"}
    assert next_enrollment_for_series(db, "01-B-", "01-9", 1)["expected"] == "01-B-001"
    assert next_enrollment_for_series(db, "01-", "01-9", 1) == {}
