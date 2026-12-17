"""Spurious AE check (spurious_ae.py, PI 2026-12-12): the rule logic."""
import csv
import io
from datetime import date, datetime

import ready_reports
import spurious_ae as sa
from spurious_ae import BabyLogs, Reading

LIM = {"dob": date(2026, 10, 20), "end": None, "died": False, "today": date(2026, 12, 12)}


def rd(day, value, hm=None, src="Helper 4"):
    d = date(2026, *day)
    at = datetime(2026, day[0], day[1], *map(int, hm.split(":"))) if hm else None
    return Reading(d, value, at, src)


def logs(**measures):
    return BabyLogs(readings={"sodium": [], "potassium": [], "glucose": [], "temperature": [], **measures},
                    yes_days={"extravasation": {}, "piv": {}},
                    signs={"seizure": set(), "hypo_rx": set(), "insulin": set(), "dialysis": set()})


def ae(term, start, end=None, **kw):
    return {"description": term, "start_date": start, "end_date": end, **kw}


def one(term_key, rows, lg, lim=None, dismissed=False):
    return sa.term_rows(sa.TERMS[term_key], rows, lg, lim or LIM, dismissed)


# ---- the PI's template rows ---------------------------------------------------
def test_template_hyponatremia_match_with_next_normal():
    lg = logs(sodium=[rd((10, 25), 132, "08:00"), rd((10, 26), 137, "08:00")])
    [r] = one("hyponatremia", [ae("Hyponatremia", "2026-10-25", "2026-10-25")], lg)
    assert r["n"] == 1 and r["values"] == "132 (25/10 08:00)"
    assert r["start_check"] == "Match" and r["end_check"] == "Match"
    assert r["next"] == "137 on 26/10/2026"
    assert r["flags"] == "Match"
    assert r["isolated"] == "Cannot judge: no value within 12 h before or after"


def test_template_hyperkalemia_end_mismatch_and_extreme():
    lg = logs(potassium=[rd((10, 24), 6.4, "10:00"), rd((10, 25), 8.9, "10:00"), rd((10, 26), 5.1, "10:00")])
    [r] = one("hyperkalemia", [ae("Hyperkalemia", "2026-10-24", "2026-10-24")], lg)
    assert r["n"] == 2
    assert r["start_check"] == "Match"
    assert r["end_check"] == "Differs: reported 24/10/2026, logs 25/10/2026"
    assert r["extreme"] == "8.9 (25/10 10:00)"
    assert r["flags"] == "End date mismatch; Extreme value"
    assert r["next"] == "5.1 on 26/10/2026"
    assert r["logged"] == "2 of 2" and r["awaited"] == "0"


def test_template_start_and_end_mismatch_attaches_evidence_days_away():
    lg = logs(potassium=[rd((11, 6), 7.11, "09:00"), rd((11, 7), 7.3, "09:00")])
    [r] = one("hyperkalemia", [ae("Hyperkalemia", "2026-11-01", "2026-11-01")], lg)
    assert r["n"] == 2 and "Start & end date mismatch" in r["flags"]


def test_template_unreported_ae():
    lg = logs(potassium=[rd((11, 12), 6.8, "09:00"), rd((11, 13), 5.0, "09:00")])
    [r] = one("hyperkalemia", [], lg)
    assert r["reported_start"] == "Not reported" and r["flags"].startswith("Unreported AE?")
    [d] = one("hyperkalemia", [], lg, dismissed=True)
    assert d["flags"].startswith("Marked not an AE")


def test_template_extravasation_days_and_peripheral_iv():
    lg = logs()
    lg.yes_days["extravasation"] = {date(2026, 10, d): d in (25, 27) for d in range(24, 30)}
    lg.yes_days["piv"] = {date(2026, 10, d): True for d in range(25, 32)}
    [r] = one("extravasation_injury", [ae("Extravasation injury", "2026-10-28", "2026-10-28")], lg)
    assert r["values"] == "25/10, 27/10"
    assert r["flags"].startswith("Start date mismatch")   # ends 28/10, the first No after the last Yes
    assert r["end_check"].startswith("Match: between")
    assert r["context"].startswith("Peripheral IV: 25/10/2026 to 31/10/2026; Still in hospital")
    assert r["next"] == "No on 28/10/2026"


# ---- isolated abnormal value (±12 h) -----------------------------------------
def k_series(*pairs):
    return [rd(day, v, hm) for day, hm, v in pairs]


def test_isolated_value_with_normal_neighbours_is_possibly_spurious():
    lg = logs(potassium=k_series(((11, 1), "00:30", 4.8), ((11, 1), "08:00", 7.2), ((11, 1), "19:00", 5.0)))
    [r] = one("hyperkalemia", [ae("Hyperkalemia", "2026-11-01", "2026-11-01")], lg)
    assert r["isolated"].startswith("Yes: one abnormal value; 1 before and 1 after")
    assert r["signs"] == "None recorded"
    assert r["spurious"] == "Yes" and "Possibly spurious: isolated abnormal value" in r["flags"]


def test_neighbour_more_than_12_h_away_does_not_count():
    lg = logs(potassium=k_series(((10, 31), "19:59", 4.8), ((11, 1), "08:00", 7.2), ((11, 1), "19:00", 5.0)))
    [r] = one("hyperkalemia", [ae("Hyperkalemia", "2026-11-01", "2026-11-01")], lg)
    assert r["isolated"] == "Cannot judge: no value within 12 h before"
    assert r["spurious"] == "Cannot judge: see isolated value"


def test_neighbour_exactly_12_h_away_counts():
    lg = logs(potassium=k_series(((10, 31), "20:00", 4.8), ((11, 1), "08:00", 7.2), ((11, 1), "20:00", 5.0)))
    [r] = one("hyperkalemia", [ae("Hyperkalemia", "2026-11-01")], lg)
    assert r["isolated"].startswith("Yes")


def test_neighbour_outside_normal_range_is_not_isolated():
    # 3.2 is not "this AE" (not above 6.0) but it is not normal either
    lg = logs(potassium=k_series(((11, 1), "02:00", 3.2), ((11, 1), "08:00", 7.2), ((11, 1), "14:00", 5.0)))
    [r] = one("hyperkalemia", [ae("Hyperkalemia", "2026-11-01")], lg)
    assert r["isolated"] == "No: 3.2 at 01/11 02:00 is also outside normal"


def test_two_abnormal_values_are_not_isolated():
    lg = logs(sodium=k_series(((11, 1), "02:00", 130), ((11, 1), "08:00", 131), ((11, 1), "14:00", 138)))
    [r] = one("hyponatremia", [ae("Hyponatremia", "2026-11-01")], lg)
    assert r["isolated"] == "No: 2 abnormal values"


def test_untimed_value_cannot_be_judged():
    lg = logs(glucose=[rd((11, 1), 35)])
    [r] = one("hypoglycemia", [ae("Hypoglycemia", "2026-11-01", "2026-11-01")], lg)
    assert r["isolated"] == "Cannot judge: time not recorded"
    assert r["spurious"] == "Cannot judge: see isolated value"


def test_associated_sign_same_or_next_day_stops_spurious():
    lg = logs(glucose=k_series(((11, 1), "04:00", 60), ((11, 1), "08:00", 30), ((11, 1), "12:00", 70)))
    lg.signs["hypo_rx"].add(date(2026, 11, 2))
    [r] = one("hypoglycemia", [ae("Hypoglycemia", "2026-11-01", "2026-11-01")], lg)
    assert r["isolated"].startswith("Yes")
    assert r["signs"] == "Hypoglycaemia treated (Helper 4) on 02/11/2026"
    assert r["spurious"] == "No: sign or treatment recorded" and "Possibly spurious" not in r["flags"]
    lg.signs["hypo_rx"] = {date(2026, 11, 3)}   # two days later: not associated
    [r] = one("hypoglycemia", [ae("Hypoglycemia", "2026-11-01", "2026-11-01")], lg)
    assert r["spurious"] == "Yes"


def test_temperature_has_no_sign_captured():
    lg = logs(temperature=k_series(((11, 1), "02:00", 36.8), ((11, 1), "08:00", 38.1), ((11, 1), "14:00", 37.0)))
    [r] = one("hyperthermia", [ae("Hyperthermia", "2026-11-01", "2026-11-01")], lg)
    assert r["signs"] == "Not captured in the logs" and r["spurious"] == "Yes"


def test_extravasation_single_day_between_no_days():
    lg = logs()
    lg.yes_days["extravasation"] = {date(2026, 11, 1): False, date(2026, 11, 2): True, date(2026, 11, 3): False}
    [r] = one("extravasation_injury", [ae("Extravasation injury", "2026-11-02", "2026-11-02")], lg)
    assert r["isolated"] == "Yes: one day marked Yes, day before and after No"
    del lg.yes_days["extravasation"][date(2026, 11, 3)]
    [r] = one("extravasation_injury", [ae("Extravasation injury", "2026-11-02", "2026-11-02")], lg)
    assert r["isolated"] == "Cannot judge: day after not logged"


# ---- cut-offs, extreme, dates ---------------------------------------------------
def test_cut_offs_and_extreme_levels():
    t = sa.TERMS
    assert t["hyponatremia"].abnormal(134.9) and not t["hyponatremia"].abnormal(135)
    assert t["hypernatremia"].abnormal(146) and not t["hypernatremia"].abnormal(145)
    assert t["hyperkalemia"].abnormal(6.1) and not t["hyperkalemia"].abnormal(6.0)
    assert t["hypoglycemia"].abnormal(39) and not t["hypoglycemia"].abnormal(40)
    assert t["hyperglycemia"].abnormal(151) and not t["hyperglycemia"].abnormal(150)
    assert t["hypothermia"].abnormal(36.4) and t["hyperthermia"].abnormal(37.6)
    assert t["hyperkalemia"].extreme(8.1) and not t["hyperkalemia"].extreme(8.0)
    assert t["hyponatremia"].extreme(119) and t["hypernatremia"].extreme(161)
    assert t["hypoglycemia"].extreme(19) and t["hypothermia"].extreme(31.9) and t["hyperthermia"].extreme(40.1)


def test_reported_ae_with_no_abnormal_value():
    lg = logs(sodium=[rd((11, 1), 138, "08:00")])
    [r] = one("hyponatremia", [ae("Hyponatremia", "2026-11-01", "2026-11-02")], lg)
    assert r["n"] == 0 and r["flags"] == "No abnormal value in the logs"


def test_ongoing_ae_with_normal_value_after():
    lg = logs(sodium=[rd((11, 1), 130, "08:00"), rd((11, 2), 137, "08:00")])
    [r] = one("hyponatremia", [ae("Hyponatremia", "2026-11-01", None, ongoing="Ongoing")], lg)
    assert r["reported_end"] == "Ongoing"
    assert r["end_check"] == "Ongoing, but normal from 02/11/2026" and "End date mismatch" in r["flags"]


def test_date_errors_from_ae_list_rules():
    lg = logs(sodium=[rd((10, 22), 130, "08:00")])
    [r] = one("hyponatremia", [ae("Hyponatremia", "2026-10-22", "2026-10-21")], lg)
    assert "End date 21/10/2026 is before the start date 22/10/2026" in r["date_errors"]
    assert "Date error" in r["flags"]
    [r] = one("hyponatremia", [ae("Hyponatremia", "2026-10-10")], logs())
    assert r["date_errors"].startswith("Start date 10/10/2026 is before the date of birth")


def test_results_awaited_counted_in_the_period():
    lg = logs(potassium=[rd((11, 1), 6.5, "08:00"), rd((11, 1), None, "12:00"), rd((11, 9), None, "08:00")])
    [r] = one("hyperkalemia", [ae("Hyperkalemia", "2026-11-01", "2026-11-01")], lg)
    assert r["awaited"] == "1"


def test_episodes_split_and_two_reported_aes():
    lg = logs(sodium=[rd((11, 1), 130, "08:00"), rd((11, 2), 131, "08:00"), rd((11, 10), 129, "08:00")])
    rows = [ae("Hyponatremia", "2026-11-01", "2026-11-02"), ae("Hyponatremia", "2026-11-10", "2026-11-10")]
    a, b = one("hyponatremia", rows, lg)
    assert a["n"] == 2 and a["flags"] == "Match"
    assert b["n"] == 1 and b["start_check"] == "Match"


# ---- baby-wise list, picking terms, CSV ---------------------------------------
def test_baby_results_picks_terms_and_other_rows():
    lg = logs(potassium=[rd((11, 1), 6.5, "08:00")])
    rows = [ae("Hyperkalemia", "2026-11-01", "2026-11-01"), ae("Late sepsis, query", "2026-11-03", "2026-11-02"),
            {"description": "", "definition_no": ""}]
    got = sa.baby_results(rows, lg, LIM, {"hyperkalemia"}, set())
    assert [g["term"] for g in got] == ["Hyperkalemia (potassium above 6.0)"]
    got = sa.baby_results(rows, lg, LIM, {"other"}, set())
    assert len(got) == 1 and got[0]["flags"] == "Date error"
    assert got[0]["values"] == "Not checked against the logs"


def test_parse_terms():
    every = set(sa.TERMS) | set(sa.SCAN_TERMS) | {"other"}
    assert len(every) == 42                                   # the 41 terms of the AE scale + free text
    assert sa.parse_terms(None) == every
    assert sa.parse_terms("hyperkalemia, ivh, other,nonsense") == {"hyperkalemia", "ivh", "other"}
    assert sa.parse_terms("nonsense") == every


def test_csv_is_one_plain_table_for_filters():
    lg = logs(potassium=[rd((11, 1), 6.5, "08:00")])
    res = sa.baby_results([ae("Hyperkalemia", "2026-11-01", "2026-11-01")], lg, LIM, {"hyperkalemia"}, set())
    lines = [["01-D-901", "PGIMER", r] for r in res] + [["01-D-902", "PGIMER", r] for r in res]
    rep = {"key": "spurious_ae", "title": "Spurious AE check", "scope": "x", "generated_at": "y",
           "sections": sa.sections(lines, {"hyperkalemia"})}
    rows = list(csv.reader(io.StringIO(ready_reports.to_csv(rep).lstrip("﻿"))))
    assert rows[0] == sa.COLUMNS
    assert [r[0] for r in rows[1:]] == ["01-D-901", "01-D-902"]   # ID on every row, nothing merged
    assert all(len(r) == len(sa.COLUMNS) for r in rows)
    assert len(sa.WIDTHS) == len(sa.COLUMNS)
    assert rep["sections"][0]["rows"][0][0] == "Match"


def test_in_period_uses_start_date():
    r = {"anchor": date(2026, 11, 5)}
    assert sa.in_period(r, date(2026, 11, 1), date(2026, 11, 30))
    assert not sa.in_period(r, date(2026, 11, 6), None)
    assert not sa.in_period({"anchor": None}, date(2026, 11, 1), None)
    assert sa.in_period({"anchor": None}, None, None)


def test_report_listed_with_term_options():
    meta = next(r for r in ready_reports.REPORTS if r["key"] == "spurious_ae")
    assert [o["key"] for o in meta["options"]][-1] == "other"
    assert "spurious_ae" in ready_reports.REPORT_KEYS


def test_pdf_gets_a_compact_table_that_fits_a4():
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.units import mm
    from reportlab.pdfbase.pdfmetrics import stringWidth
    lg = logs(potassium=[rd((11, 1), 6.5, "08:00"), rd((11, 3), 9.1, "08:00"), rd((11, 4), 5.0, "08:00")])
    rows = [ae("Hyperkalemia", "2026-11-01", "2026-11-01"), ae("Neonatal Intraventricular Hemorrhage", "2026-11-02")]
    res = sa.baby_results(rows, lg, LIM, set(sa.TERMS) | {"other"}, set())
    lines = [["01-D-901", "PGIMER", r] for r in res]
    rep = {"key": "spurious_ae", "title": "Spurious AE check", "scope": "x", "generated_at": "y",
           "sections": sa.sections(lines, set(sa.TERMS) | {"other"})}
    pdf = rep["sections"][1]["pdf"]
    assert pdf["columns"] == sa.PDF_COLUMNS and len(pdf["widths"]) == len(pdf["columns"])
    first = pdf["rows"][0]
    assert first[2] == "Hyperkalemia" and first[3] == "01/11/2026 to 01/11/2026"
    assert first[4].startswith("2: 6.5 (01/11 08:00), 9.1 (03/11 08:00)")
    assert first[6] == "Start: Match; End: Differs: reported 01/11/2026, logs 03/11/2026"
    # no single word (heading or cell) wider than its column, so nothing breaks letter by letter
    width = landscape(A4)[0] - 24 * mm
    for i, col in enumerate(pdf["columns"]):
        room = width * pdf["widths"][i] / sum(pdf["widths"]) - 12
        words = col.split() + [w for r in pdf["rows"] for w in str(r[i]).split()]
        if i == 2:
            words += [w for o in sa.TERM_OPTIONS for w in sa._short_term(o["label"]).split()]
        for w in words:
            assert stringWidth(w, "Helvetica-Bold", 7.5) <= room, (col, w)
    assert ready_reports.to_pdf(rep)[:4] == b"%PDF"
    # the CSV keeps every check in its own column
    assert list(csv.reader(io.StringIO(ready_reports.to_csv(rep).lstrip("\ufeff"))))[0] == sa.COLUMNS


# ---- grade check (PI 2026-12-14) ----------------------------------------------
def test_grade_lower_than_the_values_is_flagged():
    lg = logs(glucose=[rd((11, 2), 15, "08:00"), rd((11, 2), 30, "14:00")])
    [r] = one("hypoglycemia", [ae("Hypoglycemia", "2026-11-02", "2026-11-02", grade="1")], lg)
    assert r["grade"] == "Reported grade 1; 1 value at grade 3 or above in the logs"
    assert "Grade lower than the values" in r["flags"]


def test_grade_3_without_an_extreme_value_is_noted_not_flagged():
    lg = logs(glucose=[rd((11, 2), 35, "08:00"), rd((11, 2), 30, "14:00")])
    [r] = one("hypoglycemia", [ae("Hypoglycemia", "2026-11-02", "2026-11-02", grade="3")], lg)
    assert r["grade"].startswith("Reported grade 3; no value at grade 3 level")
    assert "Grade lower" not in r["flags"]


def test_grade_agrees_blank_or_not_checkable():
    lg = logs(glucose=[rd((11, 2), 15, "08:00")])
    [r] = one("hypoglycemia", [ae("Hypoglycemia", "2026-11-02", "2026-11-02", grade="3")], lg)
    assert r["grade"] == "Grade 3 agrees with the values"
    [r] = one("hypoglycemia", [ae("Hypoglycemia", "2026-11-02", "2026-11-02")], lg)
    assert r["grade"] == "Grade blank on the AE form"
    lg = logs(glucose=[rd((11, 2), 300, "08:00")])
    [r] = one("hyperglycemia", [ae("Hyperglycemia", "2026-11-02", "2026-11-02", grade="1")], lg)
    assert r["grade"] == "No value cut-off for grade"
    [r] = one("hypoglycemia", [], logs(glucose=[rd((11, 2), 15, "08:00")]))   # unreported: no grade
    assert r["grade"] == ""


# ---- impossible values ----------------------------------------------------------
def test_impossible_values_are_left_out():
    lg = logs(temperature=[rd((11, 11), 4, "06:00"), rd((11, 11), 36.8, "12:00")],
              glucose=[rd((11, 11), 1200, "06:00")])
    assert one("hypothermia", [], lg) == []
    assert one("hyperglycemia", [], lg) == []
    assert sa.plausible("temperature", Reading(date(2026, 1, 1), 25.0)) and \
        not sa.plausible("sodium", Reading(date(2026, 1, 1), 89.0))


# ---- flag keys, status, decisions -------------------------------------------------
def test_flag_keys_are_stable():
    assert sa.flag_key("hypoglycemia", None, date(2026, 11, 2)) == "hypoglycemia|unreported|2026-11-02"
    assert sa.flag_key("hypoglycemia", {"row_id": "abc"}, None) == "hypoglycemia|row|abc"
    assert sa.flag_key("other", {"start_date": "2026-11-02", "description": "  Sepsis  late"}, None) == \
        "other|start|2026-11-02|sepsis late"


def test_status_and_decision_text():
    res = {"flags": "Unreported AE?", "decision": None}
    assert sa.status_of(res) == "Open"
    res["decision"] = {"decision": "not_ae", "reason": "probe error", "by": "Dr A", "at": date(2026, 12, 14)}
    assert sa.status_of(res) == "Closed"
    assert sa.decision_text(res["decision"]) == "Not an AE: probe error (Dr A, 14/12/2026)"
    assert sa.status_of({"flags": "Match"}) == "" and sa.status_of({"flags": "No date error"}) == ""


def _line(eid, flags, decision=None, **kw):
    res = {"key": f"k-{eid}", "term": "Hypoglycaemia (glucose below 40)", "reported_start": "Not reported",
           "reported_end": "Not reported", "n": 2, "values": "30 (02/11), 32 (02/11)", "first": "02/11/2026",
           "last": "02/11/2026", "next": "", "context": "", "logged": "1/1", "awaited": "Not applicable",
           "start_check": "Not reported", "end_check": "Not reported", "isolated": "No: 2 abnormal values",
           "signs": "None recorded", "extreme": "", "grade": "", "date_errors": "", "spurious": "No",
           "flags": flags, "anchor": date(2026, 11, 2), "last_day": date(2026, 11, 2), "decision": decision}
    res.update(kw)
    return [eid, "PGIMER", res]


def test_sections_carry_status_decision_and_open_closed_counts():
    lines = [_line("01-A-001", "Unreported AE?"),
             _line("01-A-002", "Unreported AE?", {"decision": "real_ae", "reason": "added", "by": "x", "at": None}),
             _line("01-A-003", "Match")]
    summary, detail = sa.sections(lines, {"hypoglycemia"})
    assert detail["columns"][-2:] == ["Status", "Site decision"]
    assert [r[-2] for r in detail["rows"]] == ["Open", "Closed", ""]
    assert detail["rows"][1][-1] == "Real AE, kept on the AE form: added (x)"
    assert [d["flagged"] for d in detail["decide"]] == [True, True, False]
    assert detail["decide"][0] == {"enrollment_id": "01-A-001", "key": "k-01-A-001", "flagged": True, "decision": None}
    s = {r[0]: r[1:] for r in summary["rows"]}
    assert s["Flagged rows still open"] == [1, 1] and s["Flagged rows closed by the site"] == [1, 1]


def test_decisions_latest_counts_and_open_reopens():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    import models
    eng = create_engine("sqlite:///:memory:")
    models.Base.metadata.create_all(eng, tables=[models.SpuriousAEDecision.__table__])
    db = sessionmaker(bind=eng)()
    t = datetime(2026, 12, 14, 10, 0)
    for eid, key, dec in (("01-A-001", "k1", "spurious"), ("01-A-001", "k1", "real_ae"),
                          ("01-A-001", "k2", "not_ae"), ("01-A-001", "k2", "open"), ("01-A-009", "k1", "not_ae")):
        db.add(models.SpuriousAEDecision(enrollment_id=eid, flag_key=key, decision=dec, reason="r", decided_by="x",
                                         decided_at=t))
    db.commit()
    got = sa.decisions_for(db, ["01-A-001"])
    assert list(got) == [("01-A-001", "k1")] and got[("01-A-001", "k1")]["decision"] == "real_ae"
    assert sa.decisions_for(db, []) == {}


# ---- missed AE data queries ----------------------------------------------------
def test_missed_ae_findings_only_for_real_looking_unreported_episodes():
    lines = [
        _line("01-A-001", "Unreported AE?"),                                              # 2 values: raised
        _line("01-A-002", "Unreported AE?", n=1),                                         # lone value: no
        _line("01-A-003", "Unreported AE?", n=1, signs="hypoglycaemia treated (Helper 4) on 02/11/2026"),
        _line("01-A-004", "Unreported AE?", n=1, extreme="15 (02/11 08:00)"),
        _line("01-A-005", "Unreported AE?; Possibly spurious: isolated abnormal value", n=1, spurious="Yes"),
        _line("01-A-006", "Marked not an AE"),
        _line("01-A-007", "Unreported AE?", {"decision": "not_ae", "reason": "r"}),
        _line("01-A-008", "Match"),
    ]
    got = [f["enrollment_id"] for f in sa.missed_ae_findings(lines)]
    assert got == ["01-A-001", "01-A-003", "01-A-004"]


def test_missed_ae_data_check_builds_queries(monkeypatch):
    import data_checks as dc
    monkeypatch.setattr(sa, "collect", lambda db, babies, picked, *a: [_line("01-A-001", "Unreported AE?")])

    class Q:
        def __init__(self, *a): pass
        def join(self, *a): return self
        def filter(self, *a): return self
        def all(self): return [("01-A-001", "PGIMER")]

    fake_db = type("DB", (), {"query": lambda self, *a: Q()})()
    [f] = dc.check_missed_ae_in_logs({"db": fake_db, "now": datetime(2026, 12, 14)})
    assert f["record_key"] == "01-A-001/missed_ae/k-01-A-001" and f["site_name"] == "PGIMER"
    assert f["title"] == "Possible missed AE: Hypoglycaemia"
    assert "2 abnormal values in the logs (30 (02/11), 32 (02/11)), 02/11/2026, and no matching AE" in f["detail"]
    assert f["due_at"].date() == date(2026, 11, 2)
    assert dc.CHECKS_BY_ID["MISSED_AE_IN_LOGS"].raise_after.total_seconds() == 72 * 3600


# ---- saving a decision -----------------------------------------------------------
def _decision_db():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    import models
    eng = create_engine("sqlite:///:memory:")
    models.Base.metadata.create_all(eng, tables=[models.SpuriousAEDecision.__table__, models.Screening.__table__,
                                                 models.BirthResuscitation.__table__, models.AuditLog.__table__])
    db = sessionmaker(bind=eng)()
    db.add(models.Screening(screening_id="S1", site_name="PGIMER"))
    db.add(models.BirthResuscitation(screening_id="S1", enrollment_id="01-A-001"))
    db.commit()
    return db


def test_save_decision_rules():
    import pytest
    from types import SimpleNamespace as NS
    from fastapi import HTTPException
    import main
    db = _decision_db()
    pi = NS(id=1, role="site_pi", site_name="PGIMER", full_name="Dr PI", username="pi")
    body = main.SpuriousAEDecisionIn(enrollment_id="01-A-001", key="hypoglycemia|unreported|2026-11-02",
                                     decision="not_ae", reason="glucometer error, lab normal")
    got = main.save_spurious_ae_decision(body, db=db, current_user=pi)
    assert got["decision"]["decision"] == "not_ae" and got["decision"]["by"] == "Dr PI"
    assert sa.decisions_for(db, ["01-A-001"])[("01-A-001", body.key)]["reason"] == "glucometer error, lab normal"
    reopen = main.save_spurious_ae_decision(body.model_copy(update={"decision": "open", "reason": ""}),
                                            db=db, current_user=pi)
    assert reopen == {"decision": None} and sa.decisions_for(db, ["01-A-001"]) == {}

    def status(user, **kw):
        with pytest.raises(HTTPException) as e:
            main.save_spurious_ae_decision(body.model_copy(update=kw), db=db, current_user=user)
        return e.value.status_code

    assert status(pi, reason="") == 422                                   # reason needed
    assert status(pi, decision="maybe") == 422
    assert status(pi, enrollment_id="01-A-999") == 404
    assert status(NS(id=2, role="site_pi", site_name="GMCH", full_name="x", username="x")) == 403   # other site
    assert status(NS(id=3, role="project_scientist", site_name=None, full_name="x", username="x")) == 403
    assert status(NS(id=4, role="nurse", site_name="PGIMER", full_name="x", username="x")) == 403
    gpi = NS(id=5, role="superadmin", site_name=None, full_name="Global PI", username="g")
    assert main.save_spurious_ae_decision(body, db=db, current_user=gpi)["decision"]["by"] == "Global PI"


def test_missing_start_or_end_is_a_date_error():
    assert "no start date" in sa.date_errors({"description": "IVH"}, LIM)
    assert "no end date and not marked ongoing" in sa.date_errors({"description": "IVH"}, LIM)
    nec = {"description": "NEC", "start_date": "2026-10-25"}
    assert sa.date_errors(nec, LIM) == ["no end date and not marked ongoing"]
    assert sa.date_errors({**nec, "ongoing": "Ongoing"}, LIM) == []
    assert sa.date_errors({**nec, "end_date": "2026-10-27"}, LIM) == []
    assert "an end date needs a start date" in sa.date_errors({"description": "x", "end_date": "2026-10-27"}, LIM)
    [r] = sa.baby_results([{"description": "Odd rash"}], logs(), LIM, {"other"}, set())
    assert r["flags"] == "Date error" and r["date_errors"] == "No start date; No end date and not marked ongoing"


def test_only_trial_babies_are_checked():
    import models
    from trial_dates import trial_start
    db = _decision_db()
    ts = trial_start()
    db.query(models.BirthResuscitation).update({"date_of_birth": date(2026, 8, 2)})   # dry run
    db.add(models.Screening(screening_id="S2", site_name="PGIMER"))
    db.add(models.BirthResuscitation(screening_id="S2", enrollment_id="01-A-002", date_of_birth=ts))
    db.commit()
    assert sa.trial_babies(db, [("PGIMER", "01-A-001"), ("PGIMER", "01-A-002")]) == [("PGIMER", "01-A-002")]
    assert sa.trial_babies(db, []) == []


# ---- every other AE: against the AE scan (PI 2026-12-16) ----------------------
def cand(term, start, end=None, grade="", evidence="Form H records it."):
    return {"definition_no": term, "description": term, "start_date": start, "end_date": end, "grade": grade,
            "evidence": evidence}


def test_every_ae_term_can_be_picked():
    groups = {o["group"] for o in sa.TERM_OPTIONS}
    assert groups == {"values", "scan", "other"} and len(sa.TERM_OPTIONS) == 42
    assert {"ivh", "nec", "sepsis_culture_positive", "rds"} <= set(sa.SCAN_TERMS)
    assert not set(sa.SCAN_TERMS) & set(sa.TERMS)


def test_scan_match_and_dates():
    [r] = sa.scan_rows("nec", "Necrotizing Enterocolitis (NEC)",
                       [ae("NEC", "2026-11-02", "2026-11-09", grade="2")],
                       [cand("nec", "2026-11-02", "2026-11-09", grade="2", evidence="Form H: NEC stage 2.")], LIM)
    assert r["flags"] == "Match" and r["start_check"] == "Match" and r["end_check"] == "Match"
    assert r["values"] == "02/11/2026 to 09/11/2026, grade 2: Form H: NEC stage 2."
    assert r["grade"] == "Grade 2 agrees with the forms or logs" and r["isolated"] == sa.SCAN_NOT_APPLICABLE
    [r] = sa.scan_rows("nec", "NEC", [ae("NEC", "2026-11-04", "2026-11-12", grade="1")],
                       [cand("nec", "2026-11-02", "2026-11-09", grade="3")], LIM)
    assert r["flags"] == "Start & end date mismatch; Grade lower than the values"
    assert r["start_check"] == "Differs: reported 04/11/2026, forms or logs 02/11/2026"
    assert r["grade"] == "Reported grade 1; the forms or logs give grade 3"


def test_scan_unreported_and_not_found():
    got = sa.scan_rows("ivh", "IVH", [ae("IVH", "2026-10-25", "2026-10-30")], [cand("ivh", "2026-11-20")], LIM)
    assert [g["flags"] for g in got] == ["Not found in the forms or logs", "Unreported AE?"]
    assert got[0]["values"] == "Not found in the forms or logs"
    assert got[1]["reported_start"] == "Not reported" and got[1]["key"] == "ivh|unreported|2026-11-20"
    [r] = sa.scan_rows("ivh", "IVH", [], [cand("ivh", "2026-11-20")], LIM, dismissed=True)
    assert r["flags"] == "Marked not an AE"


def test_scan_same_event_within_three_days_and_ongoing():
    [r] = sa.scan_rows("rds", "RDS", [ae("RDS", "2026-10-21", None, ongoing="Ongoing")],
                       [cand("rds", "2026-10-20", "2026-10-25")], LIM)
    assert r["start_check"].startswith("Differs") and r["end_check"] == "Reported ongoing; forms or logs end 25/10/2026"
    assert r["flags"] == "Start date mismatch"


def test_baby_results_routes_scan_terms():
    rows = [ae("Neonatal Intraventricular Hemorrhage (IVH)", "2026-11-02", "2026-11-05"), ae("Odd rash", "2026-11-01")]
    got = sa.baby_results(rows, logs(), LIM, {"ivh", "other"}, set(), [cand("ivh", "2026-11-02", "2026-11-05")])
    assert [(g["term"], g["flags"]) for g in got] == [
        ("Neonatal Intraventricular Hemorrhage (IVH)", "Match"), ("Other: Odd rash", "Date error")]


# ---- NR- placeholder IDs (PI 2026-12-16) -----------------------------------------
def test_nr_placeholder_ids_are_left_out_even_if_marked_randomised():
    import models
    from trial_dates import trial_start
    db = _decision_db()
    db.query(models.BirthResuscitation).update({"date_of_birth": trial_start()})
    db.add(models.Screening(screening_id="05-0049", site_name="GMCH-A"))
    db.add(models.BirthResuscitation(screening_id="05-0049", enrollment_id="NR-05-0049", randomised=True,
                                     date_of_birth=trial_start()))
    db.commit()
    assert sa.trial_babies(db, [("PGIMER", "01-A-001"), ("GMCH-A", "NR-05-0049")]) == [("PGIMER", "01-A-001")]


def test_data_check_asks_to_fix_a_randomised_nr_form_b():
    import data_checks as dc
    rows = [{"id": 1, "enrollment_id": "NR-05-0049", "screening_id": "05-0049", "randomised": True, "site_name": "GMCH-A"},
            {"id": 2, "enrollment_id": "NR-05-0050", "screening_id": "05-0050", "randomised": False, "site_name": "GMCH-A"},
            {"id": 3, "enrollment_id": "05-A-003", "screening_id": "05-0003", "randomised": True, "site_name": "GMCH-A"}]
    [f] = dc.check_formb_nr_randomised({"formb": rows, "now": datetime(2026, 12, 16)})
    assert f["record_key"] == "NR-05-0049" and f["title"] == "Not-randomised ID marked randomised"
    assert dc.CHECKS_BY_ID["FORMB_NR_RANDOMISED"].area == "Identity"


# ---- readings before / after and why no normal follows (PI 2026-12-17) --------
def test_readings_before_and_after_the_abnormal_value():
    lg = logs(potassium=[rd((11, 14), 4.9, "01:00"), rd((11, 14), 5.1, "07:00"), rd((11, 14), 7.16, "13:55"),
                         rd((11, 14), 5.34, "20:00"), rd((11, 15), None, "08:00")])
    [r] = one("hyperkalemia", [ae("Hyperkalemia", "2026-11-14", "2026-11-14")], lg)
    assert r["before"] == "4.9 (14/11 01:00); 5.1 (14/11 07:00)"
    assert r["after"] == "5.34 (14/11 20:00); awaited (15/11 08:00)"
    assert r["next"] == "5.34 on 14/11/2026"
    assert r["context"] == "Still in hospital (no discharge on Form H); logs up to 15/11/2026"


def test_none_after_says_why():
    abn = [rd((12, 15), 6.5, "19:16")]
    row = [ae("Hyperkalemia", "2026-12-15", "2026-12-15")]
    # the baby died
    [r] = one("hyperkalemia", row, logs(potassium=abn), {**LIM, "end": date(2026, 12, 15), "died": True})
    assert r["next"] == "None after: no later potassium logged; baby died on 15/12/2026"
    assert r["after"] == "No later potassium logged" and r["context"] == "Died on 15/12/2026"
    # discharged
    [r] = one("hyperkalemia", row, logs(potassium=abn), {**LIM, "end": date(2026, 12, 16), "outcome": "Discharged"})
    assert r["next"] == "None after: no later potassium logged; baby left the hospital on 16/12/2026"
    assert r["context"] == "Left the hospital on 16/12/2026 (Discharged)"
    # still in, other logs go on: the value was not rechecked
    lg = logs(potassium=abn, glucose=[rd((12, 17), 80, "08:00")])
    [r] = one("hyperkalemia", row, lg)
    assert r["next"] == "None after: no later potassium logged, though the logs run to 17/12/2026"
    # the logs stop with the abnormal value
    [r] = one("hyperkalemia", row, logs(potassium=abn))
    assert r["next"] == "None after: no later potassium logged; the logs stop on 15/12/2026"
    # later values still abnormal (a separate episode)
    lg = logs(potassium=abn + [rd((12, 20), 6.4, "08:00")])
    r = one("hyperkalemia", row, lg)[0]
    assert r["next"] == "None after: later potassium values still outside normal (last 6.4 on 20/12/2026)"
    assert r["after"] == "6.4 (20/12 08:00, abnormal)"


# ---- end date: last abnormal up to the next normal (user 2026-12-17) ---------------
def test_end_date_between_last_abnormal_and_next_normal_matches():
    lg = logs(potassium=[rd((11, 6), 7.48, "08:00"), rd((11, 8), 5.0, "08:00")])
    for end, txt, flagged in (
            ("2026-11-06", "Match", False),
            ("2026-11-07", "Match: between the last abnormal (06/11/2026) and the next normal (08/11/2026)", False),
            ("2026-11-08", "Match: between the last abnormal (06/11/2026) and the next normal (08/11/2026)", False),
            ("2026-11-09", "Differs: reported 09/11/2026, logs normal from 08/11/2026", True),
            ("2026-11-05", "Differs: reported 05/11/2026, logs 06/11/2026", True)):
        [r] = one("hyperkalemia", [ae("Hyperkalemia", "2026-11-06", end)], lg)
        assert r["end_check"] == txt, end
        assert ("End date mismatch" in r["flags"]) is flagged, end


def test_end_date_after_the_only_reading_cannot_be_confirmed():
    lg = logs(potassium=[rd((11, 6), 7.48, "08:00")])
    [r] = one("hyperkalemia", [ae("Hyperkalemia", "2026-11-06", "2026-11-07")], lg)
    assert r["end_check"] == "Cannot confirm: no normal reading after 06/11/2026"
    assert "mismatch" not in r["flags"]


def test_possibly_spurious_never_contradicts_the_isolated_column():
    # user 2026-12-17: "Cannot judge" next to "No" read as a conflict
    two = logs(potassium=[rd((11, 1), 7.0, "08:00"), rd((11, 1), 7.1, "10:00")])
    [r] = one("hyperkalemia", [ae("Hyperkalemia", "2026-11-01", "2026-11-01")], two)
    assert r["isolated"].startswith("No:") and r["spurious"] == "No: not an isolated value"
    lone = logs(potassium=[rd((11, 6), 7.48, "08:00")])
    lone.signs["dialysis"].add(date(2026, 11, 6))
    [r] = one("hyperkalemia", [ae("Hyperkalemia", "2026-11-06", "2026-11-07")], lone)
    assert r["isolated"].startswith("Cannot judge") and r["spurious"] == "No: sign or treatment recorded"
