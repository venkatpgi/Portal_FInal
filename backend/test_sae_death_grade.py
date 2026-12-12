"""SAE death vs grade / outcome (gap list 2026-12-11, A1): warn and raise a
data query, never refuse."""
from datetime import datetime
from types import SimpleNamespace as NS

from data_checks import CHECKS, check_sae_death_grade
from sae_rules import apply_rules, death_grade_problems


def one(**kw):
    r = {"multi_sae": False, "events": None, "diagnosis": "Pulmonary haemorrhage", "seriousness": [],
         "severity": None, "outcome": None, "death_from_event": None, "ongoing": False}
    r.update(kw)
    return r


def ev(term="NEC", **kw):
    e = {"row_id": "a", "term": term, "grade": None, "outcome": None, "seriousness": [], "led_to_death": False}
    e.update(kw)
    return e


def test_walkthrough_case_death_grade_1_resolved_ongoing():
    p = death_grade_problems(one(seriousness=["Death"], severity="Grade 1 — Mild", outcome="Resolved",
                                 death_from_event=True, ongoing=True))
    assert len(p) == 2
    assert "Grade 1 — Mild" in p[0] and "Grade 5 — Death" in p[0]
    assert "Resolved" in p[1] and "Fatal" in p[1]
    assert not any("ngoing" in x for x in p)      # ongoing at death is the PI rule, not a problem


def test_death_grade_5_fatal_is_fine():
    assert death_grade_problems(one(seriousness=["Death"], severity="Grade 5 — Death", outcome="Fatal",
                                    death_from_event=True)) == []


def test_outcome_fatal_without_death_tick_still_needs_grade_5():
    p = death_grade_problems(one(severity="Grade 3 — Severe", outcome="Fatal", death_from_event=True))
    assert len(p) == 1 and "Grade 3 — Severe" in p[0]


def test_no_grade_and_no_outcome_on_a_death():
    p = death_grade_problems(one(seriousness=["Death"], death_from_event=True))
    assert "grade is not chosen" in p[0] and "outcome is not chosen" in p[1]


def test_grade_5_without_a_death():
    p = death_grade_problems(one(severity="Grade 5 — Death", outcome="Not Resolved"))
    assert len(p) == 1 and "not marked as leading to the death" in p[0]


def test_no_death_low_grade_is_fine():
    assert death_grade_problems(one(severity="Grade 2 — Moderate", outcome="Resolved")) == []


def test_several_saes():
    r = {"multi_sae": True, "events": [
        ev("NEC", grade="3", seriousness=["Death"], led_to_death=True, outcome="Fatal"),
        ev("Sepsis", row_id="b", grade="5", outcome="Not Resolved"),
        ev("Death, cause not known", row_id="c", seriousness=["Death"], led_to_death=True),
    ]}
    p = death_grade_problems(r)
    assert len(p) == 2
    assert p[0].startswith("SAE 1 (NEC) led to the death but its grade is Grade 3 — Severe")
    assert p[1].startswith("SAE 2 (Sepsis) is Grade 5 — Death")


def test_several_saes_outcome_filled_by_server():
    # summarize() sets Fatal on the SAE that led to the death, so only the grade is left to warn about
    p = {"multi_sae": True, "report_type": "Follow-up", "seriousness": [], "outcome": None,
         "events": [ev("NEC", grade="2", seriousness=["Death"], outcome="Resolved")]}
    assert apply_rules(p) is None
    probs = death_grade_problems(p)
    assert len(probs) == 1 and "Grade 2 — Moderate" in probs[0]


def test_save_is_not_refused():
    assert apply_rules(one(report_type="Follow-up", seriousness=["Death"], severity="Grade 1 — Mild",
                           outcome="Resolved", death_from_event=True, ongoing=True)) is None


class _Q:
    def __init__(self, rows):
        self.rows = rows

    def filter(self, *a):
        return self

    def all(self):
        return [r for r in self.rows if r.withdrawn_at is None]


def _row(**kw):
    base = dict(id=7, enrollment_id="01-D-901", site="PGIMER", report_type="Initial", report_date="2026-12-11",
                withdrawn_at=None, updated_at=datetime(2026, 12, 11, 10), created_at=None)
    base.update(one(**kw))
    return NS(**base)


def test_data_query():
    assert next(c for c in CHECKS if c.check_id == "SAE_DEATH_GRADE_OUTCOME").area == "Safety"
    bad = _row(seriousness=["Death"], severity="Grade 1 — Mild", outcome="Resolved", death_from_event=True)
    good = _row(id=8, seriousness=["Death"], severity="Grade 5 — Death", outcome="Fatal", death_from_event=True)
    gone = _row(id=9, severity="Grade 5 — Death", withdrawn_at=datetime(2026, 12, 11))
    ctx = {"db": NS(query=lambda m: _Q([bad, good, gone])), "site_of_eid": {}, "now": datetime(2026, 12, 12)}
    out = check_sae_death_grade(ctx)
    assert len(out) == 1
    f = out[0]
    assert (f["record_type"], f["record_key"], f["site_name"]) == ("enrollment", "01-D-901/sae/7", "PGIMER")
    assert "Grade 1 — Mild" in f["detail"] and "Resolved" in f["detail"]
    assert f["facts"]["report"] == 7 and len(f["facts"]["problems"]) == 2
