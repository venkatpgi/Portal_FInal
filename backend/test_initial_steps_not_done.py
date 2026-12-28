"""Form B 22. Initial steps Not done (initial_steps_not_done.py, PI 2026-12-27)."""
from datetime import date, datetime

import pytest

import initial_steps_not_done as nd


@pytest.fixture
def db():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from models import Base, Screening, BirthResuscitation, AuditLog
    eng = create_engine("sqlite://")
    Base.metadata.create_all(eng, tables=[Screening.__table__, BirthResuscitation.__table__, AuditLog.__table__])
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


def test_reason_must_be_stillbirth_forego_or_other():
    from pydantic import ValidationError
    from schemas import BirthResuscitationCreate
    assert BirthResuscitationCreate(initial_steps_not_done_reason=nd.FOREGO).initial_steps_not_done_reason == nd.FOREGO
    assert BirthResuscitationCreate(initial_steps_not_done_reason="").initial_steps_not_done_reason is None
    assert BirthResuscitationCreate(initial_steps_not_done_reason="Other").initial_steps_not_done_reason == "Other"
    with pytest.raises(ValidationError):
        BirthResuscitationCreate(initial_steps_not_done_reason="Something else")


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


# ---- two stillbirth routes (PI 2026-12-27) ---------------------------------

def test_form_a_outcome_follows_a_declared_stillbirth():
    from types import SimpleNamespace as NS
    sb = NS(initial_steps_not_done=True, initial_steps_not_done_reason=nd.STILLBIRTH, date_of_birth=date(2026, 12, 20))
    live = NS(initial_steps_not_done=False, initial_steps_not_done_reason=None, date_of_birth=date(2026, 12, 20))
    assert nd.stillbirth_outcome_update(NS(pregnancy_outcome=None), [sb]) == {
        "pregnancy_outcome": "Stillbirth", "pregnancy_outcome_date": date(2026, 12, 20)}
    assert nd.stillbirth_outcome_update(NS(pregnancy_outcome="Delivered here"), [sb])["pregnancy_outcome"] == "Stillbirth"
    assert nd.stillbirth_outcome_update(NS(pregnancy_outcome=None), [sb, live]) is None      # twin born alive
    assert nd.stillbirth_outcome_update(NS(pregnancy_outcome="Lost to follow-up"), [sb]) is None  # left to the query
    assert nd.stillbirth_outcome_update(NS(pregnancy_outcome=None), []) is None


def test_form_b_accepted_for_a_stillbirth_on_form_a(db):
    from fastapi import HTTPException
    from main import require_eligible_screening_for_form_b
    _mother(db, "01-1201", pregnancy_outcome="Stillbirth", pregnancy_outcome_date=date(2026, 12, 20))
    db.commit()
    with pytest.raises(HTTPException):
        require_eligible_screening_for_form_b(db, "01-1201")                      # an ordinary Form B
    require_eligible_screening_for_form_b(db, "01-1201", stillbirth_form_b=True)  # 22 Not done, stillbirth
    _baby(db, "01-1201", initial_steps_not_done=True, initial_steps_not_done_reason=nd.STILLBIRTH)
    db.commit()
    require_eligible_screening_for_form_b(db, "01-1201")                          # editing that Form B


def test_stillbirth_query_when_forms_disagree(db):
    import data_checks
    _mother(db, "01-1301")                                    # Form B stillbirth, Form A silent
    _baby(db, "01-1301", initial_steps_not_done=True, initial_steps_not_done_reason=nd.STILLBIRTH)
    _mother(db, "01-1302", pregnancy_outcome="Stillbirth")     # Form A stillbirth, Form B live baby
    _baby(db, "01-1302", initial_steps_not_done=False)
    _mother(db, "01-1303", pregnancy_outcome="Stillbirth")     # agree
    _baby(db, "01-1303", initial_steps_not_done=True, initial_steps_not_done_reason=nd.STILLBIRTH)
    _mother(db, "01-1304", pregnancy_outcome="Delivered here")  # twins, one stillborn: agree
    _baby(db, "01-1304", 1, initial_steps_not_done=False)
    _baby(db, "01-1304", 2, initial_steps_not_done=True, initial_steps_not_done_reason=nd.STILLBIRTH)
    db.commit()
    found = data_checks.check_stillbirth_forms_disagree({"db": db, "now": datetime(2026, 12, 28)})
    assert [f["record_key"] for f in found] == ["01-1301", "01-1302"]
    assert "STILLBIRTH_FORMS_DISAGREE" in {c.check_id for c in data_checks.CHECKS}


def test_tsc_flow_stillbirth_lines():
    import tsc_report as t
    from test_tsc_report import FLOW_CONSORT, _data
    cons = [dict(r) for r in FLOW_CONSORT]
    i = next(i for i, r in enumerate(cons) if r["box"] == 7)
    cons[i] = {**cons[i], "sub_rows": (cons[i].get("sub_rows") or []) + [
        {"label": "Stillbirth", "by_site": {"PGIMER": 3}, "sub_rows": [
            {"label": "Recorded on Form A (no Form B)", "by_site": {"PGIMER": 2}},
            {"label": "Declared by obstetrician at delivery (Form B)", "by_site": {"PGIMER": 1}}]}]}
    sec = t.flow_section(_data(consort=cons, formb=t.formb_counts([]), cols=["PGIMER"]))
    rows = {r[0].strip(): r[1:] for r in sec["rows"]}
    assert rows["stillbirth recorded on Form A (no Form B)"][0] == "2"
    assert rows["of these, stillbirth declared by obstetrician at delivery"][0] == "1"


def test_other_reason_makes_consent_invalid_like_forego(db):
    """PI 2026-12-28: 22 (a) Other (unforeseen reason) makes the consent invalid
    when no baby is randomised; a randomised twin keeps it valid."""
    _seed(db)
    _mother(db, "01-1005")
    _baby(db, "01-1005", initial_steps_not_done=True, initial_steps_not_done_reason=nd.OTHER,
          initial_steps_not_done_other="cord avulsion, baby taken away")
    _mother(db, "01-1006")
    _baby(db, "01-1006", 1, randomised=True, required_resuscitation=True, initial_steps=True,
          enrollment_id="01-A-906")
    _baby(db, "01-1006", 2, initial_steps_not_done=True, initial_steps_not_done_reason=nd.OTHER)
    db.commit()
    assert nd.forego_mothers(db) == {"01-1003", "01-1005"}
    assert nd.consent_invalid_note(db, "01-1005") == nd.CONSENT_INVALID_NOTE
    assert nd.consent_invalid_note(db, "01-1002") is None      # a stillbirth keeps the consent
    assert nd.consent_invalid_note(db, "01-1006") is None
