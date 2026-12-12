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


def one(term_key, rows, lg, dismissed=False):
    return sa.term_rows(sa.TERMS[term_key], rows, lg, LIM, dismissed)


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
    assert r["logged"] == "2/2" and r["awaited"] == "0"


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
    assert r["flags"].startswith("Start & end date mismatch")
    assert r["context"] == "Peripheral IV: 25/10/2026 to 31/10/2026"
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
    assert r["spurious"] == "No"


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
    assert r["isolated"] == "Cannot judge: time not recorded" and r["spurious"] == "No"


def test_associated_sign_same_or_next_day_stops_spurious():
    lg = logs(glucose=k_series(((11, 1), "04:00", 60), ((11, 1), "08:00", 30), ((11, 1), "12:00", 70)))
    lg.signs["hypo_rx"].add(date(2026, 11, 2))
    [r] = one("hypoglycemia", [ae("Hypoglycemia", "2026-11-01", "2026-11-01")], lg)
    assert r["isolated"].startswith("Yes")
    assert r["signs"] == "Hypoglycaemia treated (Helper 4) on 02/11/2026"
    assert r["spurious"] == "No" and "Possibly spurious" not in r["flags"]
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
    rows = [ae("Hyperkalemia", "2026-11-01", "2026-11-01"), ae("Patent ductus arteriosus", "2026-11-03", "2026-11-02"),
            {"description": "", "definition_no": ""}]
    got = sa.baby_results(rows, lg, LIM, {"hyperkalemia"}, set())
    assert [g["term"] for g in got] == ["Hyperkalemia (potassium above 6.0)"]
    got = sa.baby_results(rows, lg, LIM, {"other"}, set())
    assert len(got) == 1 and got[0]["flags"] == "Date error"
    assert got[0]["values"] == "Not checked against the logs"


def test_parse_terms():
    assert sa.parse_terms(None) == set(sa.TERMS) | {"other"}
    assert sa.parse_terms("hyperkalemia, other,nonsense") == {"hyperkalemia", "other"}
    assert sa.parse_terms("nonsense") == set(sa.TERMS) | {"other"}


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
