"""A death, discharge or back-referral carried into the other forms (gap list
2026-12-11, A2).

The end of stay is entered first in the Daily Monitoring Sheet ("Record death
or discharge", which writes Form H's outcome, date and time) or by Helper 4
"Survived the day: No" (stay_end.py). The other forms must agree with it:

  helper4   Helper 4 "Survived the day: Yes" on the day of death, or
            "Survived the day: No" while the outcome is a discharge
  form_h    hospital course outcome (H12) not Died while Helper 4 or an SAE
            report records a death
  form_i    Form I mortality <= 7 days / <= 28 days / in hospital not Yes
  form_k    Form K (36/40/44-week assessment) "Death: No" for a week reached
            after the death
  sae       an SAE report records a death the daily sheet does not have, or
            on another date

Warned on each form (frontend utils/deathCarry.js, app
lib/utils/death_carry.dart, same rules) and raised as data query
DEATH_NOT_CARRIED, one per form. Never refused.
"""
from __future__ import annotations

from datetime import date, timedelta
from typing import Optional


def _d(v) -> Optional[date]:
    if v is None or v == "":
        return None
    if isinstance(v, date):
        return v
    return date.fromisoformat(str(v)[:10])


def _dmy(v) -> str:
    d = _d(v)
    return d.strftime("%d/%m/%Y") if d else "-"


def _yes(v) -> bool:
    return v is True or str(v).strip().lower() in ("yes", "true")


def _no(v) -> bool:
    return v is False or str(v).strip().lower() in ("no", "false")


# ------------------------------------------------------------------ facts
def facts_from(*, dob, ga_days, sheet1, form_h_outcome, form_h_date, form_h_time, helper4_days, sae_deaths) -> dict:
    """helper4_days: [(nicu_day, survived_the_day)]; sae_deaths: [(report id, date of death)]."""
    sheet1 = _d(sheet1)
    no_days = sorted(d for d, s in helper4_days if s is False and d)
    h4_day = no_days[0] if no_days else None
    h4_date = sheet1 + timedelta(days=h4_day - 1) if sheet1 and h4_day else None
    h_date = _d(form_h_date)
    h_died = form_h_outcome == "Died"
    # the death: Form H (from the daily sheet) first, else Helper 4
    death = h_date if h_died and h_date else h4_date
    return {
        "dob": _d(dob).isoformat() if _d(dob) else None,
        "ga_days": ga_days,
        "sheet1": sheet1.isoformat() if sheet1 else None,
        "form_h_outcome": form_h_outcome or None,
        "form_h_date": h_date.isoformat() if h_date else None,
        "died": bool(h_died or h4_day),
        "death_date": death.isoformat() if death else None,
        "death_time": (form_h_time or None) if h_died else None,
        "helper4_death_day": h4_day,
        "helper4_death_date": h4_date.isoformat() if h4_date else None,
        "helper4_yes_days": sorted(d for d, s in helper4_days if s is True and d),
        "sae_deaths": [{"id": i, "date": _d(w).isoformat() if _d(w) else None} for i, w in sae_deaths],
    }


def facts(db, enrollment_id: str) -> dict:
    from models import (BirthResuscitation, MetabRenalVascEyeDayLog, NeonatalMorbidities, SAEReport)
    from sae_rules import is_fatal
    from sheet_day import first_sheet_for
    br = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == enrollment_id).first()
    nm = (db.query(NeonatalMorbidities).filter(NeonatalMorbidities.enrollment_id == enrollment_id)
          .order_by(NeonatalMorbidities.id.desc()).first())
    days = [(r.nicu_day, r.survived_the_day) for r in db.query(MetabRenalVascEyeDayLog)
            .filter(MetabRenalVascEyeDayLog.enrollment_id == enrollment_id)]
    saes = [(r.id, r.date_of_death) for r in db.query(SAEReport)
            .filter(SAEReport.enrollment_id == enrollment_id, SAEReport.withdrawn_at.is_(None)) if is_fatal(r)]
    ga = (br.gestation_weeks * 7 + (br.gestation_days or 0)) if br and br.gestation_weeks is not None else None
    return facts_from(dob=br.date_of_birth if br else None, ga_days=ga, sheet1=first_sheet_for(br),
                      form_h_outcome=nm.outcome if nm else None, form_h_date=nm.discharge_date if nm else None,
                      form_h_time=nm.death_time if nm else None, helper4_days=days, sae_deaths=saes)


def _where(f) -> str:
    if f["form_h_outcome"] == "Died" and f["form_h_date"]:
        return f"the daily monitoring sheet / Form H record the death on {_dmy(f['form_h_date'])}"
    return f"Helper 4 records the death on Day {f['helper4_death_day']} ({_dmy(f['helper4_death_date'])})"


def _death_day(f) -> Optional[int]:
    """Helper day of the death (days count from the first sheet, as stay_end.py)."""
    if not f["death_date"] or not f["sheet1"]:
        return f["helper4_death_day"]
    return (_d(f["death_date"]) - _d(f["sheet1"])).days + 1


# ------------------------------------------------------------------ rules
def helper4_note(f, day, survived) -> Optional[str]:
    if day is None:
        return None
    if _yes(survived) and f["died"] and _death_day(f) == int(day):
        return f"\"Survived the day: Yes\", but {_where(f)} (Day {_death_day(f)}). Check which is right."
    if _no(survived) and f["form_h_outcome"] and f["form_h_outcome"] != "Died":
        return (f"\"Survived the day: No\" means the baby died, but the daily monitoring sheet / Form H outcome is "
                f"{f['form_h_outcome']} ({_dmy(f['form_h_date'])}). Check which is right.")
    return None


def hospital_course_note(f, outcome) -> Optional[str]:
    outcome = (outcome or "").strip()
    if not outcome or outcome == "Died":
        return None
    why = []
    if f["helper4_death_day"]:
        why.append(f"Helper 4 Day {f['helper4_death_day']} says the baby did not survive the day")
    if f["sae_deaths"]:
        why.append("an SAE report records a death (" + ", ".join(f"#{s['id']}" for s in f["sae_deaths"]) + ")")
    if not why:
        return None
    return f"The outcome is {outcome}, but " + " and ".join(why) + ". Check which is right."


def form_i_notes(f, data) -> list[tuple[str, str]]:
    """[(field, text)] for Form I's mortality answers."""
    if not f["died"] or not f["death_date"]:
        return []
    out = []
    age = (_d(f["death_date"]) - _d(f["dob"])).days if f["dob"] else None
    when = _where(f)
    if age is not None and age <= 7 and not _yes(data.get("mortality_7_days")):
        out.append(("mortality_7_days", f"Mortality ≤ 7 days should be Yes: {when} (age {age} days)."))
    if age is not None and age <= 28 and not _yes(data.get("mortality_28_days")):
        out.append(("mortality_28_days", f"Mortality ≤ 28 days should be Yes: {when} (age {age} days)."))
    if not _yes(data.get("mortality_in_hospital")):
        out.append(("mortality_in_hospital", f"Mortality in hospital should be Yes: {when}."))
    return out


def week_date(f, weeks) -> Optional[date]:
    """Date the baby reaches `weeks` of postmenstrual age."""
    if not f["dob"] or f["ga_days"] is None or weeks in (None, ""):
        return None
    return _d(f["dob"]) + timedelta(days=int(weeks) * 7 - int(f["ga_days"]))


def form_k_note(f, weeks, death) -> Optional[str]:
    if not f["died"] or not f["death_date"] or not _no(death):
        return None
    reached = week_date(f, weeks)
    if reached is None or reached < _d(f["death_date"]):
        return None
    return (f"Death is No, but {_where(f)}, before {weeks} weeks (reached on {_dmy(reached)}). "
            "Check which is right.")


def sae_note(f, sae_id, death_date) -> Optional[str]:
    if not f["died"]:
        return ("This SAE report records a death, but the daily monitoring sheet has none: record it there first "
                "(\"Record death or discharge\").")
    if death_date and f["death_date"] and _d(death_date) != _d(f["death_date"]):
        return (f"The date of death here is {_dmy(death_date)}, but {_where(f)}. Check which is right.")
    return None


# ------------------------------------------------------------------ data query
def problems(f, form_i=None, form_k_rows=()) -> list[tuple[str, str, str]]:
    """[(key, title, text)] for one baby from saved data."""
    out = []
    dd = _death_day(f)
    if f["died"] and dd is not None and dd in f["helper4_yes_days"]:
        out.append(("helper4", "Helper 4 says the baby survived the day of death",
                    f"Helper 4 Day {dd}: {helper4_note(f, dd, True)}"))
    elif f["helper4_death_day"] and f["form_h_outcome"] and f["form_h_outcome"] != "Died":
        out.append(("helper4", "Helper 4 death but the outcome is a discharge",
                    f"Helper 4 Day {f['helper4_death_day']}: {helper4_note(f, f['helper4_death_day'], False)}"))
    n = hospital_course_note(f, f["form_h_outcome"])
    if n:
        out.append(("form_h", "Hospital course outcome does not match a death", n))
    if form_i is not None:
        notes = form_i_notes(f, {k: getattr(form_i, k, None) for k in
                                 ("mortality_7_days", "mortality_28_days", "mortality_in_hospital")})
        if notes:
            out.append(("form_i", "Death not carried into Form I", " ".join(t for _, t in notes)))
    for rid, weeks, death in form_k_rows:
        n = form_k_note(f, weeks, death)
        if n:
            out.append((f"form_k/{weeks}", f"Form K {weeks}-week assessment says the baby is alive", n))
    for s in f["sae_deaths"]:
        n = sae_note(f, s["id"], s["date"])
        if n:
            out.append((f"sae/{s['id']}", "SAE death not in the daily monitoring sheet" if not f["died"]
                        else "SAE date of death differs", f"SAE report #{s['id']}: {n}"))
    return out


def all_problems(db) -> list[dict]:
    """Every randomised baby with a death or end of stay recorded anywhere."""
    from sqlalchemy import text
    from models import ExternalHospitalAssessment, StudyOutcomes
    eids = {r[0] for r in db.execute(text(
        "SELECT enrollment_id FROM neonatal_morbidities WHERE COALESCE(TRIM(outcome), '') <> '' "
        "UNION SELECT enrollment_id FROM metab_renal_vasc_eye_day_logs WHERE survived_the_day IS FALSE "
        "UNION SELECT enrollment_id FROM sae_reports WHERE withdrawn_at IS NULL"))}
    out = []
    for eid in sorted(e for e in eids if e):
        f = facts(db, eid)
        if not f["died"] and not f["sae_deaths"]:
            continue
        so = (db.query(StudyOutcomes).filter(StudyOutcomes.enrollment_id == eid)
              .order_by(StudyOutcomes.id.desc()).first())
        ks = [(r.id, r.assessment_weeks, r.death) for r in db.query(ExternalHospitalAssessment)
              .filter(ExternalHospitalAssessment.enrollment_id == eid)]
        for key, title, detail in problems(f, so, ks):
            out.append({"enrollment_id": eid, "key": key, "title": title, "detail": detail,
                        "death_date": f["death_date"]})
    return out
