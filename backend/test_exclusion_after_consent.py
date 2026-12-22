"""Exclusion criterion recorded on Form A after consent (exclusion_after_consent.py)."""
from datetime import datetime

import pytest

import exclusion_after_consent as eac


def _row(**kw):
    base = dict(exclusion_present=True, exclusion_reasons="Fetal hydrops", consent_given="Yes",
                consent_datetime=datetime(2026, 12, 3, 10, 15))
    base.update(kw)
    return base


def test_found_only_with_exclusion_and_consent_yes():
    assert eac.found_after_consent(_row())
    assert not eac.found_after_consent(_row(exclusion_present=False))
    assert not eac.found_after_consent(_row(consent_given=None))      # excluded at screening, never consented
    assert not eac.found_after_consent(_row(consent_given="No"))
    assert not eac.found_after_consent(None)


def test_reasons_in_words_without_abbreviations():
    r = _row(exclusion_reasons="Structural anomaly, IUFD")
    assert eac.reasons(r) == ["major structural anomaly suspected or confirmed before birth",
                              "intrauterine fetal death"]


def test_explanation_says_what_changed_and_keeps_consent():
    text = eac.explanation(_row())
    assert text.startswith("Consent was taken on 03/12/2026, and an exclusion criterion was then recorded on "
                           "Form A: fetal hydrops.")
    assert text.endswith("Form A: fetal hydrops. The consent is no longer valid. The baby is now excluded after "
                         "consent: the forms after Form A are locked.")
    assert "audit trail" not in text and "data query" not in text
    assert eac.explanation(_row(consent_datetime=None)).startswith("Consent was already taken,")


def test_screening_status_stays_excluded_and_consent_untouched():
    from types import SimpleNamespace
    from screening_status import compute_screening_status
    s = SimpleNamespace(gestation_known="Yes", ga_source=None, gestation_weeks=29, gestation_days=2,
                        exclusion_present=True, consent_given="Yes")
    assert compute_screening_status(s) == "Screen Failure"
    assert s.consent_given == "Yes"


@pytest.fixture
def db():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from models import Base, Screening
    eng = create_engine("sqlite://")
    Base.metadata.create_all(eng, tables=[Screening.__table__])
    return sessionmaker(bind=eng)()


def _screening(db, sid, **kw):
    from models import Screening
    base = dict(screening_id=sid, site_name="PGIMER", enrollment_id=None, gestation_weeks=29, gestation_days=0,
                exclusion_present=True, exclusion_reasons="Fetal hydrops", consent_given="Yes",
                consent_datetime=datetime(2026, 12, 3, 10, 0), explicitly_saved=True, is_deleted=False,
                updated_at=datetime(2026, 12, 20, 9, 0))
    base.update(kw)
    db.add(Screening(**base))


def test_data_query_after_save_only(db):
    import data_checks
    _screening(db, "01-0901", enrollment_id="01-D-901")
    _screening(db, "01-0902", explicitly_saved=False)                     # autosave while typing
    _screening(db, "01-0903", consent_given=None)                         # excluded at screening
    _screening(db, "01-0904", exclusion_present=False, exclusion_reasons=None)
    _screening(db, "01-0905", is_deleted=True)
    db.commit()
    found = data_checks.check_exclusion_after_consent({"db": db, "now": datetime(2026, 12, 22)})
    assert [f["record_key"] for f in found] == ["01-0901"]
    f = found[0]
    assert f["record_type"] == "screening" and f["site_name"] == "PGIMER"
    assert f["title"] == "Exclusion criterion recorded after consent"
    assert f["detail"].startswith("Form A 01-0901 (01-D-901): Consent was taken on 03/12/2026")
    assert f["facts"] == {"reasons": ["fetal hydrops"], "consent": "Yes"}
    assert f["due_at"] == datetime(2026, 12, 20, 9, 0)


def test_check_is_registered():
    import data_checks
    c = next(c for c in data_checks.CHECKS if c.check_id == "EXCLUSION_AFTER_CONSENT")
    assert c.area == "Consent / eligibility"


def test_formb_not_eligible_left_to_the_own_query():
    import data_checks
    rows = [dict(screening_id="S1", enrollment_id="01-D-901", site_name="PGIMER", screening_status="Screen Failure",
                 consent_given="Yes", randomised=None, exclusion_present=True),
            dict(screening_id="S2", enrollment_id="01-D-902", site_name="PGIMER", screening_status="Not Eligible",
                 consent_given="No", randomised=None, exclusion_present=False)]
    found = data_checks.check_formb_not_eligible({"formb": rows, "now": datetime(2026, 12, 22)})
    assert [f["record_key"] for f in found] == ["01-D-902"]


def test_form_b_refused_with_the_reason(db):
    from fastapi import HTTPException
    from main import require_eligible_screening_for_form_b
    _screening(db, "01-0901")
    db.commit()
    with pytest.raises(HTTPException) as e:
        require_eligible_screening_for_form_b(db, "01-0901")
    assert e.value.status_code == 422
    assert "exclusion criterion was then recorded on Form A: fetal hydrops" in e.value.detail
    assert "consent is no longer valid" in e.value.detail


def test_tsc_flow_shows_the_after_consent_line():
    import tsc_report as t
    from test_tsc_report import FLOW_CONSORT, _data
    cons = [dict(r) for r in FLOW_CONSORT]
    box4 = next(r for r in cons if r["box"] == 4)
    cons[cons.index(box4)] = {**box4, "sub_rows": box4["sub_rows"] + [
        {"label": "Of these, exclusion found after consent was taken", "by_site": {"PGIMER": 2}}]}
    fb = t.formb_counts([])
    sec = t.flow_section(_data(consort=cons, formb=fb, cols=["PGIMER", "GMCH-A"]))
    rows = {r[0].strip(): r[1:] for r in sec["rows"]}
    assert rows["of these, found after consent was taken (consent no longer valid)"] == ["2", "2", "0"]
    side = next(st["side"] for st in sec["diagram"]["steps"] if st["side"]["text"] == "Excluded after screening")
    assert "- found after consent was taken: 2" in side["lines"]
    # nothing to show: no line
    sec0 = t.flow_section(_data(consort=FLOW_CONSORT, formb=fb, cols=["PGIMER", "GMCH-A"]))
    assert not any("after consent" in r[0] for r in sec0["rows"])


def test_consent_locked_while_exclusion_yes_after_consent():
    from types import SimpleNamespace
    e = SimpleNamespace(consent_given="Yes", exclusion_present=False, consent_taken_by="Geetika",
                        consent_datetime=datetime(2026, 12, 7, 14, 52, 52), relationship_to_participant="Mother")
    same = {"consent_given": "Yes", "consent_taken_by": "Geetika", "consent_datetime": "2026-12-07T14:52",
            "relationship_to_participant": "Mother", "relationship_other": ""}
    # the save that records the exclusion, consent unchanged: allowed
    assert eac.consent_lock_error(e, {**same, "exclusion_present": True}) is None
    # consent changed in the same save as the exclusion: refused
    err = eac.consent_lock_error(e, {**same, "exclusion_present": True, "consent_given": "No"})
    assert err and err.startswith("The consent is locked")
    # exclusion already saved: later consent edits refused, unchanged autosaves allowed
    e.exclusion_present = True
    assert eac.consent_lock_error(e, same) is None
    assert eac.consent_lock_error(e, {**same, "consent_taken_by": "Tanvi Saini"}) == eac.CONSENT_LOCKED_MESSAGE
    # setting the exclusion back to No lifts the lock
    assert eac.consent_lock_error(e, {**same, "exclusion_present": False, "consent_given": "No"}) is None
    # never consented: no lock
    assert eac.consent_lock_error(SimpleNamespace(consent_given=None, exclusion_present=True), {"consent_given": "Yes"}) is None
