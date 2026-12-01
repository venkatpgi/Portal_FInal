"""Stillbirth after consent (PI 2026-12-01)."""
from datetime import date

from ops_tasks import woman_tasks
from patient_stage import followup_stage
from pregnancy_followup import followup_errors

TODAY = date(2026, 12, 1)
SCREENED = date(2026, 11, 20)


def _p(outcome, d=date(2026, 11, 30)):
    return {"pregnancy_episodes": [], "pregnancy_outcome": outcome, "pregnancy_outcome_date": d,
            "consent_withdrawn": False, "consent_withdrawn_date": None}


def test_stillbirth_is_a_valid_outcome():
    assert followup_errors(_p("Stillbirth"), "Yes", SCREENED, False, TODAY) == []


def test_stillbirth_refused_while_a_form_b_exists():
    errs = followup_errors(_p("Stillbirth"), "Yes", SCREENED, True, TODAY)
    assert errs and "remove" in errs[0]


def test_stage_and_no_task():
    assert followup_stage([], "Stillbirth", False) == "stillbirth"
    w = {"consent_given": "Yes", "consent_withdrawn": False, "has_form_b": False, "birth_logged": False,
         "pregnancy_outcome": "Stillbirth", "ga_weeks": 30, "ga_days": 0, "screened_on": date(2026, 9, 1)}
    assert woman_tasks(w, TODAY) == []
