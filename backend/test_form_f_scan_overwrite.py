"""Form F (Cranial USG) scans lost for 01-B-001 / 01-B-006 (2026-12-15).

Every Form F save sends the page's whole scan list, which replaces
cranial_usg_records.scan_entries. A page that never got the saved scans
(load failed, still loading, opened before a colleague or another tab saved)
used to wipe them. The server now refuses such saves with 409.
"""
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import audit_trail
import main
from models import AuditLog, CranialUSGRecord
from schemas import CranialUSGCreate

EID = "99-T-001"
SCANS = [
    {"_id": 1, "scanNumber": 1, "scanDate": "2026-10-24", "ivhGradeRight": "II", "ivhGradeLeft": "I",
     "cpvlGradeRight": "None", "cpvlGradeLeft": "None", "findings": "IVH", "sonographer": "A"},
    {"_id": 2, "scanNumber": 2, "scanDate": "2026-11-14", "ivhGradeRight": "I", "ivhGradeLeft": "None",
     "cpvlGradeRight": "I", "cpvlGradeLeft": "I", "findings": "cPVL", "sonographer": "A"},
]
USER = SimpleNamespace(id=7, username="site.scientist")


@pytest.fixture
def db(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    CranialUSGRecord.__table__.create(engine)
    AuditLog.__table__.create(engine)
    was_installed = event.contains(Session, "after_flush", audit_trail._after_flush)
    audit_trail.install()
    monkeypatch.setattr(main, "require_enrollment_access", lambda *a, **k: None)
    s = sessionmaker(bind=engine)()
    s.info["audit_user"] = (7, "site.scientist")
    yield s
    s.close()
    if not was_installed:   # the listener is global: don't leave it on for other tests
        event.remove(Session, "after_flush", audit_trail._after_flush)


def _record(db):
    db.expire_all()
    return db.query(CranialUSGRecord).filter_by(enrollment_id=EID).one()


def _version(db):
    return _record(db).updated_at.isoformat()


def _save(db, put=True, **fields):
    data = CranialUSGCreate(enrollment_id=EID, **fields)
    return main.update_form_h(EID, data, db, USER) if put else main.create_form_h(data, db, USER)


def _refused(db, **kw):
    with pytest.raises(HTTPException) as e:
        _save(db, **kw)
    assert e.value.status_code == 409
    assert len(_record(db).scan_entries) == 2      # saved scans untouched
    return e.value.detail


@pytest.fixture
def two_scans(db):
    _save(db, put=False, scan_entries=SCANS)
    return _version(db)


def test_page_that_loaded_the_record_saves_normally(db, two_scans):
    _save(db, scan_entries=SCANS + [{**SCANS[0], "_id": 3, "scanDate": "2026-12-10"}], base_updated_at=two_scans)
    assert len(_record(db).scan_entries) == 3
    # client-only fields are never stored
    assert not hasattr(_record(db), "base_updated_at")


def test_page_opened_before_a_later_save_is_refused(db, two_scans):
    _save(db, scan_entries=SCANS, completed_by="X", base_updated_at=two_scans)   # colleague / other tab
    assert "another screen" in _refused(db, scan_entries=[], base_updated_at=two_scans)
    assert "another screen" in _refused(db, scan_entries=SCANS[:1], base_updated_at=two_scans)


def test_empty_list_never_replaces_saved_scans_without_allow_clear(db, two_scans):
    # old page code (no base_updated_at) after a failed load, PUT or POST
    assert "remove all 2 saved scans" in _refused(db, scan_entries=[])
    _refused(db, put=False, scan_entries=[])
    # even from an up-to-date page, unless the user deleted the last scan
    _refused(db, scan_entries=[], base_updated_at=two_scans)
    _save(db, scan_entries=[], allow_clear_scans=True, base_updated_at=two_scans)
    assert _record(db).scan_entries == []


def test_post_from_a_page_that_never_saw_the_record_is_refused(db, two_scans):
    assert "has not loaded" in _refused(db, put=False, scan_entries=SCANS[:1])


def test_audit_row_keeps_the_old_list_when_scans_change(db, two_scans):
    _save(db, scan_entries=[], allow_clear_scans=True, base_updated_at=two_scans)
    row = (db.query(AuditLog).filter_by(table_name="cranial_usg_records", enrollment_id=EID)
           .order_by(AuditLog.id.desc()).first())
    assert row.action == "UPDATE" and row.username == "site.scientist"
    assert len(row.old_values["scan_entries"]) == 2 and row.new_values["scan_entries"] == []
