"""Form saves from a page that does not hold the saved copy (row_version.py).

Same failure as Form F (01-B-001 / 01-B-006, 2026-12-15) on the other
one-record-per-baby forms: a page that failed to load, or an older tab /
colleague's screen, used to overwrite the saved form. Since 2026-12-17 an
older copy is merged field by field; only a field changed on both sides is
refused, and the 409 lists it."""
from datetime import datetime, time, timezone
from types import SimpleNamespace
from typing import List, Optional

import pytest
from fastapi import HTTPException
from pydantic import BaseModel
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import main
import row_version as rv
from db import Base
from models import AuditLog, NeonatalMorbidities
from row_version import RowBase, StaleFormSave, merge_stale_save, row_version
from schemas import MRIBrainCreate, ROPScreeningCreate

EID = "99-T-002"
USER = SimpleNamespace(id=1, username="tester", role="admin", site_name=None, site=None)


@pytest.fixture
def db(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    monkeypatch.setattr(main, "require_enrollment_access", lambda *a, **k: None)
    rv._known.clear()
    s = sessionmaker(bind=engine)()
    yield s
    s.close()


def rb(version, force=(), keep=(), blank=False):
    base = RowBase(version)
    base.force, base.keep, base.merge_blank = frozenset(force), frozenset(keep), blank
    return base


def _k(**f):
    return MRIBrainCreate(enrollment_id=EID, **f)


def _refused(call) -> StaleFormSave:
    with pytest.raises(HTTPException) as e:
        call()
    assert e.value.status_code == 409
    return e.value


def _audit(db, action):
    return [a.new_values for a in db.query(AuditLog).filter(AuditLog.action == action).all()]


def test_form_k_round_trip(db):
    v1 = main.create_form_k(_k(gestation_weeks=29), db, USER, "none").row_version
    assert v1 and main.get_form_k(EID, db, USER).row_version == v1

    # A page that found no Form K (load failed / opened before the first save)
    e = _refused(lambda: main.create_form_k(_k(), db, USER, "none"))
    assert "has not loaded" in e.detail and e.no_saved_copy

    v2 = main.update_form_k(EID, _k(gestation_weeks=30), db, USER, v1).row_version
    assert v2 != v1
    # Saving with nothing changed keeps the version; no header (mobile app) = as before
    assert main.update_form_k(EID, _k(gestation_weeks=30), db, USER, v2).row_version == v2
    main.update_form_k(EID, _k(gestation_weeks=29), db, USER, None)


def test_older_copy_is_merged_when_nothing_clashes(db):
    v1 = main.create_form_k(_k(gestation_weeks=29, scanner="1.5T"), db, USER, "none").row_version
    # Tab A (holds v1) changes the gestation
    main.update_form_k(EID, _k(gestation_weeks=30, scanner="1.5T"), db, USER, v1)
    # Tab B still holds v1 and changes only the scanner; it sends its old gestation 29
    pv = main.update_form_k(EID, _k(gestation_weeks=29, scanner="3T"), db, USER, v1).row_version
    db.expire_all()
    saved = main.get_form_k(EID, db, USER)
    assert (saved.gestation_weeks, saved.scanner) == (30, "3T")     # A's change kept, B's saved
    assert pv.startswith("p") and pv != saved.row_version          # B still shows 29

    # Tab B saves again (still showing 29): the old 29 is still never written
    main.update_form_k(EID, _k(gestation_weeks=29, scanner="3T", sedation=True), db, USER, pv)
    db.expire_all()
    saved = main.get_form_k(EID, db, USER)
    assert (saved.gestation_weeks, saved.scanner, saved.sedation) == (30, "3T", True)
    merged = _audit(db, "FORM_SAVE_MERGED")
    assert merged and merged[0]["kept_colleague_changes"] == ["gestation_weeks"]


def test_same_question_changed_on_both_sides_is_refused_with_the_fields(db):
    v1 = main.create_form_k(_k(gestation_weeks=29, scanner="1.5T"), db, USER, "none").row_version
    main.update_form_k(EID, _k(gestation_weeks=30, scanner="1.5T"), db, USER, v1)

    e = _refused(lambda: main.update_form_k(EID, _k(gestation_weeks=31, scanner="3T"), db, USER, v1))
    assert "Nothing was saved" in e.detail and not e.no_saved_copy
    assert e.conflicts == [{"field": "gestation_weeks", "label": "Gestation weeks",
                            "yours": "31", "saved": "30"}]
    db.rollback()
    assert _audit(db, "FORM_SAVE_REFUSED")[0]["fields"] == ["gestation_weeks"]
    db.expire_all()
    assert main.get_form_k(EID, db, USER).scanner == "1.5T"           # nothing of B saved

    # "Keep the saved": B's other change is saved, the clash keeps 30
    main.update_form_k(EID, _k(gestation_weeks=31, scanner="3T"), db, USER,
                       rb(v1, keep=["gestation_weeks"]))
    db.expire_all()
    saved = main.get_form_k(EID, db, USER)
    assert (saved.gestation_weeks, saved.scanner) == (30, "3T")

    # "Keep mine" from another old tab: its value wins for that question only
    main.update_form_k(EID, _k(gestation_weeks=32, scanner="1.5T"), db, USER,
                       rb(v1, force=["gestation_weeks"], keep=["scanner"]))
    db.expire_all()
    saved = main.get_form_k(EID, db, USER)
    assert (saved.gestation_weeks, saved.scanner) == (32, "3T")


def test_page_with_no_saved_copy_adds_only_its_entries_when_asked(db):
    main.create_form_k(_k(gestation_weeks=29, scanner="1.5T"), db, USER, "none")
    blank = _k(gestation_weeks=33, sedation=True)       # page that never loaded the form
    e = _refused(lambda: main.create_form_k(blank, db, USER, "none"))
    assert e.no_saved_copy and [c["field"] for c in e.conflicts] == ["gestation_weeks"]
    db.rollback()

    main.create_form_k(_k(gestation_weeks=33, sedation=True), db, USER, rb("none", blank=True))
    db.expire_all()
    saved = main.get_form_k(EID, db, USER)
    # empty field filled, saved answers kept (the clash and the scanner the page never had)
    assert (saved.gestation_weeks, saved.scanner, saved.sedation) == (29, "1.5T", True)


def test_version_without_a_fingerprint_is_refused_as_before(db):
    main.create_form_k(_k(gestation_weeks=29), db, USER, "none")
    e = _refused(lambda: main.update_form_k(EID, _k(gestation_weeks=30), db, USER, "0123456789abcdef0123"))
    assert "another screen" in e.detail and e.conflicts == []
    main.update_form_k(EID, _k(gestation_weeks=30), db, USER, "unknown")   # cannot tell: no check


def test_version_of_an_older_duplicate_row_is_merged_against_the_newest(db):
    old = NeonatalMorbidities(enrollment_id=EID, nec=False)
    db.add(old)
    db.commit()
    v_old = row_version(old)
    db.add(NeonatalMorbidities(enrollment_id=EID, nec=True))
    db.commit()

    class H(BaseModel):
        enrollment_id: str
        nec: Optional[bool] = None
    # the page loaded the old row (nec False) and sends it unchanged: the newer True is kept
    data = H(enrollment_id=EID, nec=False)
    main.guard_form_save(db, NeonatalMorbidities, EID, v_old, "Form H", data=data, user=USER)
    assert data.nec is True and "nec" not in data.model_fields_set


class FormBLike(BaseModel):
    enrollment_id: str
    a: Optional[str] = None
    b: Optional[str] = None
    cleared_fields: Optional[List[str]] = None


def test_none_is_skip_and_cleared_fields(db):
    rec = NeonatalMorbidities(enrollment_id=EID, nec=True, outcome="Discharged")
    db.add(rec)
    db.commit()
    v1 = row_version(rec)
    rec.outcome = "Died"                # a colleague (DMS end of stay) sets the outcome
    db.commit()

    class P(BaseModel):
        enrollment_id: str
        nec: Optional[bool] = None
        outcome: Optional[str] = None
        cleared_fields: Optional[List[str]] = None
    # Form B style: None is never written, so a None is not "my change"
    data = P(enrollment_id=EID, nec=None, outcome=None)
    merge_stale_save(db, rec, v1, data, "Form B", user=USER, none_is_skip=True)
    assert data.outcome == "Died" and "outcome" not in data.model_fields_set
    # clearing a field the colleague changed is a clash
    data = P(enrollment_id=EID, cleared_fields=["outcome"])
    with pytest.raises(StaleFormSave) as e:
        merge_stale_save(db, rec, v1, data, "Form B", user=USER, none_is_skip=True)
    assert e.value.conflicts[0]["field"] == "outcome"
    db.rollback()
    # ... kept saved on request: removed from cleared_fields
    data = P(enrollment_id=EID, cleared_fields=["outcome"])
    merge_stale_save(db, rec, rb(v1, keep=["outcome"]), data, "Form B", user=USER, none_is_skip=True)
    assert data.cleared_fields == []


def test_same_value_spelled_differently_is_not_a_change():
    n = rv._norm
    assert n("08:30") == n(time(8, 30)) == n("08:30:00")
    assert n("1.0") == n(1) == n(1.0)
    assert n("") is None and n("  ") is None
    assert n("2026-12-01T05:00:00Z") == n(datetime(2026, 12, 1, 10, 30, tzinfo=timezone.utc).replace(hour=5, minute=0))
    assert n("2026-12-01") == "2026-12-01"


def test_form_g_rop_and_form_h_lists_carry_versions(db):
    data = ROPScreeningCreate(enrollment_id=EID, screenings=[{"date": "2026-11-01"}])
    v = main.create_rop_screening(data, db, USER, "none")["row_version"]
    assert v and main.get_rop_screening(EID, db, USER)["row_version"] == v
    _refused(lambda: main.create_rop_screening(ROPScreeningCreate(enrollment_id=EID, screenings=[]), db, USER, "none"))
    db.rollback()

    db.add(NeonatalMorbidities(enrollment_id=EID))
    db.commit()
    rows = main.get_neonatal_morbidities(EID, db, USER)
    assert rows and rows[-1].row_version


def test_ae_form_only_refuses_a_page_that_never_loaded_it(db):
    from models import AdverseEvents
    db.add(AdverseEvents(enrollment_id=EID, events=[{"description": "x"}]))
    db.commit()
    # rows are merged for the AE form, so an older copy is let through (list_merge decides)
    main.guard_form_save(db, AdverseEvents, EID, "old-version", "The AE form", check_version=False)
    main.guard_form_save(db, AdverseEvents, EID, None, "The AE form", check_version=False)
    e = _refused(lambda: main.guard_form_save(db, AdverseEvents, EID, "none", "The AE form", check_version=False))
    assert e.no_saved_copy


def test_snapshots_hold_fingerprints_not_values(db):
    from models import FormRowSnapshot
    main.create_form_k(_k(scanner="Siemens 3T secret"), db, USER, "none")
    blobs = " ".join(str(s.digests) for s in db.query(FormRowSnapshot).all())
    assert blobs and "Siemens" not in blobs
