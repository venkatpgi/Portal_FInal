"""Monthly TSC report (tsc_report.py, tsc_monthly_email.py): pure parts."""
from datetime import date
from types import SimpleNamespace as NS

import pytest

import tsc_monthly_email as em
import tsc_report as t

START = date(2026, 10, 14)


# ---------------------------------------------------------------- periods
def test_first_period_runs_from_the_trial_start_to_30_november():
    assert t.periods(date(2026, 11, 30), START) == []
    assert t.periods(date(2026, 12, 1), START) == [(START, date(2026, 11, 30))]


def test_then_one_period_per_calendar_month_newest_first():
    ps = t.periods(date(2027, 2, 1), START)
    assert ps == [(date(2027, 1, 1), date(2027, 1, 31)), (date(2026, 12, 1), date(2026, 12, 31)),
                  (START, date(2026, 11, 30))]
    assert t.periods(date(2027, 1, 31), START)[0] == (date(2026, 12, 1), date(2026, 12, 31))


def test_period_for_defaults_to_the_latest_complete_period(monkeypatch):
    monkeypatch.setattr(t, "trial_start", lambda: START)
    assert t.period_for(None, None, date(2027, 1, 15)) == (date(2026, 12, 1), date(2026, 12, 31))
    assert t.period_for(None, None, date(2026, 11, 20)) == (START, date(2026, 11, 30))   # still running
    assert t.period_for(date(2026, 10, 14), date(2026, 11, 30), date(2027, 5, 1)) == (START, date(2026, 11, 30))


def test_add_months_keeps_the_month_end():
    assert t.add_months(date(2027, 1, 31), 1) == date(2027, 2, 28)
    assert t.add_months(date(2026, 10, 14), 36) == date(2029, 10, 14)
    assert t.window_end(START) == date(2029, 10, 13)


# ---------------------------------------------------------------- forecast and graph
def test_monthly_cumulative_counts_babies_by_trial_month():
    dobs = [date(2026, 10, 20), date(2026, 11, 13), date(2026, 11, 14), date(2026, 11, 30)]
    # trial month 1 = 14/10-13/11, month 2 = 14/11-13/12 (cut at the end date)
    assert t.monthly_cumulative(dobs, START, date(2026, 11, 30)) == [2, 4]


def test_forecast_rate_required_and_status():
    dobs = [date(2026, 12, 1)] * 60 + [date(2027, 1, 1)] * 60   # 120 babies in the last 3 months
    fc = t.forecast(dobs, START, date(2027, 1, 31))
    assert fc["done"] == 120 and fc["remaining"] == 580
    assert fc["rate"] == pytest.approx(120 / (90 / (365.25 / 12)), rel=1e-3)
    assert fc["required"] == pytest.approx(580 / fc["months_left"])
    assert fc["finish"] is not None and fc["status"].startswith("Ahead")


def test_forecast_with_no_recent_babies_cannot_be_estimated():
    fc = t.forecast([date(2026, 10, 20)], START, date(2027, 6, 30))
    assert fc["rate"] == 0 and fc["finish"] is None and fc["status"].startswith("Not estimable")


def test_forecast_status_delayed_and_target_reached():
    slow = t.forecast([date(2027, 1, 10)] * 5, START, date(2027, 1, 31))
    assert slow["status"].startswith("Delayed by about") and slow["finish"] > slow["window_end"]
    done = t.forecast([date(2026, 11, 1)] * 700, START, date(2026, 11, 30))
    assert done["remaining"] == 0 and done["status"] == "Target reached"


def test_no_forecast_before_three_months_of_recruitment():
    fc = t.forecast([date(2026, 11, 14), date(2026, 11, 30)], START, date(2026, 11, 30))
    assert fc["early"] and fc["finish"] is None
    assert fc["status"] == "Too early to forecast: needs 3 full months of recruitment (from 12/01/2027)"
    assert fc["required"] == pytest.approx(698 / fc["months_left"])        # the needed rate is still given
    g = t.graph([date(2026, 11, 14)], START, date(2026, 11, 30), fc)
    assert all(v is None for v in g["series"][2]["values"])                 # no forecast line
    assert not t.forecast([], START, date(2027, 1, 12))["early"]
    rows = t.build_sections(_data(forecast=fc))[6]["rows"]
    assert rows[-1][1:] == ["Too early", fc["status"]]


def test_graph_has_planned_actual_and_forecast_lines():
    dobs = [date(2026, 10, 20), date(2026, 11, 20), date(2027, 1, 5)]
    end = date(2027, 1, 31)
    fc = t.forecast(dobs, START, end)
    g = t.graph(dobs, START, end, fc)
    assert g["type"] == "line" and len(g["labels"]) == 36 and g["hline"] == 700
    planned, actual, fore = (s["values"] for s in g["series"])
    assert planned[0] == round(700 / 36) and planned[-1] == 700
    assert actual[:4] == [1, 2, 3, 3] and actual[4] is None   # trial month 3 = 14/12-13/01
    assert fore[2] is None and fore[3] == 3 and fore[-1] > 3


# ---------------------------------------------------------------- tables
CONSORT = [
    {"box": 1, "by_site": {"PGIMER": 40, "GMCH": 2}},
    {"box": 7, "by_site": {"PGIMER": 5}, "sub_rows": [
        {"label": "No Form B yet", "by_site": {"PGIMER": 3}},
        {"label": "Form B saved, not randomised", "by_site": {"PGIMER": 2}}]},
]


def test_box_and_sub_read_the_consort_rows():
    assert t.box(CONSORT, 1) == 42 and t.box(CONSORT, 1, ["GMCH"]) == 2 and t.box(CONSORT, 99) == 0
    assert t.sub(CONSORT, 7, "No Form B") == 3 and t.sub(CONSORT, 7, "Form B saved") == 2
    assert t.sub(CONSORT, 7, "Missing") == 0


def test_outcome_rows_due_assessed_overdue_events():
    rows = t.outcome_rows({"k_bpd": {"yes": 2, "no": 6, "overdue": 2, "pending": 9},
                           "mortality_7_days": {"no": 4}})
    bpd = next(r for r in rows if r[0] == "BPD")
    assert bpd[2:] == [10, "8 (80.0%)", 2, "2 (25.0%)"]
    m7 = rows[0]
    assert m7[:2] == ["All-cause mortality", "≤ 7 days"] and m7[2:] == [4, "4 (100.0%)", 0, "0 (0.0%)"]
    brain = next(r for r in rows if r[2] == 0)
    assert brain[3] == "0" and brain[5] == "0"


def test_ae_rows_top_10_by_babies_then_others_and_total():
    ev = []
    for i in range(12):   # term i affects 12 - i babies
        ev += [(f"b{j}", f"t{i}", f"Term {i:02d}", date(2026, 11, 1)) for j in range(12 - i)]
    ev.append(("b0", "t0", "Term 00", date(2026, 12, 5)))   # after the end: not counted
    rows, chart = t.ae_rows(ev, 20, date(2026, 11, 1), date(2026, 11, 30))
    assert [r[0] for r in rows[:10]] == [f"Term {i:02d}" for i in range(10)]
    assert rows[0] == ["Term 00", 12, 12, "12 (60.0%)"]
    assert rows[10] == ["All other AEs (2 terms)", 3, 3, "2 (10.0%)"]
    assert rows[11][0] == "Total adverse events" and rows[11][2] == sum(range(1, 13))
    assert len(chart) == 10 and chart[0] == ("Term 00", 60.0)


def test_ae_rows_month_column_counts_only_the_period():
    ev = [("b1", "x", "Sepsis", date(2026, 10, 20)), ("b1", "x", "Sepsis", date(2026, 12, 3)),
          ("b2", "x", "Sepsis", None)]
    rows, _ = t.ae_rows(ev, 4, date(2026, 12, 1), date(2026, 12, 31))
    assert rows[0] == ["Sepsis", 1, 3, "2 (50.0%)"]


def _sae(id_, eid, term, onset, rtype="Initial", outcome="Recovering", report_date=None, ongoing=None):
    return NS(id=id_, enrollment_id=eid, report_type=rtype, report_date=report_date, created_at=None,
              onset_datetime=onset, outcome=outcome, causality="Unlikely", diagnosis=term, seriousness=["Hospitalisation"],
              severity="3", death_from_event=None, linked_ae=None, date_of_death=None, sponsor_causality=None,
              ongoing=bool(ongoing), end_datetime=None, action_taken=None,
              events=[{"term": term, "onset_datetime": onset, "outcome": outcome, "causality": "Unlikely",
                       "ongoing": ongoing}])


def test_sae_groups_join_follow_up_reports_and_iec_dates():
    reports = [_sae(1, "01-A-001", "Sepsis", "2026-11-02", report_date="2026-11-03", ongoing="ongoing"),
               _sae(2, "01-A-001", "Sepsis", "2026-11-02", "Follow-up", "Recovered", "2026-12-04")]
    lists = {"01-A-001": [{"sae": "Sepsis", "start_date": "2026-11-02", "notification_24h": "2026-11-03",
                           "notify_10d": "", "report_id": 1}]}
    gs = t.sae_groups(reports, lists)
    assert len(gs) == 1
    g = gs[0]
    assert g["report_ids"] == [1, 2] and g["outcome"] == "Recovered" and g["iec24"] == date(2026, 11, 3)
    assert g["iec14"] is None and g["last_report"] == date(2026, 12, 4)


def test_sae_in_report_new_open_or_updated():
    base = {"onset": date(2026, 10, 20), "ongoing": None, "last_report": date(2026, 10, 21)}
    s, e = date(2026, 12, 1), date(2026, 12, 31)
    assert not t.sae_in_report(base, s, e)                                          # closed before
    assert t.sae_in_report({**base, "ongoing": "ongoing"}, s, e)                    # still open
    assert not t.sae_in_report({**base, "ongoing": "ongoing_at_death"}, s, e)
    assert t.sae_in_report({**base, "last_report": date(2026, 12, 5)}, s, e)        # updated
    assert t.sae_in_report({**base, "onset": date(2026, 12, 2)}, s, e)              # new
    assert not t.sae_in_report({**base, "onset": date(2027, 1, 2)}, s, e)           # later


def test_sae_rows_columns():
    g = {"eid": "01-A-001", "term": "Sepsis", "title": "Sepsis", "onset": date(2026, 12, 2), "outcome": "Recovered",
         "status": "", "causality": "Unlikely", "iec24": date(2026, 12, 3), "iec14": None, "ongoing": None,
         "last_report": None}
    rows = t.sae_rows([g], date(2026, 12, 1), date(2026, 12, 31), {"01-A-001": "PGIMER"})
    assert rows == [["01", "01-A-001", "Sepsis", "02/12/2026", "New", "Recovered", "Unlikely",
                     "Yes (03/12/2026)", "Pending"]]


def _data(**kw):
    d = {"start": START, "end": date(2026, 11, 30), "today": date(2026, 12, 1), "trial_start": START,
         "live_sites": ["PGIMER"], "consort": CONSORT, "consented": 29, "refused": 1,
         "site": {"PGIMER": {"approached": 40, "eligible": 33, "consented": 29, "refused": 1, "enrolled": 22,
                             "enrolled_period": 22}},
         "enrolled_period": 22, "n_babies": 22,
         "forecast": t.forecast([date(2026, 11, 1)] * 22, START, date(2026, 11, 30)), "graph": {"labels": []},
         "outcome_totals": {}, "ae": ([], []), "saes": [], "sae_rows": [],
         "prev": None, "monthly": ([], [["Total", 0]], {"labels": []}), "completeness": [["Total", 0, 0, 0, 0, 0]]}
    d.update(kw)
    return d


def test_sections_follow_the_template():
    secs = t.build_sections(_data())
    titles = [s["title"] for s in secs]
    assert titles == ["Report details", "Executive snapshot", "1. CONSORT flow",
                      "1B. Site-wise screening and enrollment", "1C. Monthly enrollment by site",
                      "1D. Data completeness by site",
                      "2. Trial progress graph and 2B. Recruitment forecast",
                      "3A. Clinical outcomes assessed (pooled)", "4. Adverse events",
                      "5. Serious adverse events (SAE)"]
    snap = {r[0]: r[1] for r in secs[1]["rows"]}
    assert snap["Active enrolling sites"] == "1 / 6 sites"
    assert snap["Cumulative enrollment"] == "22 / 700 (3.1%)"
    assert snap["Consent refusal rate (cumulative)"] == "3.3% (1 of 30 asked)"
    sites = secs[3]["rows"]
    assert len(sites) == 7 and sites[0][:2] == ["PGIMER, Chandigarh (01)", "Active"] and sites[1][1] == "Dry run"
    assert sites[-1][0] == "Total" and sites[-1][-1] == "22 (22) / 700"
    for s in secs:
        for r in s["rows"]:
            assert len(r) == len(s["columns"]), s["title"]


def test_sae_counts_in_the_snapshot_and_note():
    saes = [{"onset": date(2026, 11, 5), "death": True}, {"onset": date(2026, 10, 20), "death": False},
            {"onset": date(2026, 12, 2), "death": False}]
    secs = t.build_sections(_data(saes=saes, start=date(2026, 11, 1)))
    snap = {r[0]: r[1] for r in secs[1]["rows"]}
    assert snap["SAEs in the period"] == "1" and snap["Total SAEs till now"] == "2"
    assert "2 total (1 deaths; 1 non-fatal" in secs[-1]["note"]


def test_the_pdf_draws_the_line_chart():
    import ready_reports
    secs = t.build_sections(_data(graph=t.graph([date(2026, 11, 1)], START, date(2026, 11, 30),
                                                t.forecast([date(2026, 11, 1)], START, date(2026, 11, 30)))))
    rep = {"key": "tsc_monthly", "title": "Monthly TSC report", "scope": "All sites", "generated_at": "x",
           "sections": secs}
    assert ready_reports.to_pdf(rep)[:4] == b"%PDF"


# ---------------------------------------------------------------- email
def test_recipients_are_active_global_pi_site_pis_and_project_scientist():
    users = [NS(email="pi@x", is_active=True, role="superadmin"), NS(email="spi@x", is_active=True, role="site_pi"),
             NS(email="ps@x", is_active=True, role="project_scientist"),
             NS(email="ss@x", is_active=True, role="site_scientist"), NS(email="n@x", is_active=True, role="nurse"),
             NS(email="old@x", is_active=False, role="site_pi"), NS(email="", is_active=True, role="site_pi"),
             NS(email="spi@x", is_active=True, role="site_pi")]
    assert em.recipients(users) == ["pi@x", "ps@x", "spi@x"]


def test_one_successful_send_per_period():
    p = {"from": "2026-10-14", "to": "2026-11-30"}
    assert em.already_sent([{"period": p, "ok": True}], START, date(2026, 11, 30))
    assert not em.already_sent([{"period": p, "ok": False}], START, date(2026, 11, 30))   # retry a failure
    assert not em.already_sent([{"period": p, "ok": True}], date(2026, 12, 1), date(2026, 12, 31))
    assert not em.already_sent([None, "x"], START, date(2026, 11, 30))


def test_parse_period():
    assert em.parse_period("2026-10-14:2026-11-30") == (START, date(2026, 11, 30))
    with pytest.raises(ValueError):
        em.parse_period("2026-12-01:2026-11-30")


def test_email_body_has_the_period_and_snapshot():
    rep = {"period": {"from": "2026-10-14", "to": "2026-11-30"},
           "sections": [{"title": "Executive snapshot", "rows": [["Active enrolling sites", "1 / 6 sites"]]}]}
    html = em.email_html(rep)
    assert "14/10/2026 to 30/11/2026" in html and "1 / 6 sites" in html


# ---------------------------------------------------------------- copies of emailed reports
@pytest.fixture
def copies_db():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    import models
    engine = create_engine("sqlite:///:memory:")
    models.Base.metadata.create_all(engine, tables=[models.TSCReportCopy.__table__, models.User.__table__,
                                                    models.AuditLog.__table__])
    s = sessionmaker(bind=engine)()
    try:
        yield s
    finally:
        s.close()
        engine.dispose()


def _run_script(monkeypatch, db, argv, ok=True):
    import db as db_mod
    import email_service
    import ready_reports
    sends = []
    monkeypatch.setattr(db_mod, "SessionLocal", lambda: db)
    monkeypatch.setattr(db, "close", lambda: None)
    monkeypatch.setattr(em, "build", lambda _db, a, b: {"period": {"from": a.isoformat(), "to": b.isoformat()},
                                                         "sections": []})
    monkeypatch.setattr(ready_reports, "to_pdf", lambda rep: b"%PDF-fake")
    monkeypatch.setattr(email_service, "send_email_with_attachment",
                        lambda to, *a, **k: sends.append(to) or ok)
    code = em.main_(argv)
    return code, sends


def test_a_successful_send_keeps_the_pdf_and_lists_it(monkeypatch, copies_db):
    import main
    from models import TSCReportCopy, User
    copies_db.add(User(username="pi", email="pi@x", role="superadmin", is_active=True, hashed_password="x"))
    copies_db.commit()
    code, sends = _run_script(monkeypatch, copies_db, ["--period", "2026-10-14:2026-11-30"])
    assert code == 0 and sends == [["pi@x"]]
    row = copies_db.query(TSCReportCopy).one()
    assert (row.period_from, row.period_to, row.pdf, row.recipients) == (START, date(2026, 11, 30), b"%PDF-fake", 1)
    # the same period again is skipped
    code, sends = _run_script(monkeypatch, copies_db, ["--period", "2026-10-14:2026-11-30"])
    assert sends == [] and copies_db.query(TSCReportCopy).count() == 1
    pi = copies_db.query(User).one()
    listed = main.list_sent_tsc_reports(db=copies_db, current_user=pi)
    assert listed[0]["from"] == "2026-10-14" and listed[0]["to"] == "2026-11-30" and listed[0]["recipients"] == 1
    resp = main.download_sent_tsc_report(row.id, db=copies_db, current_user=pi)
    assert resp.body == b"%PDF-fake" and "as_sent.pdf" in resp.headers["content-disposition"]


def test_failed_sends_and_test_sends_keep_no_copy(monkeypatch, copies_db):
    from models import TSCReportCopy, User
    copies_db.add(User(username="pi", email="pi@x", role="superadmin", is_active=True, hashed_password="x"))
    copies_db.commit()
    _run_script(monkeypatch, copies_db, ["--period", "2026-10-14:2026-11-30"], ok=False)
    _run_script(monkeypatch, copies_db, ["--period", "2026-10-14:2026-11-30", "--only", "me@x"])
    assert copies_db.query(TSCReportCopy).count() == 0


def test_sent_reports_are_closed_to_other_roles(copies_db):
    import main
    from fastapi import HTTPException
    nurse = NS(role="nurse", id=1, username="n", full_name="n")
    with pytest.raises(HTTPException) as e:
        main.list_sent_tsc_reports(db=copies_db, current_user=nurse)
    assert e.value.status_code == 403


# ---------------------------------------------------------------- change, completeness, monthly, follow-up
def test_previous_period():
    assert t.previous_period(START, START) is None
    assert t.previous_period(date(2026, 12, 1), START) == (START, date(2026, 11, 30))
    assert t.previous_period(date(2027, 1, 1), START) == (date(2026, 12, 1), date(2026, 12, 31))


def test_change_words():
    assert t.change(4, 2) == "+2" and t.change(1, 3) == "−2" and t.change(2, 2) == "No change"
    assert t.change(5, None) == "—" and t.change(3.3, 0.0, " points") == "+3.3 points"


def test_consent_counts_by_cutoff_and_trial_mothers():
    rows = [("s1", "PGIMER", date(2026, 10, 20), date(2026, 10, 20), "Yes"),
            ("s2", "PGIMER", date(2026, 11, 5), date(2026, 12, 2), "No"),      # refused after the cutoff
            ("s3", "GMCH", date(2026, 9, 1), date(2026, 9, 1), "Yes"),          # dry run
            ("s4", "GMCH", date(2026, 9, 1), date(2026, 10, 15), "Yes")]        # screened earlier, trial baby
    yes, no, by = t.consent_counts(rows, START, {"s4"}, date(2026, 11, 30))
    assert (yes, no) == (2, 0) and by["GMCH"]["consented"] == 1
    yes, no, _ = t.consent_counts(rows, START, {"s4"}, date(2026, 12, 31))
    assert (yes, no) == (2, 1)


def test_snapshot_shows_last_report_and_change():
    prev = {"start": START, "end": date(2026, 11, 30), "consented": 2, "refused": 0, "enrolled_period": 2,
            "cumulative": 2, "sae_period": 0, "sae_total": 0}
    secs = t.build_sections(_data(prev=prev, start=date(2026, 12, 1), end=date(2026, 12, 31)))
    snap = {r[0]: r[1:] for r in secs[1]["rows"]}
    assert secs[1]["columns"][2] == "Last report (14/10/2026 to 30/11/2026)"
    assert snap["Cumulative enrollment"][1:] == ["2 / 700", "+20"]
    assert snap["Consent refusal rate (cumulative)"][2] == "+3.3 points"
    assert snap["Active enrolling sites"][1:] == ["—", "—"]


def test_trial_records_only():
    eids, sids = {"01-A-101"}, {"S9"}
    assert t.is_trial_record("enrollment", "01-A-101", eids, sids)
    assert not t.is_trial_record("enrollment", "01-A-002", eids, sids)
    assert t.is_trial_record("range", "01-a-101/spo2_5min", eids, sids)
    assert not t.is_trial_record("helper5_day", "01-A-002/2026-09-16", eids, sids)
    assert t.is_trial_record("screening", "S9", eids, sids) and not t.is_trial_record("screening", "S1", eids, sids)
    assert t.is_trial_record("ga_check", "374", eids, sids)


def test_completeness_counts_queries_as_at_the_end():
    from datetime import datetime as dt
    end = date(2026, 12, 31)
    q = [("PGIMER", "open", dt(2026, 12, 1), dt(2026, 12, 4), None),               # open, overdue
         ("PGIMER", "open", dt(2026, 12, 28), dt(2026, 12, 31), None),             # open, not overdue
         ("PGIMER", "resolved", dt(2026, 11, 1), dt(2026, 11, 4), dt(2027, 1, 5)), # closed after: open then
         ("PGIMER", "resolved", dt(2026, 12, 2), dt(2026, 12, 5), dt(2026, 12, 9)),# closed in period
         ("PGIMER", "open", dt(2027, 1, 2), dt(2027, 1, 5), None),                 # later
         ("GMCH", "open", dt(2026, 12, 2), dt(2026, 12, 5), None)]
    om_rows = [{"site": "PGIMER", "cells": {"visit36": {"state": "overdue"}, "visit40": {"state": "pending"}}}]
    rows = t.completeness_rows(q, om_rows, date(2026, 12, 1), end, ["PGIMER"])
    assert rows[0] == ["PGIMER, Chandigarh (01)", 3, 2, 3, 1, 1]
    assert rows[1][0] == "GMCH, Chandigarh (02)"     # not live, but has a query
    assert [r[0] for r in rows] == ["PGIMER, Chandigarh (01)", "GMCH, Chandigarh (02)", "Total"]
    assert rows[-1][1:] == [4, 3, 4, 1, 1]


def test_monthly_by_site():
    born = [("a", date(2026, 10, 20), "PGIMER"), ("b", date(2026, 11, 2), "PGIMER"), ("c", date(2026, 11, 9), "GMCH")]
    used, rows, chart = t.monthly_by_site(born, START, date(2026, 12, 31))
    assert used == ["PGIMER", "GMCH"]
    assert rows == [["Oct 2026", 1, 0, 1], ["Nov 2026", 1, 1, 2], ["Dec 2026", 0, 0, 0], ["Total", 2, 1, 3]]
    assert chart["labels"] == ["Oct 2026", "Nov 2026", "Dec 2026"] and len(chart["series"]) == 2


def test_consort_follow_up_has_a_row_per_visit():
    cons = CONSORT + [{"box": 9, "by_site": {}, "sub_rows": [
        {"label": "Assessed", "by_site": {"PGIMER": 4}}, {"label": "Died", "by_site": {"PGIMER": 1}},
        {"label": "Lost to follow-up", "by_site": {"PGIMER": 2}}, {"label": "Awaiting", "by_site": {"PGIMER": 3}}]}]
    rows = t.build_sections(_data(consort=cons))[2]["rows"]
    assert rows[5] == ["6a. Follow-up at 36 wk PMA: assessed", 4, "Died / lost to follow-up / awaiting", "1 / 2 / 3"]
    assert [r[0][:3] for r in rows[5:]] == ["6a.", "6b.", "6c."]


def test_fatal_sae_status_and_deaths_not_yet_recorded():
    g = {"eid": "01-B-950", "onset": date(2026, 12, 11), "death": True, "outcome": "Resolved",
         "ongoing": "ongoing_at_death", "status": "Ongoing at death"}
    assert t.sae_status(g) == "Fatal (ongoing at death); outcome on the form: Resolved"
    assert t.sae_status({**g, "outcome": "Fatal", "ongoing": None}) == "Fatal"
    assert t.sae_status({"outcome": "Recovered", "status": "", "death": False}) == "Recovered"
    om = [{"enrollment_id": "01-B-950", "status": "Discharged"}, {"enrollment_id": "01-A-1", "status": "Died"}]
    other = {**g, "eid": "01-A-1"}
    assert t.unrecorded_deaths([g, other], om, date(2026, 12, 31)) == ["01-B-950"]
    assert t.unrecorded_deaths([g], om, date(2026, 12, 10)) == []          # onset after the end
    secs = t.build_sections(_data(death_gap=["01-B-950"]))
    assert "01-B-950" in secs[-3]["note"] and "section 3A leave it out" in secs[-1]["note"]
