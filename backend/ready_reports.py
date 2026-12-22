"""Ready-made reports (PI 2026-11-06): one click, preview / CSV / PDF.

  consent       Eligible births to consent: births at 25+0 to 31+6 weeks with
                no Form A (Log of All Births, with reasons), screened women not
                asked (reasons), then consent refusals: by site, by the staff who took consent
                (share of the women each asked who refused), reasons, from
                whom consent was sought, and the list.
  exclusions    Exclusions out of all Form A (screened): by site, reasons.
  completeness  Form completeness for randomised babies: complete / not yet
                complete per form and site (the sidebar green tick).
  glance        At a glance per site: screened, excluded, not approached,
                refused, eligible, randomised, follow-up at 36 / 40 / 44
                weeks, outcomes (components of the composites).
  ae_summary    Monthly AE / SAE summary for the IEC and DSMB, with the
                literature baseline (ae_summary.py; dates = AE start date).
  spurious_ae   Spurious AE check (spurious_ae.py, PI 2026-12-12): each AE,
                baby by baby, against the daily logs; terms picked at generation.
  tsc_monthly   Monthly Trial Steering Committee report (tsc_report.py, PI
                2026-12-12): first 14/10-30/11/2026, then monthly; also emailed
                by tsc_monthly_email.py.
  data_queries  Data queries as they stand when generated (PI 2026-11-12):
                by site, by check, the open list, closed in the last 7 days
                (dates = when a query was first raised).

Same definitions as the Trial Monitoring CONSORT (routers/dashboard.py):
excluded = Box 4a (gestation outside 25+0 to 31+6 weeks, or not recorded)
+ Box 4b (an A4 exclusion); refused = consent No; eligible = Box 5;
randomised = babies (Form B randomised); follow-up = Form I via
followup_states. Rows are women (Form A) except randomised babies. IDs only,
never names; nothing by study arm (blinded).

A report is {key, title, scope, generated_at, sections: [{title, note,
columns, rows, chart}]}; chart = {title, labels, series: [{name, values}],
unit} drawn as bars in the PDF and on the page.
"""
from __future__ import annotations

import csv
import io
from collections import Counter, defaultdict
from datetime import date, datetime

from clinical_time import clinical_now
from participant_counts import scoped_screenings
from spurious_ae import TERM_OPTIONS as SPURIOUS_AE_TERMS

REPORTS = [
    {"key": "consent", "title": "Eligible births to consent",
     "description": "Eligible births with no Form A (with reasons), screened women not asked, then consent "
                    "refusals by site and by the staff who took consent, with reasons and from whom consent was sought."},
    {"key": "exclusions", "title": "Exclusions",
     "description": "Women excluded out of all screened (Form A), with reasons, by site."},
    {"key": "completeness", "title": "Form completeness",
     "description": "Randomised babies: forms complete and not yet complete, by form and site."},
    {"key": "glance", "title": "At a glance",
     "description": "Per site: screened, excluded, refused, eligible, randomised, follow-up and outcomes."},
    {"key": "blender_check", "title": "Blender check",
     "description": "Enrollment IDs used on each blender (randomised and randomised in error), with gaps "
                    "that may be activations never entered."},
    {"key": "data_queries", "title": "Data queries",
     "description": "Snapshot at the time of generation: open queries by site and check, ageing (new, over "
                    "72 h, over 7 days), awaiting sign-off, the full list, and queries closed in the last 7 days."},
    {"key": "followup_due", "title": "Follow-up due",
     "description": "Form I at 36 / 40 / 44 wk PMA (window ± 2 days): checkpoints coming up (14 days ahead for "
                    "babies at home, 7 in the NICU) and those whose window closed with nothing entered."},
    {"key": "outcome_matrix", "title": "Outcome matrix",
     "description": "One row per randomised baby: each protocol outcome (death, BPD, NEC, brain injury, ROP "
                    "needing treatment, MRI, composites 1 and 2, Form I visits) as occurred with date, No, due or "
                    "overdue; * = found in the logs, not yet on Form I. Pooled, never by arm. Dates are ignored."},
    {"key": "ae_summary", "title": "AE summary for IEC / DSMB",
     "description": "Monthly: AEs and SAEs by term and site, pooled (blinded), with the literature baseline. "
                    "Dates = AE start date."},
    {"key": "tsc_monthly", "title": "Monthly TSC report",
     "description": "Trial Steering Committee report for one period (the first 14/10/2026 to 30/11/2026, then each "
                    "month), as at the period end: recruitment flow by site, follow-up to the outcome end points, "
                    "SAEs total and by site, recruitment graph (ideal vs current line), site-wise screening and "
                    "enrollment. Emailed on the 1st of each month to the TSC chair, the "
                    "Global PI, site PIs and the Project Scientist, with a copy to the DSMB chair.",
     "periods": True},
    {"key": "spurious_ae", "title": "Spurious AE check",
     "description": "Baby by baby, each AE against the daily logs: a single abnormal value with normal values "
                    "12 h either side and no associated sign, start / end dates that differ from the logs, "
                    "extreme values and AEs in the logs but not reported. Every other AE on the scale is checked "
                    "against the AE scan of the forms and logs. Trial babies only (born from the trial start). Dates = AE start date. Pick the AEs "
                    "to check; the CSV is one row per AE for filtering.",
     "options": SPURIOUS_AE_TERMS},
]
REPORT_KEYS = {r["key"] for r in REPORTS}

NOT_RECORDED = "(not recorded)"
EXCLUSION_LABELS = {
    "Structural anomaly": "Major structural anomaly",
    "Fetal hydrops": "Fetal hydrops",
    "Forego resuscitation": "Decision to forego resuscitation",
    "Insufficient time": "Insufficient time to approach for consent",
    "IUFD": "IUFD (before 24 Sep: then a Form A exclusion)",
}
FORM_TICKS = [   # (enrollment-status key, label), sidebar order
    ("form_a_complete", "Form A Screening"), ("form_b_complete", "Form B Birth & resuscitation"),
    ("form_c_complete", "Form C Maternal details"), ("form_d_complete", "Form D Postnatal day 1"),
    ("form_e_complete", "Form E Admission"), ("form_f_complete", "Form F Cranial USG"),
    ("form_g_complete", "Form G ROP screening"), ("form_h_complete", "Form H Morbidities"),
    ("form_i_complete", "Form I Outcomes"), ("form_j_complete", "Form K External hospital"),
    ("adverse_events_complete", "AE form"), ("sae_list_complete", "SAE list"),
]
OUTCOMES = [   # (component key from the composite suggestion, label)
    ("death36", "Death by 36 wk PMA"), ("bpd", "BPD at 36 wk (Jensen)"),
    ("death44", "Death by 44 wk PMA"), ("rop", "ROP needing treatment"),
    ("nec", "NEC stage IIA or more"), ("brain", "Brain injury (IVH III+ / cPVL II+)"),
    ("composite_1", "Composite 1: death or BPD by 36 wk"),
    ("composite_2", "Composite 2: death, BPD, ROP-Rx, NEC or brain injury by 44 wk"),
]


# ------------------------------------------------------------------ helpers
def pct(n, d) -> str:
    return f"{100 * n / d:.1f}%" if d else "—"


def _num(n, d) -> float:
    return round(100 * n / d, 1) if d else 0.0


def site_label(site: str) -> str:
    """Short site code in tables and charts; the full name is in the scope line."""
    return site or "—"


def site_full_name(site: str) -> str:
    import sae_config
    return sae_config.site_for(site or "").get("display", site or "—")


def _split(v) -> list[str]:
    return [x.strip() for x in str(v or "").split(",") if x.strip()]


def _screened_on(r):
    dt = r.screening_datetime or r.created_at
    return dt.date() if dt else None


def screenings(db, sites, date_from: date | None, date_to: date | None):
    rows = scoped_screenings(db, sites)
    if date_from or date_to:
        rows = [r for r in rows if _screened_on(r)
                and (not date_from or _screened_on(r) >= date_from)
                and (not date_to or _screened_on(r) <= date_to)]
    return sorted(rows, key=lambda r: (r.site_name or "", r.screening_id or ""))


def ga_days(r):
    if r.gestation_weeks is None:
        return None
    return int(r.gestation_weeks) * 7 + int(r.gestation_days or 0)


def exclusion_reasons(r) -> list[str]:
    """CONSORT Box 4a / 4b reasons for one Form A; [] if not excluded."""
    if r.exclusion_present:
        return [EXCLUSION_LABELS.get(x, x) for x in _split(r.exclusion_reasons)] or ["Exclusion ticked, reason not recorded"]
    days = ga_days(r)
    if days is None:
        return ["Gestation not recorded / could not be determined"]
    if days < 25 * 7 or days > 31 * 7 + 6:
        return ["Gestation outside 25+0 to 31+6 weeks"]
    return []


def _site_order(sites_present, sites):
    return [s for s in sites if s in sites_present] or list(sites)


def _with_total(rows_by_site: dict, sites: list, cols: int, total_row):
    rows = [rows_by_site[s] for s in sites if s in rows_by_site]
    if len(rows) > 1:
        rows.append(total_row)
    return rows


FORM_A_FOUND = ("matched", "possible_match")
CONSENT_NOT_RECORDED = "Consent not yet recorded"


def eligible_births(db, sites, date_from: date | None, date_to: date | None) -> list[dict]:
    """Women whose baby was born at 25+0 to 31+6 weeks (Log of All Births),
    on or after the trial start, dated by date of birth. One per mother and
    birth date (twins = one woman); she has a Form A when any of her babies
    matched one (match_status matched / possible_match, refreshed first as
    the CONSORT does). No names: the birth-log row numbers only."""
    from birth_log_matching import _normalize_uid, classify_ga_range, refresh_birth_log_matches
    from models import BirthLogEntry
    from site_hours import outside_hours, outside_hours_reason
    from trial_dates import trial_start
    if not sites:
        return []
    refresh_birth_log_matches(db, sites)
    from birth_log_matching import checked_possible_matches
    different = checked_possible_matches(db)   # possible match checked: a different woman, no Form A
    start = max(d for d in (date_from, trial_start()) if d)
    women: dict = {}
    for e in db.query(BirthLogEntry).filter(BirthLogEntry.site_name.in_(list(sites))).all():
        born = e.date_of_birth or (e.created_at.date() if e.created_at else None)
        if not born or born < start or (date_to and born > date_to):
            continue
        if classify_ga_range(e.gestation_weeks, e.gestation_days) != "in_range":
            continue
        if e.birth_outcome == "Stillbirth":   # not eligible for the trial (PI 2026-12-01)
            continue
        uid = _normalize_uid(e.mother_uid)
        w = women.setdefault((e.site_name, uid, born) if uid else ("row", e.id), {
            "site": e.site_name, "born": born, "rows": [], "ga": [], "form_a": False, "reasons": [], "other": []})
        w["rows"].append(e.id)
        w["ga"].append(f"{e.gestation_weeks}+{e.gestation_days or 0}")
        w["form_a"] |= e.match_status in FORM_A_FOUND and e.id not in different
        reasons = _split(e.reason_not_approached)
        if not reasons and outside_hours(e.site_name, e.time_of_birth):
            reasons = [outside_hours_reason(e.site_name)]   # site_hours.py (PI 2026-12-01)
        for x in reasons:
            if x not in w["reasons"]:
                w["reasons"].append(x)
        other = (e.reason_not_approached_other or "").strip().rstrip(".").strip()
        if other and other.lower() not in (o.lower() for o in w["other"]):
            w["other"].append(other)
    return sorted(women.values(), key=lambda w: (w["site"] or "", w["born"], w["rows"][0]))


def not_asked_reasons(r) -> list[str]:
    """Why a woman with a Form A was not asked for consent."""
    return exclusion_reasons(r) or _split(getattr(r, "reason_not_approached", None)) or [CONSENT_NOT_RECORDED]


def births_to_consent_sections(births, rows, sites) -> list[dict]:
    """Eligible births with no Form A, then screened women not asked, asked,
    consented and refused (PI 2026-11-09)."""
    missed = [w for w in births if not w["form_a"]]
    not_asked = [r for r in rows if r.consent_given not in ("Yes", "No")]
    present = {w["site"] for w in births} | {r.site_name for r in rows}
    order = _site_order(present, sites)

    def site_row(label, b, rs):
        miss = sum(not w["form_a"] for w in b)
        asked = [r for r in rs if r.consent_given in ("Yes", "No")]
        ref = sum(r.consent_given == "No" for r in asked)
        return [label, len(b), miss, pct(miss, len(b)), len(rs), len(rs) - len(asked), len(asked),
                len(asked) - ref, ref, pct(ref, len(asked))]

    by_site = {s: site_row(site_label(s), [w for w in births if w["site"] == s],
                           [r for r in rows if r.site_name == s]) for s in order}
    show_sites = len(order) > 1
    sections = [{
        "title": "From eligible births to consent",
        "note": "Eligible births = women whose baby was born at 25+0 to 31+6 weeks (Log of All Births, from the "
                "trial start, by date of birth; twins = one woman). No Form A = none of her babies matched a "
                "Form A. Screened = Form A, by screening date, so the two groups overlap but are not the same "
                "women. Asked = consent Yes or No.",
        "columns": ["Site", "Eligible births", "No Form A", "% missed", "Screened (Form A)", "Not asked",
                    "Asked for consent", "Consented", "Refused", "% refused"],
        "rows": _with_total(by_site, order, 10, site_row("All sites", births, rows)),
        "chart": {"title": "Lost before consent, and consent answers (n)", "unit": "n",
                  "labels": [site_label(s) for s in order],
                  "series": [{"name": name, "values": [by_site[s][i] for s in order]}
                             for name, i in (("No Form A", 2), ("Not asked", 5), ("Refused", 8), ("Consented", 7))]},
    }]

    def reason_section(title, note, items, reasons_of, site_of, total_label):
        n_by, by_site_n = Counter(), defaultdict(Counter)
        for it in items:
            for x in reasons_of(it):
                n_by[x] += 1
                by_site_n[x][site_of(it)] += 1
        return {
            "title": title, "note": note,
            "columns": ["Reason", "n", f"% of {total_label}"] + ([site_label(s) for s in order] if show_sites else []),
            "rows": [[x, n, pct(n, len(items))] + ([by_site_n[x][s] for s in order] if show_sites else [])
                     for x, n in n_by.most_common()],
            "chart": {"title": f"{title} (n)", "unit": "n", "labels": [x for x, _ in n_by.most_common()],
                      "series": [{"name": "Women", "values": [n for _, n in n_by.most_common()]}]},
        }

    sections.append(reason_section(
        "Eligible births with no Form A: reasons",
        "Reason not approached, from the Log of All Births. A woman may have more than one reason.",
        missed, lambda w: w["reasons"] or [NOT_RECORDED], lambda w: w["site"], "missed"))
    sections.append(reason_section(
        "Screened but not asked for consent: reasons",
        "Form A exclusion (A4, or gestation outside 25+0 to 31+6), else the reason not approached; "
        f"\"{CONSENT_NOT_RECORDED}\" = no consent answer and no reason yet.",
        not_asked, not_asked_reasons, lambda r: r.site_name, "not asked"))
    sections.append({
        "title": f"List of eligible births with no Form A ({len(missed)})",
        "note": "Log of All Births row numbers (no names). Gestation at birth; twins show each baby.",
        "columns": ["Birth log no.", "Site", "Date of birth", "Gestation (wk+d)", "Reason(s)", "Other reason"],
        "rows": [[", ".join(str(i) for i in w["rows"]), site_label(w["site"]), w["born"].strftime("%d-%m-%Y"),
                  ", ".join(w["ga"]), ", ".join(w["reasons"]) or NOT_RECORDED, "; ".join(w["other"])]
                 for w in missed],
    })
    sections.append({
        "title": f"List of screened women not asked for consent ({len(not_asked)})",
        "note": "Screening IDs only.",
        "columns": ["Screening ID", "Site", "Screened on", "Gestation (wk+d)", "Reason(s)"],
        "rows": [[r.screening_id, site_label(r.site_name),
                  _screened_on(r).strftime("%d-%m-%Y") if _screened_on(r) else "",
                  f"{r.gestation_weeks}+{r.gestation_days or 0}" if r.gestation_weeks is not None else "",
                  ", ".join(not_asked_reasons(r))]
                 for r in not_asked],
    })
    return sections


# ------------------------------------------------------------------ reports
def consent_report(rows, sites, births=None):
    asked = [r for r in rows if r.consent_given in ("Yes", "No")]
    refused = [r for r in asked if r.consent_given == "No"]
    by_site = defaultdict(lambda: [0, 0])
    for r in asked:
        by_site[r.site_name][0] += 1
        by_site[r.site_name][1] += r.consent_given == "No"
    order = _site_order(by_site, sites)
    site_rows = {s: [site_label(s), by_site[s][0], by_site[s][1], pct(by_site[s][1], by_site[s][0])] for s in order}
    sections = births_to_consent_sections(births, rows, sites) if births is not None else []
    sections += [{
        "title": "Refusals by site",
        "note": "Asked = women whose consent answer is Yes or No (Form A).",
        "columns": ["Site", "Asked for consent", "Refused", "% refused"],
        "rows": _with_total(site_rows, order, 4, ["All sites", len(asked), len(refused), pct(len(refused), len(asked))]),
        "chart": {"title": "% of women asked who refused", "unit": "%", "labels": [site_label(s) for s in order],
                  "series": [{"name": "% refused", "values": [_num(by_site[s][1], by_site[s][0]) for s in order]}]},
    }]

    staff = defaultdict(lambda: [0, 0])
    for r in asked:
        k = (r.site_name, (r.consent_taken_by or "").strip() or NOT_RECORDED)
        staff[k][0] += 1
        staff[k][1] += r.consent_given == "No"
    staff_keys = sorted(staff, key=lambda k: (sites.index(k[0]) if k[0] in sites else 99, -staff[k][1], k[1]))
    sections.append({
        "title": "By the staff who took consent",
        "note": "Each staff member's refusals as a share of the women they asked.",
        "columns": ["Site", "Consent taken by", "Asked", "Refused", "% refused"],
        "rows": [[site_label(s), n, staff[(s, n)][0], staff[(s, n)][1], pct(staff[(s, n)][1], staff[(s, n)][0])]
                 for s, n in staff_keys],
        "chart": {"title": "% refused, by staff", "unit": "%",
                  "labels": [n if len(order) == 1 else f"{n} ({s})" for s, n in staff_keys],
                  "series": [{"name": "% refused", "values": [_num(staff[k][1], staff[k][0]) for k in staff_keys]}]},
    })

    reasons = Counter()
    reasons_site = defaultdict(Counter)
    for r in refused:
        for x in _split(r.reason_for_consent_refusal) or [NOT_RECORDED]:
            reasons[x] += 1
            reasons_site[x][r.site_name] += 1
    show_sites = len(order) > 1
    sections.append({
        "title": "Reasons for refusal",
        "note": "A woman may give more than one reason, so the percentages can add up to more than 100.",
        "columns": ["Reason", "n", "% of refusals"] + ([site_label(s) for s in order] if show_sites else []),
        "rows": [[x, n, pct(n, len(refused))] + ([reasons_site[x][s] for s in order] if show_sites else [])
                 for x, n in reasons.most_common()],
        "chart": {"title": "Reasons for refusal (n)", "unit": "n", "labels": [x for x, _ in reasons.most_common()],
                  "series": [{"name": "Refusals", "values": [n for _, n in reasons.most_common()]}]},
    })

    rel = defaultdict(lambda: [0, 0])
    for r in asked:
        k = (r.relationship_to_participant or "").strip() or NOT_RECORDED
        rel[k][0] += 1
        rel[k][1] += r.consent_given == "No"
    sections.append({
        "title": "From whom consent was sought",
        "note": "Form A: relationship of the person who gave or refused consent.",
        "columns": ["Consent sought from", "Asked", "Refused", "% refused"],
        "rows": [[k, v[0], v[1], pct(v[1], v[0])] for k, v in sorted(rel.items(), key=lambda kv: -kv[1][0])],
    })

    sections.append({
        "title": f"List of refusals ({len(refused)})",
        "note": "Screening IDs only. Date and time of consent as recorded on Form A.",
        "columns": ["Screening ID", "Site", "Consent recorded", "Taken by", "Sought from", "Reason(s)", "Other reason"],
        "rows": [[r.screening_id, site_label(r.site_name),
                  r.consent_datetime.strftime("%d-%m-%Y %H:%M") if r.consent_datetime else "",
                  (r.consent_taken_by or "").strip() or NOT_RECORDED,
                  " / ".join(x for x in ((r.relationship_to_participant or "").strip(),
                                         (r.relationship_other or "").strip()) if x) or NOT_RECORDED,
                  ", ".join(_split(r.reason_for_consent_refusal)) or NOT_RECORDED,
                  r.reason_for_consent_refusal_other or ""]
                 for r in sorted(refused, key=lambda r: (r.site_name or "", r.consent_datetime or datetime.min))],
    })
    return sections


def exclusions_report(rows, sites):
    excl = [(r, exclusion_reasons(r)) for r in rows]
    excl = [(r, x) for r, x in excl if x]
    by_site = defaultdict(lambda: [0, 0])
    for r in rows:
        by_site[r.site_name][0] += 1
    for r, _ in excl:
        by_site[r.site_name][1] += 1
    order = _site_order(by_site, sites)
    site_rows = {s: [site_label(s), by_site[s][0], by_site[s][1], pct(by_site[s][1], by_site[s][0])] for s in order}
    sections = [{
        "title": "Exclusions by site",
        "note": "Out of all women screened (Form A filled). Excluded = did not meet the inclusion criteria "
                "(gestation) or met an exclusion criterion; consent refusals are not exclusions.",
        "columns": ["Site", "Screened (Form A)", "Excluded", "% excluded"],
        "rows": _with_total(site_rows, order, 4, ["All sites", len(rows), len(excl), pct(len(excl), len(rows))]),
        "chart": {"title": "% of screened women excluded", "unit": "%", "labels": [site_label(s) for s in order],
                  "series": [{"name": "% excluded", "values": [_num(by_site[s][1], by_site[s][0]) for s in order]}]},
    }]
    reasons = Counter()
    reasons_site = defaultdict(Counter)
    for r, xs in excl:
        for x in xs:
            reasons[x] += 1
            reasons_site[x][r.site_name] += 1
    show_sites = len(order) > 1
    sections.append({
        "title": "Reasons for exclusion",
        "note": "More than one exclusion can be ticked for a woman, so the percentages can add up to more than 100.",
        "columns": ["Reason", "n", "% of excluded", "% of screened"] + ([site_label(s) for s in order] if show_sites else []),
        "rows": [[x, n, pct(n, len(excl)), pct(n, len(rows))] + ([reasons_site[x][s] for s in order] if show_sites else [])
                 for x, n in reasons.most_common()],
        "chart": {"title": "Reasons for exclusion (n)", "unit": "n", "labels": [x for x, _ in reasons.most_common()],
                  "series": [{"name": "Excluded", "values": [n for _, n in reasons.most_common()]}]},
    })
    sections.append({
        "title": f"List of excluded women ({len(excl)})",
        "note": "Screening IDs only.",
        "columns": ["Screening ID", "Site", "Screened on", "Gestation", "Reason(s)"],
        "rows": [[r.screening_id, site_label(r.site_name),
                  _screened_on(r).strftime("%d-%m-%Y") if _screened_on(r) else "",
                  f"{r.gestation_weeks}+{r.gestation_days or 0}" if r.gestation_weeks is not None else "",
                  "; ".join(xs)] for r, xs in excl],
    })
    return sections


def randomised_babies(db, rows):
    """[(site, enrollment_id)] of randomised babies of these women."""
    from models import BirthResuscitation
    site_of = {r.screening_id: r.site_name for r in rows}
    if not site_of:
        return []
    q = (db.query(BirthResuscitation.screening_id, BirthResuscitation.enrollment_id)
         .filter(BirthResuscitation.screening_id.in_(list(site_of)), BirthResuscitation.randomised.is_(True)))
    return sorted((site_of[sid], eid) for sid, eid in q if eid)


def in_error_babies(db, sites):
    """Form B rows of babies randomised in error (randomised_in_error.py) at these sites."""
    from models import BirthResuscitation, Screening
    if not sites:
        return []
    return (db.query(BirthResuscitation, Screening.site_name)
            .join(Screening, Screening.screening_id == BirthResuscitation.screening_id)
            .filter(Screening.site_name.in_(list(sites)), Screening.is_deleted.isnot(True),
                    BirthResuscitation.blender_activated.is_(True),
                    BirthResuscitation.required_resuscitation.is_(False))
            .all())


def _in_error_reason(b) -> str:
    r = b.blender_activation_reason or NOT_RECORDED
    return f"{r}: {b.blender_activation_reason_other}" if r == "Other" and b.blender_activation_reason_other else r


def _ranges(numbers) -> str:
    """[1, 2, 3, 7] -> '001–003, 007'."""
    out, run = [], []
    for n in sorted(numbers):
        if run and n != run[-1] + 1:
            out.append(run)
            run = []
        run.append(n)
    if run:
        out.append(run)
    return ", ".join(f"{r[0]:03d}" if len(r) == 1 else f"{r[0]:03d}–{r[-1]:03d}" for r in out)


def blender_check_report(db, sites):
    """Enrollment IDs used per site and blender (PI 2026-11-11). Every
    activation uses the next allocation, so a missing number may be an
    activation never entered on Form B."""
    import re

    from models import BirthResuscitation, Screening
    pat = re.compile(r"^(\d{2})-([A-D])-(\d{3})$", re.IGNORECASE)
    used = defaultdict(dict)      # (site, letter) -> {number: in_error}
    for b, site in (db.query(BirthResuscitation, Screening.site_name)
                    .join(Screening, Screening.screening_id == BirthResuscitation.screening_id)
                    .filter(Screening.site_name.in_(list(sites)), Screening.is_deleted.isnot(True)).all()):
        m = pat.match((b.enrollment_id or "").strip())
        in_error = b.blender_activated is True and b.required_resuscitation is False
        if m and (b.randomised is True or in_error):
            used[(site, m.group(2).upper())][int(m.group(3))] = in_error
    keys = sorted(used, key=lambda k: (sites.index(k[0]) if k[0] in sites else 99, k[1]))
    gaps = {k: [n for n in range(1, max(used[k]) + 1) if n not in used[k]] for k in keys}
    rows = [[site_label(s), letter, len(used[(s, letter)]), sum(used[(s, letter)].values()),
             f"{min(used[(s, letter)]):03d}", f"{max(used[(s, letter)]):03d}",
             _ranges(gaps[(s, letter)]) or "none"] for s, letter in keys]
    errors = sorted(in_error_babies(db, sites), key=lambda x: (x[1] or "", x[0].enrollment_id or ""))
    return [{
        "title": "Enrollment IDs used, by blender",
        "note": "All Form B to date: randomised babies and babies randomised in error. A gap is a number "
                "below the highest one with no Form B; it may be an activation never entered. The number "
                "in the ID is the blender's own allocation number (PI 2026-11-11). An ID can be saved "
                "only once, so duplicates cannot occur.",
        "columns": ["Site", "Blender", "IDs used", "Of these, in error", "Lowest", "Highest", "Missing numbers"],
        "rows": rows,
    }, {
        "title": f"Randomised in error ({len(errors)})",
        "note": "Blender activated, PPV not required. Not counted as randomised, not followed, excluded "
                "from analysis (PI 2026-11-11). Site PI confirms in Data queries; Global PI signs off.",
        "columns": ["Enrollment ID", "Site", "Date of birth", "Activated at", "Reason", "Activated by"],
        "rows": [[b.enrollment_id, site_label(site), b.date_of_birth.strftime("%d-%m-%Y") if b.date_of_birth else "",
                  b.blender_activation_time.strftime("%H:%M") if b.blender_activation_time else "",
                  _in_error_reason(b), b.blender_activated_by or NOT_RECORDED] for b, site in errors],
    }]


# --------------------------------------------------------------- data queries
DQ_STATUS = {"open": "Open", "acknowledged": "Acknowledged", "awaiting_signoff": "Awaiting sign-off",
             "resolved": "No longer raised", "confirmed_correct": "Confirmed correct"}
DQ_FLAG = {"new": "New", "amber": "Over 72 h", "red": "Over 7 days"}


def _ist(dt) -> str:
    """data_queries times are naive UTC."""
    from datetime import timedelta
    return (dt + timedelta(hours=5, minutes=30)).strftime("%d-%m-%Y %H:%M") if dt else ""


def data_queries_report(db, sites, date_from=None, date_to=None, now=None):
    """Data queries as they stand now (PI 2026-11-12). IDs only: details carry
    ids, numbers and dates (data_checks.py), never names."""
    from datetime import timedelta

    from data_checks import CHECKS_BY_ID, OPEN_STATES, colour
    from models import DataQuery
    now = now or datetime.utcnow()
    q = db.query(DataQuery).filter(DataQuery.site_name.in_(list(sites)))
    if date_from:
        q = q.filter(DataQuery.first_seen_at >= datetime.combine(date_from, datetime.min.time()) - timedelta(hours=5, minutes=30))
    if date_to:
        q = q.filter(DataQuery.first_seen_at < datetime.combine(date_to, datetime.min.time()) + timedelta(hours=18, minutes=30))
    queries = q.all()
    opened = [x for x in queries if x.status in OPEN_STATES]
    week = now - timedelta(days=7)
    closed7 = [x for x in queries if x.status not in OPEN_STATES
               and ((x.resolved_at and x.resolved_at >= week) or (x.confirmed_at and x.confirmed_at >= week)
                    or (x.signoff_at and x.signoff_at >= week))]

    def check_name(cid):
        c = CHECKS_BY_ID.get(cid)
        return c.description if c else cid

    present = _site_order({x.site_name for x in queries}, sites)
    by_site = {}
    for s in present:
        mine = [x for x in queries if x.site_name == s]
        op = [x for x in mine if x.status in OPEN_STATES]
        flags = Counter(colour(x, now) for x in op if x.status != "awaiting_signoff")
        by_site[s] = [site_label(s), flags["new"], flags["amber"], flags["red"],
                      sum(x.status == "awaiting_signoff" for x in op), len(op),
                      sum(x.status == "resolved" for x in mine), sum(x.status == "confirmed_correct" for x in mine)]
    total = ["Total"] + [sum(r[i] for r in by_site.values()) for i in range(1, 8)]
    summary_rows = _with_total(by_site, present, 8, total)

    by_check = defaultdict(Counter)
    for x in opened:
        by_check[x.check_id][x.site_name] += 1
    check_rows = sorted(([check_name(c), CHECKS_BY_ID[c].area if c in CHECKS_BY_ID else ""]
                         + ([cnt[s] for s in present] if len(present) > 1 else [])
                         + [sum(cnt.values())] for c, cnt in by_check.items()), key=lambda r: -r[-1])

    order = {"red": 0, "amber": 1, "new": 2, "": 3}
    opened.sort(key=lambda x: (x.status == "awaiting_signoff", order.get(colour(x, now), 3),
                               x.due_at or x.first_seen_at or now, x.record_key))
    list_rows = [[i + 1, site_label(x.site_name), x.record_key, check_name(x.check_id), x.detail or x.title,
                  _ist(x.first_seen_at), max(0, (now - (x.due_at or x.first_seen_at or now)).days),
                  DQ_STATUS.get(x.status, x.status)
                  + (f" ({x.confirmed_by})" if x.status == "awaiting_signoff" and x.confirmed_by else ""),
                  DQ_FLAG.get(colour(x, now), "")]
                 for i, x in enumerate(opened)]
    closed7.sort(key=lambda x: x.resolved_at or x.confirmed_at or now, reverse=True)
    closed_rows = [[site_label(x.site_name), x.record_key, check_name(x.check_id), DQ_STATUS.get(x.status, x.status),
                    _ist(x.signoff_at or x.confirmed_at or x.resolved_at),
                    x.signoff_by or x.confirmed_by or "", x.confirmed_reason or ""] for x in closed7]
    chart_labels = [r[0] for r in check_rows[:12]]
    return [{
        "title": "Summary by site",
        "note": "As at the time of generation. Open = open, acknowledged or awaiting sign-off. Age counts from "
                "when the query became due: amber after 72 h, red after 7 days. No longer raised = the "
                "check stopped finding it: the data was corrected, or the rule changed (e.g. a range widened).",
        "columns": ["Site", "Open: new", "Open: over 72 h", "Open: over 7 days", "Awaiting sign-off",
                    "Open total", "Closed: no longer raised", "Closed: confirmed correct"],
        "rows": summary_rows,
        "chart": {"title": "Open queries by age", "labels": [r[0] for r in by_site.values()],
                  "series": [{"name": n, "values": [r[i] for r in by_site.values()]}
                             for n, i in (("New", 1), ("Over 72 h", 2), ("Over 7 days", 3), ("Awaiting sign-off", 4))
                             if any(r[i] for r in by_site.values())],
                  "unit": ""},
    }, {
        "title": "Open queries by check",
        "note": "Which rule raised them, most first.",
        "columns": ["Check", "Area"] + ([site_label(s) for s in present] if len(present) > 1 else []) + ["Open"],
        "widths": [18, 9] + ([4] * len(present) if len(present) > 1 else []) + [4],
        "rows": check_rows,
        "chart": {"title": "Open queries by check", "labels": chart_labels,
                  "series": [{"name": "Open", "values": [r[-1] for r in check_rows[:12]]}], "unit": ""},
    }, {
        "title": f"Open queries ({len(list_rows)})",
        "note": "Oldest and most overdue first; queries awaiting the Global PI's sign-off at the end. "
                "Days = days since due.",
        "columns": ["#", "Site", "Record", "Check", "Query", "Raised (IST)", "Days", "Status", "Age"],
        "widths": [3, 6, 9, 14, 40, 9, 4, 9, 6],
        "rows": list_rows,
    }, {
        "title": f"Closed in the last 7 days ({len(closed_rows)})",
        "note": "No longer raised (data corrected or rule changed), or confirmed correct by the site (and "
                "signed off where needed).",
        "columns": ["Site", "Record", "Check", "How closed", "Closed (IST)", "By", "Reason given"],
        "widths": [6, 10, 18, 12, 10, 10, 24],
        "rows": closed_rows,
    }]


def followup_due_report(db, sites, today=None):
    """Form I checkpoints coming up and overdue (followup_due.py, PI 2026-11-17). IDs only."""
    import followup_booking as fb
    import followup_due as fd
    from clinical_time import clinical_now as _now
    today = today or _now().date()
    rows = fd.collect(db, sites, today)
    d = lambda x: x.strftime("%d-%m-%Y")
    line = lambda r: [r["enrollment_id"], site_label(r["site"]), f"{r['checkpoint']} wk", d(r["due"]),
                      f"{d(r['window_from'])} to {d(r['window_to'])}", fd.when_text(r), r["where"]]
    up = fd.coming_up(rows)
    late = sorted((r for r in rows if r["stage"] == "overdue"), key=lambda r: (r["due"], r["enrollment_id"]))
    cols = ["Enrollment ID", "Site", "Checkpoint (PMA)", "Date", "Window", "When", "Now"]
    return [{
        "title": f"Coming up ({len(up)})",
        "note": f"Window = checkpoint date ± {fd.WINDOW_DAYS} days. Listed {fd.LEAD_DISCHARGED} days ahead for "
                f"babies at home (the site PI and scientists are also emailed {fd.EMAIL_DAYS} days ahead, or "
                f"{fb.REMIND_DAYS} days before a date booked on Form H) and "
                f"{fd.LEAD_IN_NICU} days ahead in the NICU. Done = Form I has the encounter, a death or a reason "
                "for loss to follow-up at that checkpoint.",
        "columns": cols, "rows": [line(r) for r in up],
    }, {
        "title": f"Window closed, not entered ({len(late)})",
        "note": "Enter the assessment on Form I, or the reason it was not done (lost to follow-up).",
        "columns": cols, "rows": [line(r) for r in late],
    }]


def completeness_report(babies, sites, status_for):
    ticks = {eid: status_for(eid) or {} for _, eid in babies}
    per_site = defaultdict(list)
    for s, eid in babies:
        per_site[s].append(eid)
    order = _site_order(per_site, sites)
    rows = []
    for key, label in FORM_TICKS:
        line = [label]
        for s in order + (["ALL"] if len(order) > 1 else []):
            eids = [e for _, e in babies] if s == "ALL" else per_site[s]
            done = sum(1 for e in eids if ticks[e].get(key) is True)
            line += [f"{done}/{len(eids)}", pct(len(eids) - done, len(eids))]
        rows.append(line)
    cols = ["Form"]
    for s in order + (["ALL"] if len(order) > 1 else []):
        name = "All sites" if s == "ALL" else site_label(s)
        cols += [f"{name}: complete", f"{name}: % not complete"]
    per_baby = []
    for s, eid in babies:
        missing = [label for key, label in FORM_TICKS if ticks[eid].get(key) is not True]
        per_baby.append([eid, site_label(s), f"{len(FORM_TICKS) - len(missing)}/{len(FORM_TICKS)}", ", ".join(missing)])
    return [{
        "title": "Forms complete by form and site",
        "note": f"Randomised babies ({len(babies)}). Complete = the sidebar green tick. Forms that fall due later "
                "(Form I at 36 / 40 / 44 weeks, Form K after discharge) count as not complete until filled.",
        "columns": cols, "rows": rows,
        "chart": {"title": "% of randomised babies with the form not complete" + (" (all sites)" if len(order) > 1 else ""),
                  "unit": "%", "labels": [lab for _, lab in FORM_TICKS],
                  "series": [{"name": "% not complete", "values": [
                      _num(sum(1 for _, e in babies if ticks[e].get(key) is not True), len(babies)) for key, _ in FORM_TICKS]}]},
    }, {
        "title": "Forms not yet complete, per baby",
        "note": "Enrolment IDs only.",
        "columns": ["Enrolment ID", "Site", "Forms complete", "Not yet complete"],
        "rows": per_baby,
    }]


def glance_report(db, rows, sites, composite_for, followup_for):
    babies = randomised_babies(db, rows)
    order = _site_order({r.site_name for r in rows} | {s for s, _ in babies}, sites)
    cols_sites = order + (["ALL"] if len(order) > 1 else [])
    sids = {r.screening_id for r in rows}
    in_error = in_error_babies(db, sites)

    def women(s):
        return rows if s == "ALL" else [r for r in rows if r.site_name == s]

    def kids(s):
        return [e for site, e in babies if s == "ALL" or site == s]

    def row(label, fn):
        return [label] + [fn(s) for s in cols_sites]

    def frac(n, d):
        return f"{n} ({pct(n, d)})" if d else str(n)

    lines = [
        row("Screened (Form A filled)", lambda s: len(women(s))),
        row("Excluded (inclusion / exclusion criteria)",
            lambda s: frac(sum(1 for r in women(s) if exclusion_reasons(r)), len(women(s)))),
        row("Not approached for consent",
            lambda s: frac(sum(1 for r in women(s) if r.consent_given == "Not approached"), len(women(s)))),
        row("Refused consent",
            lambda s: frac(sum(1 for r in women(s) if r.consent_given == "No"), len(women(s)))),
        row("Eligible (met the criteria)",
            lambda s: frac(sum(1 for r in women(s) if not exclusion_reasons(r)), len(women(s)))),
        row("Consented", lambda s: frac(sum(1 for r in women(s) if r.consent_given == "Yes"), len(women(s)))),
        row("Randomised (babies)", lambda s: len(kids(s))),
        row("Randomised in error (babies; not counted above, not followed)",
            lambda s: sum(1 for b, site in in_error if b.screening_id in sids and (s == "ALL" or site == s))),
    ]
    fu, why = {}, {}
    for _, eid in babies:
        fu[eid], why[eid] = followup_for(eid)
    for wk in (36, 40, 44):
        for state, label in (("assessed", "assessed"), ("died", "died by then"), ("ltfu", "lost to follow-up"),
                             ("awaiting", "not yet due / awaiting")):
            lines.append(row(f"{wk} wk PMA: {label}",
                             lambda s, wk=wk, state=state: frac(sum(1 for e in kids(s) if fu[e].get(wk) == state),
                                                                len(kids(s)))))
    def reasons(s):
        c = Counter(r for e in kids(s) for r in why[e].values())
        return "; ".join(f"{r} ({n})" for r, n in c.most_common()) or "—"
    lines.append(row("Reasons for loss to follow-up (any checkpoint)", reasons))
    comps = {eid: composite_for(eid) or {} for _, eid in babies}
    for key, label in OUTCOMES:
        def outcome(s, key=key):
            vals = [(comps[e].get(key) or {}).get("value") for e in kids(s)]
            yes, known = sum(v == "Yes" for v in vals), sum(v in ("Yes", "No") for v in vals)
            return (f"{yes}/{known} ({pct(yes, known)})" if known else "—") + \
                   (f" · {len(vals) - known} pending" if len(vals) > known else "")
        lines.append(row(label, outcome))

    header = ["Measure"] + [("All sites" if s == "ALL" else site_label(s)) for s in cols_sites]
    chart_rows = [("Screened", lambda s: len(women(s))),
                  ("Eligible", lambda s: sum(1 for r in women(s) if not exclusion_reasons(r))),
                  ("Consented", lambda s: sum(1 for r in women(s) if r.consent_given == "Yes")),
                  ("Randomised", lambda s: len(kids(s)))]
    return [{
        "title": "At a glance, by site",
        "note": "Women (Form A) down to Consented; babies from Randomised on (twins count twice). Percentages: "
                "of women screened, or of randomised babies. Follow-up: Form I at each checkpoint (lost to follow-up "
                "= reason recorded on Form I, or 28 days past the expected date with no assessment). Outcomes: Form I first, else the live "
                "suggestions, as on Form I (I.7); '2/3 (66.7%) · 1 pending' = 2 Yes of 3 known, 1 not yet known. "
                "Pooled, never by study arm.",
        "columns": header, "rows": lines,
        "chart": {"title": "Screened to randomised, by site", "unit": "n", "labels": [site_label(s) for s in order],
                  "series": [{"name": name, "values": [fn(s) for s in order]} for name, fn in chart_rows]},
    }]


def build(key, db, sites, date_from=None, date_to=None, *, status_for=None, composite_for=None, followup_for=None,
          terms=None, outcome_rows_for=None):
    if key not in REPORT_KEYS:
        raise KeyError(key)
    if key == "tsc_monthly":
        import tsc_report
        today = clinical_now().date()
        start, end = tsc_report.period_for(date_from, date_to, today)
        data = tsc_report.collect(db, sites, start, end, outcome_rows_for or (lambda _d: []), today)
        rep = _report(key, sites, f"reporting period {tsc_report.fmt(start)} to {tsc_report.fmt(end)}",
                      tsc_report.build_sections(data))
        rep["title"] = "Monthly Trial Steering Committee (TSC) report"
        rep["period"] = {"from": start.isoformat(), "to": end.isoformat()}
        return rep
    if key == "spurious_ae":
        import spurious_ae
        picked = spurious_ae.parse_terms(terms)
        babies = spurious_ae.trial_babies(db, randomised_babies(db, screenings(db, sites, None, None)))
        lines = spurious_ae.collect(db, babies, picked, date_from, date_to)
        period = ("AEs starting " + " to ".join(d.strftime("%d/%m/%Y") for d in (date_from, date_to) if d)
                  if date_from or date_to else "all AEs to date")
        rep = _report(key, sites, period, spurious_ae.sections(lines, picked, site_label))
        rep["terms"] = sorted(picked)
        return rep
    if key == "ae_summary":
        import ae_summary
        babies = ae_summary.collect(db, randomised_babies(db, screenings(db, sites, None, None)))
        sections = ae_summary.sections(*babies, date_from, date_to, site_label)
        period = ("AEs starting " + " to ".join(d.strftime("%d-%m-%Y") for d in (date_from, date_to) if d)
                  + " · cumulative to the end date" if date_from or date_to else "all AEs to date")
        return _report(key, sites, period, sections)
    if key == "data_queries":
        period = ("queries raised " + " to ".join(d.strftime("%d-%m-%Y") for d in (date_from, date_to) if d)
                  if date_from or date_to else "all queries")
        return _report(key, sites, period, data_queries_report(db, sites, date_from, date_to))
    if key == "followup_due":
        return _report(key, sites, "randomised babies born since the trial start", followup_due_report(db, sites))
    if key == "blender_check":
        return _report(key, sites, "all Form B to date", blender_check_report(db, sites))
    rows = screenings(db, sites, date_from, date_to)
    if key == "consent":
        sections = consent_report(rows, sites, eligible_births(db, sites, date_from, date_to))
    elif key == "exclusions":
        sections = exclusions_report(rows, sites)
    elif key == "completeness":
        sections = completeness_report(randomised_babies(db, rows), sites, status_for)
    else:
        sections = glance_report(db, rows, sites, composite_for, followup_for)
    period = ("screened " + " to ".join(d.strftime("%d-%m-%Y") for d in (date_from, date_to) if d)
              if date_from or date_to else "all women screened")
    return _report(key, sites, period, sections)


def _report(key, sites, period, sections):
    meta = next(r for r in REPORTS if r["key"] == key)
    where = "All sites" if len(sites) > 1 else site_full_name(sites[0])
    return {"key": key, "title": meta["title"], "scope": f"{where} · {period}",
            "generated_at": clinical_now().strftime("%d-%m-%Y %H:%M IST"), "sections": sections}


# ------------------------------------------------------------------ files
def to_csv(rep) -> str:
    buf = io.StringIO()
    buf.write("﻿")   # Excel reads UTF-8
    w = csv.writer(buf)
    if rep["key"] == "spurious_ae":
        # PI 2026-12-12: one plain table (header on row 1, no title rows, no
        # merged cells) so Excel filters work on every column
        sec = next(s for s in rep["sections"] if s.get("csv", True))
        w.writerow(sec["columns"])
        w.writerows(sec["rows"])
        return buf.getvalue()
    w.writerow([f"PORTAL Trial — {rep['title']}"])
    w.writerow([rep["scope"], f"Generated {rep['generated_at']}"])
    for sec in rep["sections"]:
        w.writerow([])
        w.writerow([sec["title"]])
        if sec.get("note"):
            w.writerow([sec["note"]])
        w.writerow(sec["columns"])
        w.writerows(sec["rows"])
    return buf.getvalue()


PALETTE = ["#1d4ed8", "#0f766e", "#b45309", "#7c3aed", "#be123c", "#15803d"]


def _line_chart(chart, width):
    """Line chart (TSC recruitment graph): series values per x label, None =
    no point; optional dashed / dotted series and a horizontal target line."""
    from reportlab.graphics.charts.lineplots import LinePlot
    from reportlab.graphics.shapes import Drawing, Line, String
    from reportlab.lib import colors

    labels, series = chart["labels"], chart["series"]
    if not labels or not series:
        return None
    plot_h = chart.get("height") or 170
    compact = chart.get("compact")   # no title line, legend inside the plot's empty top-left (TSC page 2)
    d = Drawing(width, plot_h + (40 if compact else 80))
    if not compact:
        d.add(String(0, plot_h + 66, chart["title"], fontName="Helvetica-Bold", fontSize=9))
    lp = LinePlot()
    lp.x, lp.y, lp.height, lp.width = 40, 30, plot_h, width - 60
    data = []
    for sr in series:
        pts = [(i + 1, v) for i, v in enumerate(sr["values"]) if v is not None]
        data.append(pts or [(1, 0)])
    lp.data = data
    top = max([v for sr in series for v in sr["values"] if v is not None] + [chart.get("hline") or 0, 1])
    lp.yValueAxis.valueMin, lp.yValueAxis.valueMax = 0, top * 1.08
    lp.xValueAxis.valueMin, lp.xValueAxis.valueMax = 1, len(labels)
    step = chart.get("tick_step") or (6 if len(labels) > 18 else 1)
    lp.xValueAxis.valueSteps = sorted({1, len(labels)} | set(range(1 + step, len(labels) + 1, step))) \
        if chart.get("tick_labels") else [1] + list(range(step, len(labels) + 1, step))
    if chart.get("tick_labels"):
        lp.xValueAxis.labelTextFormat = lambda v: labels[int(round(v)) - 1] if 1 <= round(v) <= len(labels) else ""
    lp.xValueAxis.labels.fontSize = lp.yValueAxis.labels.fontSize = 7
    lp.yValueAxis.gridStrokeColor = colors.HexColor("#e2e8f0")
    lp.yValueAxis.visibleGrid = 1
    palette = ["#64748b", "#00132c", "#c2410c"]
    def colour(i):
        return palette[series[i]["same_as"] % len(palette)] if "same_as" in series[i] else palette[i % len(palette)]

    for i, sr in enumerate(series):
        ln = lp.lines[i]
        ln.strokeColor = colors.HexColor(colour(i))
        ln.strokeWidth = 2.2 if not (sr.get("dash") or sr.get("dot")) else 1.6
        if sr.get("dash"):
            ln.strokeDashArray = [6, 3]
        if sr.get("dot"):
            ln.strokeDashArray = [1.5, 2.5]
    d.add(lp)
    top_y = lp.y + lp.height
    if chart.get("hline"):
        y = lp.y + lp.height * chart["hline"] / lp.yValueAxis.valueMax
        d.add(Line(lp.x, y, lp.x + lp.width, y, strokeColor=colors.HexColor("#3b82f6"), strokeWidth=0.8,
                   strokeDashArray=[5, 2, 1, 2]))
        if compact:   # label at the left, clear of the lines' ends at the right
            d.add(String(lp.x + 4, y + 3, chart.get("hline_label") or "", fontName="Helvetica", fontSize=7,
                         fillColor=colors.HexColor("#1d4ed8")))
            top_y = y - 4
        else:
            d.add(String(lp.x + lp.width - 4, y + 3, chart.get("hline_label") or "", fontName="Helvetica",
                         fontSize=7, fillColor=colors.HexColor("#1d4ed8"), textAnchor="end"))
    if chart.get("x_title"):
        d.add(String(lp.x + lp.width / 2, 8, chart["x_title"], fontName="Helvetica", fontSize=7, textAnchor="middle"))
    # legend: a short sample of each line in its own style (dashed / solid / dotted), so they can be told apart
    step_x = min(170, (width - lp.x) / max(1, len(series)))
    for i, sr in enumerate(series):
        if compact:   # stacked inside the plot's empty top-left
            x0, y0 = lp.x + 8, top_y - 8 - i * 10
        else:
            x0, y0 = lp.x + i * step_x, plot_h + 60
        dash = [6, 3] if sr.get("dash") else [1.5, 2.5] if sr.get("dot") else None
        d.add(Line(x0, y0 + 2.5, x0 + 22, y0 + 2.5, strokeColor=colors.HexColor(colour(i)),
                   strokeWidth=2.2 if dash is None else 1.6, strokeDashArray=dash))
        d.add(String(x0 + 27, y0, sr["name"], fontName="Helvetica", fontSize=7, fillColor=colors.HexColor("#0f172a")))
    return d


def _consort_diagram(dg, width):
    """CONSORT-style flow (TSC report, PI 2026-12-21): main boxes down the left
    with arrows, each step's 'not taken forward' box to the right of the arrow
    below it. dg: {"steps": [{"text", "n", "lines"?, "side"?: {"text", "n",
    "lines"?}}], "foot"?}."""
    from reportlab.graphics.shapes import Drawing, Line, Polygon, Rect, String
    from reportlab.lib import colors
    from reportlab.lib.utils import simpleSplit

    fs, lead, pad = 7, 8.6, 3
    main_w, side_x = width * 0.47, width * 0.53
    side_w = width - side_x - 1
    ink, line_c = colors.HexColor("#0f172a"), colors.HexColor("#334155")

    def wrap(text, w, bold=False):
        return simpleSplit(str(text), "Helvetica-Bold" if bold else "Helvetica", fs, w - 2 * pad)

    def box_lines(b, w):
        out = [(x, True) for x in wrap(f"{b['text']}: {b['n']}", w, True)]
        for ln in b.get("lines") or []:
            out += [(x, False) for x in wrap(ln, w)]
        return out

    # layout top-down: y grows downwards here, flipped when drawn
    # side boxes sit in their own column, so a tall one may reach up beside the main box above
    # and down beside the next; the gap only grows when side boxes would touch each other
    items, y, side_bottom = [], 0.0, -1e9
    for i, st in enumerate(dg["steps"]):
        ml = box_lines(st, main_w)
        mh = len(ml) * lead + 2 * pad
        items.append(("box", 0.0, y, main_w, mh, ml))
        y += mh
        if i == len(dg["steps"]) - 1:
            break
        gap = 16.0
        if st.get("side"):
            sl = box_lines(st["side"], side_w)
            sh = len(sl) * lead + 2 * pad
            sy = y + gap / 2 - sh / 2
            need = max(side_bottom + 5, 0.0)   # clear of the side box above, and of the top
            if sy < need:   # widen the gap so the arrow still meets the box's middle
                gap += 2 * (need - sy)
                sy = need
            items.append(("box", side_x, sy, side_w, sh, sl))
            items.append(("harrow", main_w / 2, sy + sh / 2, side_x))
            side_bottom = sy + sh
        items.append(("varrow", main_w / 2, y, y + gap))
        y += gap
    y = max(y, side_bottom)
    foot = []
    for f in (dg.get("foot") or "").split("; "):
        foot += wrap(f, width) if f else []
    total = y + (len(foot) * lead + 4 if foot else 0) + 2
    d = Drawing(width, total)

    def Y(v):
        return total - v

    def head(x, yb, direction):
        if direction == "down":
            return Polygon([x - 2.5, Y(yb) + 4, x + 2.5, Y(yb) + 4, x, Y(yb)], fillColor=line_c, strokeColor=None)
        return Polygon([x - 4, Y(yb) + 2.5, x - 4, Y(yb) - 2.5, x, Y(yb)], fillColor=line_c, strokeColor=None)

    for it in items:
        if it[0] == "box":
            _, x, yt, w, h, lines = it
            d.add(Rect(x, Y(yt + h), w, h, fillColor=colors.white, strokeColor=ink, strokeWidth=0.7))
            for k, (txt, bold) in enumerate(lines):
                d.add(String(x + pad, Y(yt + pad + (k + 1) * lead) + 2, txt, fontSize=fs, fillColor=ink,
                             fontName="Helvetica-Bold" if bold else "Helvetica"))
        elif it[0] == "varrow":
            _, x, y0, y1 = it
            d.add(Line(x, Y(y0), x, Y(y1) + 4, strokeColor=line_c, strokeWidth=0.8))
            d.add(head(x, y1, "down"))
        else:
            _, x0, yy, x1 = it
            d.add(Line(x0, Y(yy), x1 - 4, Y(yy), strokeColor=line_c, strokeWidth=0.8))
            d.add(head(x1, yy, "right"))
    for k, txt in enumerate(foot):
        d.add(String(0, Y(y + 4 + (k + 1) * lead) + 2, txt, fontSize=fs, fillColor=colors.HexColor("#475569"),
                     fontName="Helvetica"))
    return d


def _chart(chart, width):
    if chart.get("type") == "line":
        return _line_chart(chart, width)
    from reportlab.graphics.charts.barcharts import HorizontalBarChart
    from reportlab.graphics.charts.legends import Legend
    from reportlab.graphics.shapes import Drawing, String
    from reportlab.lib import colors

    labels = [str(x)[:48] for x in chart["labels"]]
    series = chart["series"]
    if not labels or not series:
        return None
    n_bars = len(labels) * len(series)
    plot_h = max(50, min(12 * n_bars + 6 * len(labels), 320))
    legend_h = 16 if len(series) > 1 else 0
    d = Drawing(width, plot_h + 46 + legend_h)
    d.add(String(0, plot_h + 34 + legend_h, chart["title"], fontName="Helvetica-Bold", fontSize=9))
    bc = HorizontalBarChart()
    bc.x, bc.y, bc.height, bc.width = 170, 18, plot_h, width - 170 - 70
    bc.data = [list(s["values"]) or [0] for s in series]
    bc.categoryAxis.categoryNames = labels
    bc.categoryAxis.reverseDirection = 1
    bc.categoryAxis.labels.fontSize = 7
    bc.categoryAxis.labels.boxAnchor = "e"
    bc.valueAxis.valueMin = 0
    top = max([max(s["values"] or [0]) for s in series] + [1])
    bc.valueAxis.valueMax = 100 if chart["unit"] == "%" and top <= 100 else top * 1.15
    bc.valueAxis.labels.fontSize = 7
    bc.barLabels.fontSize = 6
    bc.barLabelFormat = "%.1f%%" if chart["unit"] == "%" else "%d"
    bc.barLabels.nudge = 8
    bc.barSpacing = 1
    for i in range(len(series)):
        bc.bars[i].fillColor = colors.HexColor(PALETTE[i % len(PALETTE)])
        bc.bars[i].strokeColor = None
    d.add(bc)
    if len(series) > 1:
        lg = Legend()
        lg.x, lg.y = 170, plot_h + 30
        lg.alignment, lg.columnMaximum, lg.fontSize = "right", 1, 7
        lg.dx = lg.dy = 7
        lg.colorNamePairs = [(colors.HexColor(PALETTE[i % len(PALETTE)]), s["name"]) for i, s in enumerate(series)]
        d.add(lg)
    return d


def to_pdf(rep) -> bytes:
    from reportlab.lib import colors
    from reportlab.lib.pagesizes import A4, landscape
    from reportlab.lib.styles import ParagraphStyle
    from reportlab.lib.units import mm
    from reportlab.platypus import CondPageBreak, KeepTogether, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle

    buf = io.BytesIO()
    page = landscape(A4)
    doc = SimpleDocTemplate(buf, pagesize=page, leftMargin=12 * mm, rightMargin=12 * mm,
                            topMargin=12 * mm, bottomMargin=14 * mm, title=f"PORTAL — {rep['title']}")
    h1 = ParagraphStyle("h1", fontName="Helvetica-Bold", fontSize=15, leading=19, textColor=colors.HexColor("#00132c"))
    h2 = ParagraphStyle("h2", fontName="Helvetica-Bold", fontSize=11, leading=14, spaceBefore=8,
                        textColor=colors.HexColor("#00132c"))
    small = ParagraphStyle("small", fontName="Helvetica", fontSize=8, leading=10, textColor=colors.HexColor("#475569"))
    cell = ParagraphStyle("cell", fontName="Helvetica", fontSize=7.5, leading=9)
    head = ParagraphStyle("head", parent=cell, fontName="Helvetica-Bold", textColor=colors.white)
    width = page[0] - 24 * mm

    def esc(v):
        return str(v).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")

    story = [Paragraph(f"PORTAL Trial — {esc(rep['title'])}", h1),
             Paragraph(f"{esc(rep['scope'])} · generated {esc(rep['generated_at'])} · IDs only, no names, "
                       "nothing by study arm", small), Spacer(1, 6)]
    for k, sec in enumerate(rep["sections"]):
        if sec.get("page_break"):   # a new page unless the last block already filled the page (no blank page)
            story.append(CondPageBreak(doc.height - 60))
        block = [Paragraph(esc(sec["title"]), h2)]
        if sec.get("note"):
            block.append(Paragraph(esc(sec["note"]), small))
        block.append(Spacer(1, 3))
        beside = sec.get("chart_beside") and sec.get("chart")   # chart left, table right (TSC graph)
        if sec.get("chart") and not beside:
            ch = _chart(sec["chart"], width)
            if ch:
                block += [ch, Spacer(1, 4)]
        # a section may give the PDF its own narrower table (Spurious AE check)
        tab = {**sec, **sec["pdf"]} if sec.get("pdf") else sec
        data = [[Paragraph(esc(c), head) for c in tab["columns"]]]
        data += [[Paragraph(esc(c), cell) for c in r] for r in tab["rows"]] or \
                [[Paragraph("None.", cell)] + [""] * (len(tab["columns"]) - 1)]
        # a section with a diagram: the table on the left, the diagram beside it
        t_width = width * 0.55 if sec.get("diagram") else width * 0.42 if beside else width
        widths = tab.get("widths")
        if widths:
            widths = [t_width * w / sum(widths) for w in widths]
        elif len(tab["columns"]) > 6:
            widths = [t_width / len(tab["columns"])] * len(tab["columns"])
        t = Table(data, repeatRows=1, hAlign="LEFT", colWidths=widths)
        t.setStyle(TableStyle([
            ("BACKGROUND", (0, 0), (-1, 0), colors.HexColor("#00132c")),
            ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#f1f5f9")]),
            ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#cbd5e1")),
            ("VALIGN", (0, 0), (-1, -1), "TOP"),
            ("TOPPADDING", (0, 0), (-1, -1), 2), ("BOTTOMPADDING", (0, 0), (-1, -1), 2),
        ]))
        side = None
        if sec.get("diagram"):
            side = (t, _consort_diagram(sec["diagram"], width * 0.43), [width * 0.56, width * 0.44])
        elif beside:
            side = (_chart(sec["chart"], width * 0.56), t, [width * 0.57, width * 0.43])
        if side:
            t = Table([[side[0], side[1]]], colWidths=side[2], hAlign="LEFT")
            t.setStyle(TableStyle([("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (-1, -1), 0),
                                   ("RIGHTPADDING", (0, 0), (-1, -1), 0), ("TOPPADDING", (0, 0), (-1, -1), 0),
                                   ("BOTTOMPADDING", (0, 0), (-1, -1), 0)]))
        # heading + note (+ chart) stay together; a side-by-side block stays with its heading
        story.append(KeepTogether(block + [t]) if side else KeepTogether(block))
        if not side:
            story.append(t)
        if k < len(rep["sections"]) - 1:
            story.append(Spacer(1, 8))

    def footer(canvas, _doc):
        canvas.setFont("Helvetica", 7)
        canvas.setFillColor(colors.HexColor("#94a3b8"))
        canvas.drawString(12 * mm, 7 * mm, f"PORTAL Trial · {rep['title']} · {rep['generated_at']}")
        canvas.drawRightString(page[0] - 12 * mm, 7 * mm, f"Page {canvas.getPageNumber()}")

    doc.build(story, onFirstPage=footer, onLaterPages=footer)
    return buf.getvalue()
