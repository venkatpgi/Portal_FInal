"""Death / discharge from the Daily Monitoring Sheet carried into the other
forms (gap list 2026-12-11, A2)."""
from datetime import date
from types import SimpleNamespace as NS

from data_checks import CHECKS
from death_carry import (facts_from, form_i_notes, form_k_note, helper4_note, hospital_course_note, problems,
                         sae_note, week_date)

DOB = date(2026, 12, 11)


def f(**kw):
    base = dict(dob=DOB, ga_days=28 * 7, sheet1=DOB, form_h_outcome=None, form_h_date=None, form_h_time=None,
                helper4_days=[], sae_deaths=[])
    base.update(kw)
    return facts_from(**base)


def died_on_dms(day=date(2026, 12, 13), **kw):
    return f(form_h_outcome="Died", form_h_date=day, form_h_time="03:10", **kw)


def test_facts_from_daily_sheet_first():
    x = died_on_dms(helper4_days=[(5, False)])
    assert x["died"] and x["death_date"] == "2026-12-13" and x["death_time"] == "03:10"
    assert x["helper4_death_day"] == 5 and x["helper4_death_date"] == "2026-12-15"


def test_facts_helper4_only():
    x = f(helper4_days=[(1, True), (2, False)])
    assert x["died"] and x["death_date"] == "2026-12-12"


def test_discharge_is_not_a_death():
    x = f(form_h_outcome="Back referred", form_h_date=date(2026, 12, 20))
    assert not x["died"] and x["death_date"] is None
    assert form_i_notes(x, {}) == [] and form_k_note(x, 36, "No") is None


def test_helper4_survived_yes_on_the_day_of_death():
    x = died_on_dms()                       # 13/12 = Day 3
    assert "Survived the day: Yes" in helper4_note(x, 3, True)
    assert helper4_note(x, 2, True) is None
    assert helper4_note(x, 3, "No") is None


def test_helper4_no_while_discharged():
    x = f(form_h_outcome="Discharged", form_h_date=date(2026, 12, 20), helper4_days=[(4, False)])
    assert "outcome is Discharged" in helper4_note(x, 4, False)


def test_hospital_course_outcome():
    x = f(form_h_outcome="Discharged", form_h_date=DOB, helper4_days=[(1, False)], sae_deaths=[(7, DOB)])
    n = hospital_course_note(x, "Discharged")
    assert "Helper 4 Day 1" in n and "#7" in n
    assert hospital_course_note(x, "Died") is None
    assert hospital_course_note(f(), "Discharged") is None


def test_form_i_walkthrough_case():
    x = died_on_dms(date(2026, 12, 11))     # died on the day of birth
    n = dict(form_i_notes(x, {"mortality_7_days": None, "mortality_28_days": "Yes", "mortality_in_hospital": True}))
    assert list(n) == ["mortality_7_days"] and "age 0 days" in n["mortality_7_days"]


def test_form_i_late_death_only_in_hospital():
    x = died_on_dms(date(2027, 1, 30))      # age 50 days
    assert [k for k, _ in form_i_notes(x, {})] == ["mortality_in_hospital"]


def test_form_k():
    x = died_on_dms()                       # 28 weeks at birth: 36 weeks on 05/02/2027
    assert week_date(x, 36) == date(2027, 2, 5)
    assert "before 36 weeks" in form_k_note(x, 36, "No")
    assert form_k_note(x, 36, "Yes") is None and form_k_note(x, 36, None) is None
    late = died_on_dms(date(2027, 2, 20))   # died after 36 weeks: alive at 36 weeks is right
    assert form_k_note(late, 36, False) is None


def test_sae():
    assert "daily monitoring sheet has none" in sae_note(f(), 7, DOB)
    x = died_on_dms()
    assert sae_note(x, 7, date(2026, 12, 13)) is None
    assert "13/12/2026" in sae_note(x, 7, date(2026, 12, 14))


def test_problems_one_per_form():
    x = f(form_h_outcome="Discharged", form_h_date=DOB, helper4_days=[(1, False)], sae_deaths=[(7, DOB)])
    so = NS(mortality_7_days=None, mortality_28_days=None, mortality_in_hospital=True)
    keys = [k for k, _, _ in problems(x, so, [(3, 36, False), (4, 40, None)])]
    assert keys == ["helper4", "form_h", "form_i", "form_k/36"]


def test_problems_none_when_all_agree():
    x = died_on_dms(date(2026, 12, 11), helper4_days=[(1, False)], sae_deaths=[(7, DOB)])
    so = NS(mortality_7_days=True, mortality_28_days=True, mortality_in_hospital=True)
    assert problems(x, so, [(3, 36, True)]) == []


def test_registered():
    c = next(c for c in CHECKS if c.check_id == "DEATH_NOT_CARRIED")
    assert c.area == "Safety"


def test_all_problems_on_a_database():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from death_carry import all_problems, facts
    from models import (AuditLog, BirthResuscitation, ExternalHospitalAssessment, MetabRenalVascEyeDayLog,
                        NeonatalMorbidities, SAEReport, StudyOutcomes)
    eng = create_engine("sqlite://")
    for m in (AuditLog, BirthResuscitation, ExternalHospitalAssessment, MetabRenalVascEyeDayLog, NeonatalMorbidities,
              SAEReport, StudyOutcomes):
        m.__table__.create(eng)
    db = sessionmaker(bind=eng)()
    db.add(BirthResuscitation(enrollment_id="01-D-901", date_of_birth=DOB, time_of_birth=None,
                              gestation_weeks=28, gestation_days=0))
    db.add(NeonatalMorbidities(enrollment_id="01-D-901", outcome="Died", discharge_date=DOB, death_time="10:00"))
    db.add(MetabRenalVascEyeDayLog(enrollment_id="01-D-901", nicu_day=1, survived_the_day=True))
    db.add(SAEReport(enrollment_id="01-D-901", seriousness=["Death"], date_of_death="2026-12-11"))
    db.add(SAEReport(enrollment_id="01-D-901", seriousness=["Death"], date_of_death="2026-12-12",
                     withdrawn_at=__import__("datetime").datetime(2026, 12, 12)))
    db.add(StudyOutcomes(enrollment_id="01-D-901", mortality_in_hospital=True))
    db.add(ExternalHospitalAssessment(enrollment_id="01-D-901", assessment_weeks=36, death=False))
    db.commit()
    x = facts(db, "01-D-901")
    assert x["died"] and x["death_date"] == "2026-12-11" and len(x["sae_deaths"]) == 1
    keys = [p["key"] for p in all_problems(db)]
    assert keys == ["helper4", "form_i", "form_k/36"]
