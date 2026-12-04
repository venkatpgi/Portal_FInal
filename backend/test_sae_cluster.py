"""Several SAEs in one Form Y report, and "ongoing at death" (PI 2026-12-04)."""
from datetime import date
from types import SimpleNamespace as NS

from safety_dates import ae_problems, form_y_problems, sae_list_problems
from sae_rules import (AT_DEATH, ONGOING, apply_rules, list_rows, mark_14_day, report_events, report_title,
                       unreported_sae)

LIM = {"dob": date(2026, 11, 20), "end": date(2026, 12, 3), "died": True, "today": date(2026, 12, 4)}


def cluster(**kw):
    ev = [
        {"row_id": "a", "term": "NEC", "definition_no": "35 (C154922 | 10052818)",
         "onset_datetime": "2026-12-01T10:00", "ongoing": ONGOING, "grade": "4"},
        {"row_id": "b", "term": "Culture-positive sepsis", "onset_datetime": "2026-12-02T06:00",
         "end_datetime": "2026-12-03T09:00", "grade": "3"},
        {"row_id": "c", "term": "Shock", "onset_datetime": "2026-12-03T02:00", "grade": "5",
         "seriousness": ["Death", "Life-threatening"]},
    ]
    ev[0]["seriousness"] = ["Life-threatening"]
    ev[1]["seriousness"] = ["Inpatient hospitalization/prolongation"]
    return {"report_type": "Initial", "report_date": "2026-12-03", "seriousness": [], "outcome": None,
            "date_of_death": "2026-12-03", "events": ev, "multi_sae": True, **kw}


def test_cluster_fills_the_single_fields():
    p = cluster()
    assert apply_rules(p) is None
    assert p["diagnosis"] == "NEC; Culture-positive sepsis; Shock"
    assert p["onset_datetime"] == "2026-12-01T10:00" and p["end_datetime"] is None and p["ongoing"] is True
    assert p["severity"] == "Grade 5 — Death" and p["death_from_event"] is True
    shock = p["events"][2]
    assert shock["ongoing"] == AT_DEATH and shock["end_datetime"] is None and shock["outcome"] == "Fatal"
    assert report_title(NS(**p)) == "NEC; Culture-positive sepsis; Shock, Death"


def test_death_under_an_sae_makes_the_report_fatal():
    p = cluster()
    assert apply_rules(p) is None
    assert p["seriousness"] == ["Life-threatening", "Inpatient hospitalization/prolongation", "Death"]
    assert p["outcome"] == "Fatal" and p["events"][2]["led_to_death"] is True
    q = cluster()
    q["events"][2]["seriousness"] = ["Life-threatening"]
    assert apply_rules(q) is None and q["outcome"] is None and q["death_from_event"] is None


def test_one_sae_format_ignores_events_and_keeps_end_off_a_fatal_sae():
    one = {"report_type": "Initial", "multi_sae": False, "events": [{"term": "x"}], "diagnosis": "Shock",
           "seriousness": ["Death"], "outcome": "Fatal", "death_from_event": True, "end_datetime": "2026-12-03T17:00"}
    assert "leave its end date empty" in apply_rules(one)
    one["end_datetime"] = None
    assert apply_rules(one) is None and one["events"] is None and one["ongoing"] is True


def test_sae_that_led_to_death_takes_no_end_date():
    p = cluster()
    p["events"][2]["end_datetime"] = "2026-12-03T17:00"
    assert "led to the death: leave its end date empty" in apply_rules(p)
    q = cluster()
    q["events"][0]["end_datetime"] = "2026-12-02T10:00"
    assert "ticked ongoing: remove its end date" in apply_rules(q)


def test_final_needs_causality_for_every_sae_and_allows_ongoing():
    p = cluster(report_type="Final")
    for e in p["events"]:
        e.update(causality="Unlikely (Doubtfully related)", sponsor_causality="Unrelated")
    p["events"][1]["sponsor_causality"] = None
    assert "SAE 2 (Culture-positive sepsis)" in apply_rules(p)
    p["events"][1]["sponsor_causality"] = "Related"
    p["events"][0]["causality"] = "Possible (May be related)"
    assert apply_rules(p) is None                          # NEC still ongoing: allowed on a Final
    assert p["causality"] == "Possible (May be related)" and p["sponsor_causality"] == "Related"


def test_initial_report_keeps_causality_out():
    p = cluster()
    p["events"][0]["causality"] = "Definite (Clearly related)"
    assert apply_rules(p) is None and p["events"][0]["causality"] is None and p["causality"] is None


def test_one_list_row_per_sae_death_first():
    p = cluster()
    apply_rules(p)
    rows = list_rows(NS(id=7, **p))
    assert [r["sae"] for r in rows] == ["Shock, Death", "NEC", "Culture-positive sepsis"]
    assert rows[0]["ongoing"] == "Ongoing at death" and rows[0]["end_date"] is None and rows[0]["report_id"] == 7
    assert rows[1]["definition_no"] == "35 (C154922 | 10052818)" and rows[1]["ongoing"] == "Ongoing"
    assert rows[2]["end_date"] == "2026-12-03"


def test_follow_up_marks_every_sae_and_old_reports_read_as_one():
    p = cluster(report_type="Follow-up", report_date="2026-12-10")
    apply_rules(p)
    rows = [{"sae": "Shock, Death"}, {"sae": "NEC"}, {"sae": "Culture-positive sepsis"}, {"sae": "Anemia"}]
    done = mark_14_day(rows, NS(**p))
    assert [bool(r.get("notify_10d")) for r in done] == [True, True, True, False]
    old = NS(diagnosis="Shock", seriousness=["Death"], outcome="Fatal", death_from_event=True, linked_ae=None,
             onset_datetime="2026-11-30T10:00", end_datetime="2026-12-01T10:00", ongoing=False,
             severity="Grade 5 — Death", causality=None, sponsor_causality=None, events=None)
    ev = report_events(old)
    assert len(ev) == 1 and ev[0]["ongoing"] == AT_DEATH and ev[0]["end_datetime"] is None


def test_every_sae_of_a_report_counts_as_reported():
    p = cluster()
    apply_rules(p)
    ae = [{"description": "Culture-positive sepsis", "converted_to_sae": "Yes"},
          {"description": "NEC", "converted_to_sae": "Yes"}]
    assert unreported_sae(ae, [NS(**p)]) == []


def test_each_sae_dates_checked():
    p = cluster()
    apply_rules(p)
    p["events"][1]["onset_datetime"] = "2026-11-18T10:00"      # before birth
    out = form_y_problems(p, None, LIM)
    assert any(m.startswith("Form Y SAE 2 (Culture-positive sepsis): Onset date") for m in out)


def test_ae_and_sae_list_ongoing_rules():
    assert ae_problems([{"start_date": "2026-11-25", "end_date": "2026-12-01", "grade": "5"}], [], LIM) == [
        "Adverse event row 1: grade 5 (death): leave the end date empty, the event is ongoing at death."]
    assert ae_problems([{"start_date": "2026-11-25", "end_date": "2026-12-01", "ongoing": "Ongoing"}], [], LIM)
    assert ae_problems([{"start_date": "2026-11-25", "grade": "5", "ongoing": "Ongoing at death"}], [], LIM) == []
    assert sae_list_problems([{"start_date": "2026-11-25", "end_date": "2026-12-01", "ongoing": "Ongoing"}], [], LIM)


def test_listed_sae_that_led_to_death_is_renamed_and_draft_death_goes():
    """PI 2026-12-04: the SAE was on the list before the death; the fatal report
    renames it "<SAE>, Death", ongoing at death, and the empty draft goes."""
    from sae_rules import add_to_list
    rows = [{"sae": "Neonatal Pulmonary Hemorrhage", "start_date": "2026-11-07", "end_date": "2026-11-07",
             "notification_24h": "2026-11-08", "row_id": "a"},
            {"sae": "Death", "start_date": "2026-11-07", "row_id": "b"}, {"sae": "Shock", "row_id": "c"}]
    out = add_to_list(rows, {"sae": "Neonatal Pulmonary Hemorrhage, Death", "report_id": 13})
    assert [r["sae"] for r in out] == ["Neonatal Pulmonary Hemorrhage, Death", "Shock"]
    assert out[0]["ongoing"] == "Ongoing at death" and out[0]["end_date"] is None
    assert out[0]["notification_24h"] == "2026-11-08" and out[0]["row_id"] == "a" and out[0]["report_id"] == 13
    rows[1]["notify_initial"] = "2026-11-08"            # typed into the draft: it stays for the site to merge
    assert [r["sae"] for r in add_to_list(rows, {"sae": "Neonatal Pulmonary Hemorrhage, Death"})] == [
        "Neonatal Pulmonary Hemorrhage, Death", "Death", "Shock"]
    assert add_to_list(rows, {"sae": "Shock"}) == [r for r in rows]          # not fatal: unchanged


def test_death_itself_has_no_onset_or_end():
    """PI 2026-12-04: an SAE written as "Death" is the outcome; it has its date of death only."""
    one = {"report_type": "Initial", "multi_sae": False, "diagnosis": "Death", "seriousness": ["Death"],
           "outcome": "Fatal", "death_from_event": True, "date_of_death": "2026-11-28",
           "onset_datetime": "2026-11-27T17:30", "end_datetime": None}
    assert apply_rules(one) is None
    assert one["onset_datetime"] == "2026-11-28" and one["ongoing"] is False
    one["end_datetime"] = "2026-11-28T17:00"
    assert "death itself" in apply_rules(one)
    old = NS(diagnosis="Death", seriousness=["Death"], outcome="Fatal", death_from_event=True, linked_ae=None,
             onset_datetime="2026-11-27T17:30", end_datetime="2026-11-28T17:00", ongoing=False,
             date_of_death="2026-11-28", severity=None, causality=None, sponsor_causality=None, events=None,
             action_taken=None, id=7)
    ev = report_events(old)[0]
    assert ev["ongoing"] is None and ev["end_datetime"] is None and ev["onset_datetime"] == "2026-11-28"
    row = list_rows(old)[0]
    assert row["sae"] == "Death" and row["ongoing"] is None and row["end_date"] is None
    p = cluster()
    p["events"].append({"row_id": "d", "term": "Death", "onset_datetime": "2026-12-03T05:00"})
    assert apply_rules(p) is None
    d = p["events"][3]
    assert d["onset_datetime"] == "2026-12-03" and d["ongoing"] is None and d["seriousness"] == ["Death"]


def test_ae_death_row_has_no_end_date():
    assert ae_problems([{"description": "Death", "start_date": "2026-11-28", "end_date": "2026-11-28",
                         "grade": "5"}], [], LIM) == ["Adverse event row 1: death has no end date: leave it empty."]
