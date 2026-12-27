"""Form B 22. Initial steps Not done (initial_steps_not_done.py, PI 2026-12-27)."""
from datetime import date, datetime

import pytest

import initial_steps_not_done as nd


@pytest.fixture
def db():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from models import Base, Screening, BirthResuscitation
    eng = create_engine("sqlite://")
    Base.metadata.create_all(eng, tables=[Screening.__table__, BirthResuscitation.__table__])
    return sessionmaker(bind=eng)()


def _mother(db, sid, **kw):
    from models import Screening
    base = dict(screening_id=sid, site_name="PGIMER", gestation_weeks=29, gestation_days=0,
                exclusion_present=False, consent_given="Yes", consent_datetime=datetime(2026, 12, 1, 10, 0),
                screening_datetime=datetime(2026, 12, 1, 9, 0), explicitly_saved=True, is_deleted=False)
    base.update(kw)
    db.add(Screening(**base))


def _baby(db, sid, n=1, **kw):
    from models import BirthResuscitation
    base = dict(screening_id=sid, baby_number=n, date_of_birth=date(2026, 12, 20), randomised=False,
                required_resuscitation=False, initial_steps=False, explicitly_saved=True,
                enrollment_id=f"NR-{sid}-{n}")
    base.update(kw)
    db.add(BirthResuscitation(**base))


def _seed(db):
    _mother(db, "01-1001")                     # vigorous baby
    _baby(db, "01-1001", initial_steps_not_done=False)
    _mother(db, "01-1002")                     # declared stillbirth
    _baby(db, "01-1002", initial_steps_not_done=True, initial_steps_not_done_reason=nd.STILLBIRTH)
    _mother(db, "01-1003")                     # forego: consent invalid
    _baby(db, "01-1003", initial_steps_not_done=True, initial_steps_not_done_reason=nd.FOREGO)
    _mother(db, "01-1004")                     # twins: one randomised, one forego -> consent stays valid
    _baby(db, "01-1004", 1, randomised=True, required_resuscitation=True, initial_steps=True,
          enrollment_id="01-A-904")
    _baby(db, "01-1004", 2, initial_steps_not_done=True, initial_steps_not_done_reason=nd.FOREGO)
    db.commit()


def test_forego_mothers_only_without_a_randomised_baby(db):
    _seed(db)
    assert nd.forego_mothers(db) == {"01-1003"}
    assert nd.forego_mothers(db, date(2026, 12, 19)) == set()     # baby born after the end
    assert nd.consent_invalid_note(db, "01-1003") == nd.CONSENT_INVALID_NOTE
    assert nd.consent_invalid_note(db, "01-1004") is None


# The CONSORT SQL (routers/dashboard.py) needs PostgreSQL: checked on the training database
# in a rolled-back transaction (2026-12-27), not here.


def test_reason_must_be_stillbirth_or_forego():
    from pydantic import ValidationError
    from schemas import BirthResuscitationCreate
    assert BirthResuscitationCreate(initial_steps_not_done_reason=nd.FOREGO).initial_steps_not_done_reason == nd.FOREGO
    assert BirthResuscitationCreate(initial_steps_not_done_reason="").initial_steps_not_done_reason is None
    with pytest.raises(ValidationError):
        BirthResuscitationCreate(initial_steps_not_done_reason="Other")


def test_initial_steps_query_is_prospective(db, monkeypatch):
    import data_checks
    import formb_time_checks
    # SQLite hands booleans back as 0/1; only the date rule is tested here
    monkeypatch.setattr(formb_time_checks, "initial_steps_note", lambda *a: "22. check")
    from models import Screening  # noqa: F401
    _mother(db, "01-1101")
    _baby(db, "01-1101", enrollment_id="NR-01-1101", poor_muscle_tone=True,
          created_at=datetime(2026, 12, 20, 9, 0))                    # before the rule: no query
    _mother(db, "01-1102")
    _baby(db, "01-1102", enrollment_id="NR-01-1102", poor_muscle_tone=True,
          created_at=datetime(2026, 12, 28, 9, 0))                    # after: query
    db.commit()
    found = data_checks.check_formb_initial_steps_conflict({"db": db, "now": datetime(2026, 12, 29),
                                                            "site_of_eid": {}})
    assert [f["record_key"] for f in found] == ["NR-01-1102/formb/initial-steps"]
