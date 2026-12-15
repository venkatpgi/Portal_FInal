"""Form saves refused when the page does not hold the saved copy (row_version.py).

Same failure as Form F (01-B-001 / 01-B-006, 2026-12-15) on the other
one-record-per-baby forms: a page that failed to load, or an older tab /
colleague's screen, used to overwrite the saved form."""
from types import SimpleNamespace

import pytest
from fastapi import HTTPException
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import main
from db import Base
from models import NeonatalMorbidities
from row_version import refuse_stale_save, row_version
from schemas import MRIBrainCreate, ROPScreeningCreate

EID = "99-T-002"
USER = SimpleNamespace(id=1, username="tester", role="admin", site_name=None, site=None)


@pytest.fixture
def db(monkeypatch):
    engine = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    monkeypatch.setattr(main, "require_enrollment_access", lambda *a, **k: None)
    s = sessionmaker(bind=engine)()
    yield s
    s.close()


def _k(**f):
    return MRIBrainCreate(enrollment_id=EID, **f)


def _refused(call):
    with pytest.raises(HTTPException) as e:
        call()
    assert e.value.status_code == 409
    return e.value.detail


def test_form_k_round_trip(db):
    v1 = main.create_form_k(_k(gestation_weeks=29), db, USER, "none").row_version
    assert v1 and main.get_form_k(EID, db, USER).row_version == v1

    # A page that found no Form K (load failed / opened before the first save)
    assert "has not loaded" in _refused(lambda: main.create_form_k(_k(), db, USER, "none"))

    # The page that loaded v1 saves; an older tab still holding v1 is then refused
    v2 = main.update_form_k(EID, _k(gestation_weeks=30), db, USER, v1).row_version
    assert v2 != v1
    assert "another screen" in _refused(lambda: main.update_form_k(EID, _k(), db, USER, v1))
    db.expire_all()
    assert main.get_form_k(EID, db, USER).gestation_weeks == 30

    # Saving with nothing changed keeps the version; no header (mobile app) = as before
    assert main.update_form_k(EID, _k(gestation_weeks=30), db, USER, v2).row_version == v2
    main.update_form_k(EID, _k(gestation_weeks=29), db, USER, None)


def test_form_g_rop_and_form_h_lists_carry_versions(db):
    data = ROPScreeningCreate(enrollment_id=EID, screenings=[{"date": "2026-11-01"}])
    v = main.create_rop_screening(data, db, USER, "none")["row_version"]
    assert v and main.get_rop_screening(EID, db, USER)["row_version"] == v
    _refused(lambda: main.create_rop_screening(ROPScreeningCreate(enrollment_id=EID, screenings=[]), db, USER, "none"))

    db.add(NeonatalMorbidities(enrollment_id=EID))
    db.commit()
    rows = main.get_neonatal_morbidities(EID, db, USER)
    assert rows and rows[-1].row_version


def test_guard_accepts_a_version_of_an_older_duplicate_row():
    engine = create_engine("sqlite://")
    Base.metadata.create_all(engine)
    s = sessionmaker(bind=engine)()
    old, new = NeonatalMorbidities(enrollment_id=EID), NeonatalMorbidities(enrollment_id=EID, nec=True)
    s.add_all([old, new])
    s.commit()
    refuse_stale_save(new, row_version(old), "Form H", others=[old])      # duplicate: as before
    refuse_stale_save(new, "unknown", "Form H")
    refuse_stale_save(None, "none", "Form H")
    with pytest.raises(Exception):
        refuse_stale_save(new, "deadbeef", "Form H", others=[old])


def test_ae_form_only_refuses_a_page_that_never_loaded_it(db):
    from models import AdverseEvents
    db.add(AdverseEvents(enrollment_id=EID, events=[{"description": "x"}]))
    db.commit()
    # rows are merged for the AE form, so an older copy is let through (list_merge decides)
    main.guard_form_save(db, AdverseEvents, EID, "old-version", "The AE form", check_version=False)
    main.guard_form_save(db, AdverseEvents, EID, None, "The AE form", check_version=False)
    _refused(lambda: main.guard_form_save(db, AdverseEvents, EID, "none", "The AE form", check_version=False))
