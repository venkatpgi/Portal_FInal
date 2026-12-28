"""Data-quality check catalogue and runner (Phase 1, design agreed with the
Global PI 2026-10-14/15).

Each check is a fixed rule that returns findings: one problem on one record.
run_checks() turns findings into rows of data_queries:
  new finding                      -> open
  finding gone                     -> resolved (automatically)
  resolved query found again       -> reopened
  confirmed-correct query          -> stays closed unless its facts change
Checks never change clinical data. Facts and details carry ids, numbers and
dates only (no names, CR or phone numbers): they are shown to scientists and
later sent to Bedrock.

Ages: a query turns amber 72 h and red 7 days after `due_at`. Timeliness
checks (a form not complete) are only raised once 72 h have passed.
"""
from __future__ import annotations

import logging
import re
from collections import defaultdict
from datetime import date, datetime, time, timedelta
from typing import Callable, Iterable, Optional

from sqlalchemy import text

logger = logging.getLogger(__name__)

AMBER_AFTER = timedelta(hours=72)
RED_AFTER = timedelta(days=7)
OPEN_STATES = ("open", "acknowledged", "awaiting_signoff")
ENROLLMENT_RE = re.compile(r"^\d{2}-[A-D]-\d{3}$", re.IGNORECASE)
RUN_LOCK_KEY = 7342001  # pg advisory lock id for run_checks


def _dt(d) -> Optional[datetime]:
    if d is None:
        return None
    if isinstance(d, datetime):
        return d
    if isinstance(d, date):
        return datetime.combine(d, time(0))
    return None


def _fmt_ga(days) -> str:
    return "-" if days is None else f"{days // 7}w {days % 7}d"


class Check:
    def __init__(self, check_id: str, area: str, description: str, fn: Callable,
                 second_signoff: bool = False, raise_after: timedelta = timedelta(0), version: int = 1):
        self.check_id, self.area, self.description = check_id, area, description
        self.fn, self.second_signoff, self.raise_after, self.version = fn, second_signoff, raise_after, version


_ISO_DATE_RE = re.compile(r"\b(\d{4})-(\d{2})-(\d{2})\b")


def dmy_text(s):
    """Dates written into query text as YYYY-MM-DD, shown day first as
    DD/MM/YYYY (PI 2026-12-09). Applied when a query is shown or emailed, so
    text stored earlier reads the same way."""
    if not s:
        return s
    return _ISO_DATE_RE.sub(lambda m: f"{m.group(3)}/{m.group(2)}/{m.group(1)}", str(s))


def finding(site, record_type, record_key, title, detail, facts, due_at) -> dict:
    return {"site_name": site, "record_type": record_type, "record_key": str(record_key),
            "title": title, "detail": detail, "facts": facts, "due_at": _dt(due_at)}


# ---------------------------------------------------------------- Gestation Log
def _ga_rows(db, today):
    from ga_log_status import attach_live_status
    from models import GACheckEntry
    rows = db.query(GACheckEntry).all()
    attach_live_status(db, rows, today)
    return rows


def _ga_reach(r, days):
    """Calendar date the woman reaches `days` of gestation."""
    if r.check_date is None or r.gestation_weeks is None:
        return r.check_date
    ga0 = r.gestation_weeks * 7 + (r.gestation_days or 0)
    return r.check_date + timedelta(days=days - ga0)


def check_ga_eligible_no_form_a(ctx):
    out = []
    for r in ctx["ga"]:
        if getattr(r, "in_gap", False) and getattr(r, "live_status", None) is None:
            out.append(finding(r.site_name, "ga_check", r.id, "Eligible woman with no Form A",
                               f"Gestation Log entry #{r.id} ({r.check_date}, {r.gestation_weeks}w {r.gestation_days or 0}d) "
                               f"was eligible and has no Form A; now {_fmt_ga(getattr(r, 'current_ga_days', None))}.",
                               {"entry": r.id, "check_date": str(r.check_date)}, r.check_date))
    return out


def check_ga_now_eligible(ctx):
    out = []
    for r in ctx["ga"]:
        if getattr(r, "live_status", None) == "now_eligible":
            out.append(finding(r.site_name, "ga_check", r.id, "Reached 25 weeks: Form A due",
                               f"Gestation Log entry #{r.id} was {r.gestation_weeks}w {r.gestation_days or 0}d on {r.check_date}; "
                               f"now {_fmt_ga(getattr(r, 'current_ga_days', None))}, inside the 25w0d-31w6d window, with no Form A.",
                               {"entry": r.id}, _ga_reach(r, 25 * 7)))
    return out


def check_ga_cr_mismatch(ctx):
    out = []
    for r in ctx["ga"]:
        if getattr(r, "live_status", None) == "cr_check":
            out.append(finding(r.site_name, "ga_check", r.id, "CR number matches a birth that does not fit",
                               f"Gestation Log entry #{r.id} ({r.check_date}): {getattr(r, 'live_note', '') or ''}".rstrip(": "),
                               {"entry": r.id, "note": getattr(r, "live_note", None)}, ctx["now"]))
    return out


def check_ga_delivery_not_logged(ctx):
    out = []
    for r in ctx["ga"]:
        if getattr(r, "live_status", None) == "overdue":
            out.append(finding(r.site_name, "ga_check", r.id, "Delivery not logged by 42 weeks",
                               f"Gestation Log entry #{r.id} ({r.check_date}, {r.gestation_weeks}w {r.gestation_days or 0}d) "
                               f"is now {_fmt_ga(getattr(r, 'current_ga_days', None))} and no birth with this CR number is "
                               "in the Log of All Births or a Form B.",
                               {"entry": r.id}, _ga_reach(r, 42 * 7)))
    return out


# ---------------------------------------------------------- Log of All Births
def check_birth_preterm_no_form_a(ctx):
    # Not raised for a stillbirth, or for a birth outside the site's enrolment
    # hours (site_hours.py) -- PI 2026-12-01.
    from site_hours import outside_hours
    out = []
    for b in ctx["births"]:
        if getattr(b, "birth_outcome", None) == "Stillbirth" or outside_hours(b.site_name, b.time_of_birth):
            continue
        if (b.match_status == "in_range_no_match" and not ctx["pre_trial"](b)
                and not (b.reason_not_approached or "").strip()):
            out.append(finding(b.site_name, "birth_log", b.id, "Preterm birth with no Form A and no reason",
                               f"Log of All Births entry #{b.id}: born {b.date_of_birth} at "
                               f"{b.gestation_weeks}w {b.gestation_days or 0}d (inside the trial window), no Form A found "
                               "and no 'reason not approached' recorded.",
                               {"entry": b.id, "dob": str(b.date_of_birth)}, b.date_of_birth))
    return out


def check_birth_possible_match(ctx):
    out = []
    for b in ctx["births"]:
        if b.match_status == "possible_match" and not ctx["pre_trial"](b):
            out.append(finding(b.site_name, "birth_log", b.id, "Birth may belong to a Form A: CR differs",
                               f"Log of All Births entry #{b.id} (born {b.date_of_birth}) has the same mother's name as "
                               f"Form A {b.matched_screening_id} and a fitting GA, but a different CR number.",
                               {"entry": b.id, "screening": b.matched_screening_id}, ctx["now"]))
    return out


ENROLLED_NOT_LOGGED_DUE = timedelta(days=1)


def enrolled_not_logged(formb, pii, ga, births) -> list[dict]:
    """Randomised babies whose mother has no Log of All Births entry (PI
    2026-12-10, after Form A 01-0114's birth was never logged). Her birth
    counts as logged by the same CR at the site, a CR match the birth log
    already made (match_status "matched"; a name-only possible match does not
    count), or a birth added from her Gestation Log row. Births before the
    trial start are left out. One rule for the BIRTH_ENROLLED_NOT_LOGGED query
    and the twice-daily report (shift_report.py)."""
    from ga_log_status import norm_cr
    from trial_dates import is_pre_trial
    cr_of = {p.screening_id: norm_cr(p.maternal_uid) for p in pii if p.screening_id}
    ga_sid = {r.id: r.screening_id for r in ga if r.screening_id}
    logged_crs, logged_sids = set(), set()
    for b in births:
        if norm_cr(b.mother_uid):
            logged_crs.add((b.site_name, norm_cr(b.mother_uid)))
        if b.match_status == "matched" and b.matched_screening_id:
            logged_sids.add(b.matched_screening_id)
        if getattr(b, "ga_check_id", None) in ga_sid:
            logged_sids.add(ga_sid[b.ga_check_id])
    out = []
    for r in formb:
        sid, site, dob = r["screening_id"], r["site_name"], r["date_of_birth"]
        if r["randomised"] is not True or not r["enrollment_id"] or not sid or site is None:
            continue
        if not dob or is_pre_trial(dob):
            continue
        cr = cr_of.get(sid)
        if sid in logged_sids or (cr and (site, cr) in logged_crs):
            continue
        out.append({"enrollment_id": r["enrollment_id"], "screening_id": sid, "site_name": site,
                    "date_of_birth": dob})
    return sorted(out, key=lambda x: (x["date_of_birth"], x["enrollment_id"]))


def enrolled_not_logged_for_site(db, site: str) -> list[dict]:
    """enrolled_not_logged() for one site, read only (no match refresh)."""
    from models import BirthLogEntry, GACheckEntry, ParticipantPII, Screening
    formb = [dict(r) for r in db.execute(text("""
        SELECT b.enrollment_id, b.screening_id, b.date_of_birth, b.randomised, s.site_name
        FROM birth_resuscitation b JOIN screenings s ON s.screening_id = b.screening_id
        WHERE s.site_name = :site
    """), {"site": site}).mappings()]
    live = {sid for (sid,) in db.query(Screening.screening_id).filter(
        Screening.site_name == site, Screening.is_deleted.isnot(True))}
    pii = [p for p in db.query(ParticipantPII).filter(ParticipantPII.screening_id.in_(live)).all()] if live else []
    ga = db.query(GACheckEntry.id, GACheckEntry.screening_id).filter(GACheckEntry.site_name == site).all()
    births = db.query(BirthLogEntry).filter(BirthLogEntry.site_name == site).all()
    return enrolled_not_logged(formb, pii, ga, births)


def check_birth_enrolled_not_logged(ctx):
    """BIRTH_ENROLLED_NOT_LOGGED: enrolled_not_logged() as data queries."""
    return [finding(r["site_name"], "enrollment", r["enrollment_id"], "Enrolled baby with no Log of All Births entry",
                    f"{r['enrollment_id']} (Form A {r['screening_id']}, born {r['date_of_birth']}) is randomised, "
                    "but the Log of All Births has no entry with the mother's CR number. Add her birth to the "
                    "Log of All Births (or correct the CR number on her entry).",
                    {"screening": r["screening_id"], "dob": str(r["date_of_birth"])},
                    r["date_of_birth"] + ENROLLED_NOT_LOGGED_DUE)
            for r in enrolled_not_logged(ctx["formb"], ctx["pii"], ctx["ga"], ctx["births"])]


def check_birth_ga_mismatch(ctx):
    """Gestation at birth not equal to her Gestation Log check plus the days
    since (ga_birth_check.py, PI 2026-12-12). Prospective (PI 2026-12-17):
    only births saved with a reason for the difference (every mismatched save
    since the reason rule) and births that already have an open query; the
    older mismatched births get no new query. Pre-trial births left out."""
    from ga_birth_check import fmt_ga, ga_mismatch
    rows = [{"id": r.id, "site_name": r.site_name, "mother_uid": r.mother_uid, "check_date": r.check_date,
             "gestation_weeks": r.gestation_weeks, "gestation_days": r.gestation_days,
             "found_iufd": r.found_iufd} for r in ctx["ga"]]
    out = []
    still_open = ctx.get("ga_open_queries", set())
    for b in ctx["births"]:
        if ctx["pre_trial"](b):
            continue
        if not (getattr(b, "ga_mismatch_reason", None) or "").strip() and str(b.id) not in still_open:
            continue
        m = ga_mismatch(rows, b.site_name, b.mother_uid, b.date_of_birth, b.gestation_weeks,
                        b.gestation_days, getattr(b, "ga_check_id", None))
        if m:
            # Raised even when the nurse gave a reason (PI 2026-12-17): the
            # scientist checks that the reason is genuine.
            reason = (getattr(b, "ga_mismatch_reason", None) or "").strip()
            said = (f"Reason given: \"{reason}\". Check that it is genuine; otherwise correct whichever record is wrong."
                    if reason else "Correct whichever record is wrong.")
            out.append(finding(b.site_name, "birth_log", b.id, "Gestation at birth does not agree with the Gestation Log check",
                               f"Log of All Births entry #{b.id} (born {b.date_of_birth}): {m['message']} {said}",
                               {"entry": b.id, "ga_entry": m["entry"], "birth_ga": fmt_ga(m["birth_days"]),
                                "expected_ga": fmt_ga(m["expected_days"]), **({"reason": reason} if reason else {})},
                               ctx["now"]))
    return out


# ------------------------------------------------------- identity / eligibility
def check_formb_bad_enrollment_id(ctx):
    return [finding(r["site_name"], "enrollment", r["enrollment_id"] or f"birth#{r['id']}",
                    "Form B enrollment ID is not a complete ID",
                    f"Form B row #{r['id']} (screening {r['screening_id']}) has enrollment ID {r['enrollment_id']!r}.",
                    {"birth_row": r["id"], "eid": r["enrollment_id"]}, ctx["now"])
            for r in ctx["formb"]
            if not (r["enrollment_id"] and (ENROLLMENT_RE.match(r["enrollment_id"]) or r["enrollment_id"].upper().startswith("NR-")))]


def check_formb_nr_randomised(ctx):
    """A Form B saved as randomised that still holds the not-randomised
    placeholder ID (NR-{screening}). Reports that take randomised babies
    (Spurious AE check, TSC report) would count it; a randomised baby needs
    its own enrollment ID."""
    return [finding(r["site_name"], "enrollment", r["enrollment_id"],
                    "Not-randomised ID marked randomised",
                    f"Form B for {r['enrollment_id']} (screening {r['screening_id']}) is saved as randomised, but "
                    "the ID is the placeholder given to babies who are not randomised (NR-). If the baby was "
                    "randomised, enter its enrollment ID on Form B; if not, set Randomised to No.",
                    {"birth_row": r["id"], "eid": r["enrollment_id"]}, ctx["now"])
            for r in ctx["formb"]
            if r["randomised"] is True and str(r["enrollment_id"] or "").strip().upper().startswith("NR-")]


def check_formb_split_baby(ctx):
    by_sid = defaultdict(list)
    for r in ctx["formb"]:
        if r["screening_id"]:
            by_sid[r["screening_id"]].append(r)
    # Twins and triplets have one Form B per baby (babies.py): only two Form B
    # for the same baby are a problem.
    return [finding(rows[0]["site_name"], "screening", sid, "One Form A has two Form B for the same baby",
                    f"Screening {sid} has Form B rows {sorted(str(r['enrollment_id']) for r in rows)}.",
                    {"eids": sorted(str(r["enrollment_id"]) for r in rows)}, ctx["now"])
            for sid, rows in by_sid.items() if len({r.get("baby_number") or 1 for r in rows}) < len(rows)]


def check_formb_not_eligible(ctx):
    return [finding(r["site_name"], "enrollment", r["enrollment_id"], "Form B for a screening that is not Eligible",
                    f"{r['enrollment_id']} (screening {r['screening_id']}): Form A status {r['screening_status']!r}, "
                    f"consent {r['consent_given']!r}, randomised {r['randomised']}.",
                    {"status": r["screening_status"], "consent": r["consent_given"], "randomised": r["randomised"]}, ctx["now"])
            for r in ctx["formb"]
            if r["screening_id"] and r["site_name"] is not None and (r["screening_status"] or "") != "Eligible"
            and not (bool(r.get("exclusion_present")) and r["consent_given"] == "Yes")]


def _exclusions_after_consent(ctx):
    """(row, randomised) for each saved Form A with an exclusion and consent Yes."""
    from exclusion_after_consent import found_after_consent, randomised_screenings
    rows = [r for r in ctx["db"].execute(text(
        "SELECT s.screening_id, s.enrollment_id, s.site_name, s.exclusion_present, s.exclusion_reasons, "
        "s.consent_given, s.consent_datetime, s.updated_at, s.created_at FROM screenings s "
        "WHERE s.explicitly_saved IS TRUE AND s.is_deleted IS NOT TRUE AND s.exclusion_present IS TRUE")).mappings()
        if found_after_consent(r)]
    rnd = randomised_screenings(ctx["db"], [r["screening_id"] for r in rows])
    return [(r, r["screening_id"] in rnd) for r in rows]


def check_exclusion_after_consent(ctx):
    """Form A: an exclusion criterion recorded after consent was taken, no baby
    randomised (exclusion_after_consent.py, PI 2026-12-27): the consent is
    invalid and Form B is closed; the site confirms the exclusion. Only once
    Form A has been saved with Save (explicitly_saved)."""
    from exclusion_after_consent import explanation, reasons
    out = []
    for r, randomised in _exclusions_after_consent(ctx):
        if randomised:
            continue
        who = r["screening_id"] + (f" ({r['enrollment_id']})" if r["enrollment_id"] else "")
        out.append(finding(r["site_name"], "screening", r["screening_id"],
                           "Exclusion criterion recorded after consent",
                           f"Form A {who}: {explanation(r)} Confirm the exclusion is correct; if it was entered "
                           "by mistake, change it back on Form A.",
                           {"reasons": reasons(r), "consent": r["consent_given"]},
                           _when(r["updated_at"] or r["created_at"]) or ctx["now"]))
    return out


def check_exclusion_after_randomisation(ctx):
    """Form A: an exclusion criterion recorded after consent for a mother with
    a randomised baby (PI 2026-12-27): the baby stays in the trial, shown as
    found ineligible after randomisation; the Global PI or the Project
    Scientist confirms (second sign-off)."""
    from exclusion_after_consent import explanation, reasons
    out = []
    for r, randomised in _exclusions_after_consent(ctx):
        if not randomised:
            continue
        who = r["screening_id"] + (f" ({r['enrollment_id']})" if r["enrollment_id"] else "")
        out.append(finding(r["site_name"], "screening", r["screening_id"],
                           "Randomised baby found ineligible after randomisation",
                           f"Form A {who}: {explanation(r, randomised=True)} Site: confirm the exclusion and when "
                           "it was first known. How the baby is analysed is decided by the analysis plan / DSMB.",
                           {"reasons": reasons(r), "consent": r["consent_given"]},
                           _when(r["updated_at"] or r["created_at"]) or ctx["now"]))
    return out


def check_stillbirth_forms_disagree(ctx):
    """Form A pregnancy outcome and Form B disagree about a stillbirth (two
    routes, PI 2026-12-27; initial_steps_not_done.py): every Form B of hers
    is a declared stillbirth but Form A does not say Stillbirth, or Form A
    says Stillbirth and a Form B of hers is not a declared stillbirth."""
    from initial_steps_not_done import is_stillbirth_form_b
    rows = ctx["db"].execute(text(
        "SELECT s.screening_id, s.site_name, s.pregnancy_outcome, b.enrollment_id, b.initial_steps_not_done, "
        "b.initial_steps_not_done_reason, b.randomised FROM screenings s "
        "JOIN birth_resuscitation b ON b.screening_id = s.screening_id "
        "WHERE s.is_deleted IS NOT TRUE AND s.consent_given = 'Yes'")).mappings()
    by_mother = {}
    for r in rows:
        by_mother.setdefault(r["screening_id"], []).append(r)
    out = []
    for sid, babies in sorted(by_mother.items()):
        still = [bool(is_stillbirth_form_b(dict(b, initial_steps_not_done=bool(b["initial_steps_not_done"])
                                                   if b["initial_steps_not_done"] is not None else None)))
                 for b in babies]
        outcome = babies[0]["pregnancy_outcome"] or ""
        if all(still) and outcome != "Stillbirth":
            why = (f"Form B records a declared stillbirth (22. Initial steps Not done) but Form A pregnancy outcome "
                   f"is {outcome or 'not given'}.")
        elif outcome == "Stillbirth" and not all(still):
            live = ", ".join(b["enrollment_id"] or "?" for b, st in zip(babies, still) if not st)
            why = (f"Form A pregnancy outcome is Stillbirth but Form B {live} does not record a declared stillbirth.")
        else:
            continue
        out.append(finding(babies[0]["site_name"], "screening", sid, "Stillbirth: Form A and Form B disagree",
                           f"Form A {sid}: {why} Correct whichever is wrong.", {"outcome": outcome}, ctx["now"]))
    return out


def _when(v):
    """A timestamp from raw SQL (a string on SQLite) as a datetime."""
    if isinstance(v, str):
        try:
            return datetime.fromisoformat(v)
        except ValueError:
            return None
    return v


def check_formb_no_form_a(ctx):
    return [finding(None, "enrollment", r["enrollment_id"] or f"birth#{r['id']}", "Form B with no matching Form A",
                    f"Form B {r['enrollment_id']} points to screening {r['screening_id']}, which does not exist.",
                    {"screening": r["screening_id"]}, ctx["now"])
            for r in ctx["formb"] if r["screening_id"] and r["site_name"] is None]


def check_formA_duplicate_identifier(ctx):
    from identifier_duplicates import normalize_identifier
    groups = defaultdict(list)
    for p in ctx["pii"]:
        for label, raw in (("CR number", p.maternal_uid), ("Hospital number", p.hospital_admission_number)):
            v = normalize_identifier(raw)
            if v:
                groups[(p.site_name, label, v)].append(p.screening_id)
    out = []
    for (site, label, _), sids in groups.items():
        if len(sids) > 1:
            for sid in sids:
                others = sorted(x for x in sids if x != sid)
                out.append(finding(site, "screening", sid, f"Same {label} on another Form A",
                                   f"Form A {sid} shares its {label} with {', '.join(others)} at {site}.",
                                   {"label": label, "others": others}, ctx["now"]))
    return out


def _edit_distance(a: str, b: str) -> int:
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        cur = [i]
        for j, cb in enumerate(b, 1):
            cur.append(min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (ca != cb)))
        prev = cur
    return prev[-1]


def check_formA_possible_same_woman(ctx):
    """Two Form A at one site whose CR numbers differ by 1-2 characters (a
    typo or an extra digit), with names that match and GAs that fit the dates:
    probably the same woman screened twice (PI 2026-10-17, after one woman got
    three Form A from three slightly different CRs). Exact CR matches are
    FORMA_DUPLICATE_ID's job."""
    from ga_log_status import names_differ
    from identifier_duplicates import normalize_identifier
    by_site = defaultdict(list)
    for p in ctx["pii"]:
        cr = normalize_identifier(p.maternal_uid)
        name = " ".join(x for x in (p.mother_first_name, p.mother_surname) if x)
        if cr and name:
            by_site[p.site_name].append((p.screening_id, cr, name))
    ga = ctx["screening_ga"]
    pairs = defaultdict(set)
    for site, rows in by_site.items():
        for i, (sa, ca, na) in enumerate(rows):
            for sb, cb, nb in rows[i + 1:]:
                if ca == cb or abs(len(ca) - len(cb)) > 2 or _edit_distance(ca, cb) > 2:
                    continue
                if names_differ(na, nb):
                    continue
                (ga_a, da), (ga_b, db_) = ga.get(sa, (None, None)), ga.get(sb, (None, None))
                if None not in (ga_a, ga_b, da, db_) and abs(ga_a + (db_ - da).days - ga_b) > 14:
                    continue
                pairs[(site, sa)].add(sb)
                pairs[(site, sb)].add(sa)
    return [finding(site, "screening", sid, "Possibly the same woman on another Form A",
                    f"Form A {sid} and {', '.join(sorted(others))} at {site}: CR numbers differ by one or two "
                    "characters, names match and the GA fits. Keep one Form A; correct or delete the other.",
                    {"others": sorted(others)}, ctx["now"])
            for (site, sid), others in sorted(pairs.items())]


def _first_sheet(dob, tob):
    from sheet_day import first_sheet_date
    return first_sheet_date(dob, tob)


def check_day1_date_mismatch(ctx):
    return [finding(ctx["site_of_eid"].get(r[0]), "enrollment", r[0], "Form E Day 1 date differs from birth date",
                    f"{r[0]}: Form E Day 1 date {r[1]} vs first flow sheet {_first_sheet(r[2], r[3])} "
                    f"(Form B date of birth {r[2]}); helper days will shift.",
                    {"day1": str(r[1]), "dob": str(r[2])}, ctx["now"])
            for r in ctx["day1_mismatch"]]


# ----------------------------------------------------------------- timeliness
def _incomplete(form_label, table, offset_days=0):
    def fn(ctx):
        done = ctx["complete"].get(table, set())
        out = []
        for r in ctx["formb"]:
            if r["randomised"] is not True or not r["date_of_birth"] or not r["enrollment_id"]:
                continue
            if r["enrollment_id"] in done:
                continue
            due = r["date_of_birth"] + timedelta(days=offset_days)
            out.append(finding(r["site_name"], "enrollment", r["enrollment_id"], f"{form_label} not complete",
                               f"{r['enrollment_id']}: {form_label} not complete; due from "
                               f"{'birth' if not offset_days else 'end of day 1 of life'} ({due}).",
                               {"form": table}, due))
        return out
    return fn


def check_entries_after_stay_end(ctx):
    return [finding(ctx["site_of_eid"].get(r["enrollment_id"]), "enrollment", r["enrollment_id"],
                    "Daily log entries after the end of stay",
                    f"{r['enrollment_id']}: stay ended {r['end']}; entries in " + "; ".join(r["items"]) + ".",
                    {"end": r["end"], "items": r["items"]}, ctx["now"])
            for r in ctx["after_stay"]]


def check_randomised_in_error(ctx):
    """Blender activated for a baby who did not need PPV (randomised_in_error.py):
    the site PI confirms ("Confirm correct"), the Global PI signs off. Resolves
    by itself if the site PI or Global PI reclassifies the baby (PPV Yes)."""
    out = []
    for r in ctx["formb"]:
        if not (r.get("blender_activated") is True and r.get("required_resuscitation") is False):
            continue
        reason = r.get("blender_activation_reason") or "not recorded"
        if reason == "Other" and r.get("blender_activation_reason_other"):
            reason = f"Other: {r['blender_activation_reason_other']}"
        at = r.get("blender_activation_time")
        out.append(finding(
            r["site_name"], "enrollment", r["enrollment_id"], "Randomised in error: site PI to confirm",
            f"{r['enrollment_id']} (screening {r['screening_id']}): the PORTAL blender was activated "
            f"({at.strftime('%H:%M') if at else 'time not recorded'}) but Form B says PPV was not required. "
            f"Reason: {reason}. Confirm the baby did not need PPV at activation, judged blind to the arm; "
            "if the baby did need PPV, change Form B (PPV required = Yes) instead. Report as a protocol "
            "deviation to the IEC and the DSMB.",
            {"eid": r["enrollment_id"], "reason": r.get("blender_activation_reason")}, ctx["now"]))
    return out


# ----------------------------------------------------------------- value ranges
def _urine_day_weight(ctx, r):
    import value_ranges as vr
    dms = None
    if r["date_of_birth"]:
        as_of = (r["date_of_birth"] + timedelta(days=int(r["nicu_day"]) - 1)).isoformat()
        dms = vr.dms_weight_on(ctx["dms_weights"].get(r["enrollment_id"], []), as_of)
    return vr.effective_weight_kg(r["birth_weight"], dms)


def check_urine_out_of_range(ctx):
    """Helper 5 urine window above 6 or below 0.5 ml/kg/hr (value_ranges.py).
    One query per window; facts carry the ml, so a later weight does not
    reopen a value the site confirmed."""
    import value_ranges as vr
    out = []
    for r in ctx["urine_days"]:
        kg = _urine_day_weight(ctx, r)
        for f in vr.flags(r, kg):
            word = {"impossible": "impossible", "high": "high", "low": "low"}[f["level"]]
            out.append(finding(
                r["site_name"], "helper5_day", f"{r['enrollment_id']}/D{r['nicu_day']}/{f['label']}",
                f"Urine output {word}: Helper 4 day {r['nicu_day']} {f['label']}",
                f"{r['enrollment_id']} day {r['nicu_day']}, {f['label']}: {vr.fmt(f['ml'])} ml = "
                f"{vr.fmt(f['rate'])} ml/kg/hr (weight {vr.fmt(kg)} kg). Expected {vr.fmt(vr.URINE_LOW_BELOW)}"
                f"-{vr.fmt(vr.URINE_HIGH_ABOVE)} ml/kg/hr. Check the bedside chart: correct the ml, or confirm "
                "the value is right.",
                {"ml": f["ml"], "level": f["level"]}, ctx["now"]))
    return out


def check_urine_window_missing(ctx):
    """Helper 5 day saved with a urine window blank and no status, once the
    day is over (+24 h). One query per baby, listing the days."""
    import value_ranges as vr
    by_eid = defaultdict(list)
    for r in ctx["urine_days"]:
        if not r["date_of_birth"] or not r["nicu_day"]:
            continue
        over = vr.day_over(r["date_of_birth"], r["nicu_day"], ctx["now"])
        if not over:
            continue
        gaps = [label for field, label, _h in vr.URINE_WINDOWS
                if r.get(field) is None and not r.get(f"{field}_status")]
        if gaps:
            by_eid[r["enrollment_id"]].append((r["nicu_day"], gaps, over, r["site_name"]))
    out = []
    for eid, days in by_eid.items():
        days.sort()
        text_days = "; ".join(f"day {d} ({'all' if len(g) == 3 else ', '.join(g)})" for d, g, _o, _s in days)
        out.append(finding(
            days[0][3], "enrollment", eid, "Urine output windows blank (Helper 4)",
            f"{eid}: urine output not entered for {text_days}. Enter the ml from the bedside chart, or tick "
            "\"Not Recorded / Not Done\".",
            {"missing": [[d, g] for d, g, _o, _s in days]}, days[0][2]))
    return out


# ----------------------------------------------------------- range_rules.py
def _where(r):
    if r.get("nicu_day") is not None:
        return f"day {r['nicu_day']}"
    if r.get("record_date"):
        return str(r["record_date"])[:10]
    return ""


def check_value_out_of_range(ctx):
    """Typed numbers outside the PI's confirm range (range_rules.RULES).
    One query per baby, field and record (DMS / readings: per day, listing
    the times). Facts carry the values only."""
    import range_rules as rr
    from value_ranges import fmt
    out = []
    for rule in rr.RULES:
        if not rule.query:
            continue
        for r in ctx["ranged_rows"].get(rule.table, []):
            eid = r["enrollment_id"]
            kg = ctx["weight_kg"].get(eid) if rule.kind == "per_kg" else None
            bad = [(d, t, v, rr.level(rule, v)) for d, t, v in rr.values_of(rule, r.get(rule.attr), kg)]
            bad = [b for b in bad if b[3]]
            if rule.key == "h_discharge_weight" and (r.get("outcome") or "").strip() == "Died":
                # PI 2026-12-17: a baby who died may weigh under 1000 g; only
                # below 300 g is queried here (DISCHARGE_WEIGHT_VS_DMS does the rest)
                bad = [b for b in bad if b[3] == "impossible"]
            if not bad:
                continue
            by_day = defaultdict(list)
            for d, t, v, lv in bad:
                by_day[(d or _where(r))].append((t, v, lv))
            for day, items in by_day.items():
                worst = "impossible" if any(i[2] == "impossible" for i in items) else items[0][2]
                unit = f" {rule.unit}" if rule.unit else ""
                vals = ", ".join(f"{fmt(v)}{unit}" + (f" at {t}" if t else "") for t, v, _l in items)
                where = f" {day}" if day else ""
                out.append(finding(
                    r["site_name"], "range", f"{eid}/{rule.key}" + (f"/{day}" if day else ""),
                    f"{rule.label} {'not possible' if worst == 'impossible' else worst}: {rule.form}{where}",
                    f"{eid} {rule.form}{where}: {rule.label} {vals}. Expected {rr.expected(rule)}{unit}. Check the "
                    "chart: correct the value, or confirm it is right.",
                    {"values": [[t, v] for t, v, _l in items]}, ctx["now"]))
    return out


def check_discharge_weight_vs_dms(ctx):
    """Form H discharge weight vs the last DMS weight (discharge_weight_check.py,
    PI 2026-12-17): more than 5% (died: 20%) from a DMS weight at most 3 days old."""
    from discharge_weight_check import compare
    out = []
    for r in ctx["ranged_rows"].get("neonatal_morbidities", []):
        w, dd = r.get("discharge_weight"), r.get("discharge_date")
        if w is None or not dd:
            continue
        cut = str(dd)[:10]
        last = None
        for d, t, kg in ctx["dms_weights"].get(r["enrollment_id"], []):
            if d <= cut and (last is None or (d, t) > (last[0], last[1])):
                last = (d, t, kg)
        m = compare(r.get("outcome"), w, dd, last[2] if last else None, last[0] if last else None)
        if not m or m["level"] != "flag":
            continue
        out.append(finding(r["site_name"], "enrollment", r["enrollment_id"],
                           "Form H discharge weight differs from the last DMS weight",
                           f"{r['enrollment_id']} Form H ({r.get('outcome') or 'outcome blank'}): {m['message'].replace(' a data query will ask the site to confirm.', ' correct whichever is wrong, or confirm it is right.')}",
                           {"weight": float(w), "dms_g": m["dms_g"], "dms_date": m["dms_date"]}, ctx["now"]))
    return out


def check_stay_days(ctx):
    """Form H: days on support longer than the stay."""
    out = []
    for r in ctx["ranged_rows"].get("neonatal_morbidities", []):
        los = r.get("total_los_days")
        if not los:   # stay not finished (0 or blank)
            continue
        over = [f"{lab} {r[c]:g}" for c, lab in (("vent_days", "ventilation"), ("cpap_days", "CPAP"),
                                                  ("oxygen_days", "oxygen"), ("pn_days", "PN"))
                if r.get(c) is not None and r[c] > los]
        if over:
            out.append(finding(r["site_name"], "enrollment", r["enrollment_id"], "Form H: support days longer than the stay",
                               f"{r['enrollment_id']}: length of stay {los} days but " + ", ".join(over) + " days.",
                               {"los": los, "over": over}, ctx["now"]))
    return out


def check_discharge_weight(ctx):
    """Form H discharge weight below birth weight after more than 21 days."""
    out = []
    for r in ctx["ranged_rows"].get("neonatal_morbidities", []):
        dw, los = r.get("discharge_weight"), r.get("total_los_days")
        bw = (ctx["weight_kg"].get(r["enrollment_id"]) or 0) * 1000
        if dw and bw and los and los > 21 and dw < bw:
            out.append(finding(r["site_name"], "enrollment", r["enrollment_id"], "Form H: discharge weight below birth weight",
                               f"{r['enrollment_id']}: discharge weight {dw:g} g after {los} days, birth weight {bw:g} g.",
                               {"dw": dw, "bw": bw}, ctx["now"]))
    return out


def check_dms_bp_order(ctx):
    """DMS 5.1.A: diastolic not below systolic, or mean outside them. Per baby and day."""
    import range_rules as rr
    out = []
    for r in ctx["ranged_rows"].get("minimal_monitoring_day_logs", []):
        parsed = rr._json(r.get("entries_json"))
        rows = parsed.get("cv_a") if isinstance(parsed, dict) else None
        bad = []
        for e in rows if isinstance(rows, list) else []:
            if not isinstance(e, dict):
                continue
            s_, d_, m_ = (rr._num(e.get(k)) for k in ("sbp", "dbp", "map_value"))
            if s_ is not None and d_ is not None and d_ >= s_:
                bad.append(f"{e.get('time') or '?'} {d_:g} not below {s_:g}")
            elif s_ is not None and d_ is not None and m_ is not None and not (d_ <= m_ <= s_):
                bad.append(f"{e.get('time') or '?'} mean {m_:g} outside {d_:g}-{s_:g}")
        if bad:
            day = str(r.get("record_date"))[:10]
            out.append(finding(r["site_name"], "range", f"{r['enrollment_id']}/bp_order/{day}",
                               f"DMS blood pressure readings do not fit: {day}",
                               f"{r['enrollment_id']} DMS {day}: " + "; ".join(bad) + " (mmHg). Check the readings.",
                               {"bad": bad}, ctx["now"]))
    return out


def check_dms_weight_jump(ctx):
    """DMS 5.7.A: weight changes more than 10% from the previous weight. Per baby."""
    import range_rules as rr
    weights = defaultdict(list)
    site = {}
    for r in ctx["ranged_rows"].get("minimal_monitoring_day_logs", []):
        site[r["enrollment_id"]] = r["site_name"]
        for d, t, v in rr.dms_values(r.get("entries_json"), "growth_a", "weight_g"):
            weights[r["enrollment_id"]].append((d or str(r.get("record_date"))[:10], t, v))
    out = []
    for eid, ws in weights.items():
        ws.sort()
        jumps = [f"{p[0]} {p[2]:g} g to {c[0]} {c[1]} {c[2]:g} g" for p, c in zip(ws, ws[1:])
                 if p[2] > 0 and abs(c[2] - p[2]) / p[2] > 0.10]
        if jumps:
            out.append(finding(site[eid], "enrollment", eid, "DMS weight changes more than 10%",
                               f"{eid}: weight changed more than 10% from the previous weight: " + "; ".join(jumps)
                               + ". Check the weights (grams).", {"jumps": jumps}, ctx["now"]))
    return out


def check_form_h_outcome_no_date(ctx):
    """Form H has an outcome but no discharge date / date of death (PI
    2026-11-24, 01-B-003: "Discharged" ticked while still in the NICU)."""
    out = []
    for r in ctx["formh_no_date"]:
        seen = []
        if r["last_dms"]:
            seen.append(f"DMS to {str(r['last_dms'])[:10]}")
        if r["last_h5"]:
            seen.append(f"Helper 4 to day {r['last_h5']}")
        still = f" Daily logs continue ({', '.join(seen)})." if seen else ""
        out.append(finding(ctx["site_of_eid"].get(r["enrollment_id"]), "enrollment", r["enrollment_id"],
                           "Form H outcome without a date",
                           f"{r['enrollment_id']}: Form H outcome is \"{r['outcome']}\" but there is no "
                           f"{'date of death' if r['outcome'] == 'Died' else 'discharge date'}.{still} If the baby "
                           "is still admitted, clear the outcome (H12.4 Clear outcome); otherwise enter the date.",
                           {"outcome": r["outcome"]}, None))
    return out


# ----------------------------------------------------------------- follow-up calendar
def _fmt_d(d) -> str:
    return d.strftime("%d %b %Y")


def check_followup_not_booked(ctx):
    """Form H says the baby left alive but a Form I checkpoint still to come
    has no booked date and no reason (followup_booking.py; the tablet has no
    calendar yet). Resolves once booked, or when the window closes (M5)."""
    out = []
    for c in ctx["followup_cal"]:
        miss = [r for r in c["rows"] if r["state"] == "bookable" and r["problem"] == "not booked"
                and r["latest"] >= ctx["today"]]
        if miss:
            wks = ", ".join(f"{r['checkpoint']} wk ({_fmt_d(r['earliest'])} – {_fmt_d(r['latest'])})" for r in miss)
            out.append(finding(c["site"], "enrollment", c["enrollment_id"], "Next follow-up date not booked",
                               f"{c['enrollment_id']}: {c['outcome']} {_fmt_d(c['left_on'])}; no date booked for "
                               f"the next follow-up, {wks}. Book it on Form H12 – Hospital Course (follow-up "
                               "calendar H12.6), or record why it could not be booked. Only the next check-up "
                               "needs a date: 36 wk at discharge, 40 wk at the 36 wk assessment, 44 wk at the "
                               "40 wk assessment.",
                               {"checkpoints": [r["checkpoint"] for r in miss]}, c["left_on"]))
    return out


def check_followup_booked_missed(ctx):
    """A booked follow-up date has passed with nothing on Form I."""
    out = []
    for c in ctx["followup_cal"]:
        for r in c["rows"]:
            d = r["booked_date"]
            if r["state"] == "bookable" and d and not r["problem"] and ctx["today"] > d:
                out.append(finding(c["site"], "enrollment", f"{c['enrollment_id']}/followup/{r['checkpoint']}",
                                   f"Booked follow-up missed: {r['checkpoint']} wk",
                                   f"{c['enrollment_id']}: {r['checkpoint']} wk follow-up booked for {_fmt_d(d)} "
                                   f"({r['mode']}); nothing on Form I. Window to {_fmt_d(r['window_to'])}. Contact "
                                   "the family, or record the visit or call on Form I.",
                                   {"checkpoint": r["checkpoint"], "booked": d.isoformat()}, d + timedelta(days=1)))
    return out


def check_form_h_source_mismatch(ctx):
    """A Form H answer the nurse saved still differs from the helper or Form F / G.
    One query per field. Gone once the two answers match."""
    from form_h_source_mismatch import findings
    return findings(ctx["db"], ctx["now"], ctx["site_of_eid"])


def check_followup_booking_outside(ctx):
    """A booked date no longer fits (discharge date, birth date or GA corrected)."""
    out = []
    for c in ctx["followup_cal"]:
        for r in c["rows"]:
            if r["state"] == "bookable" and r["problem"] and r["problem"].startswith("booked"):
                out.append(finding(c["site"], "enrollment", f"{c['enrollment_id']}/followup-window/{r['checkpoint']}",
                                   f"Follow-up date outside the window: {r['checkpoint']} wk",
                                   f"{c['enrollment_id']}: {r['checkpoint']} wk {r['problem']} (Form H, Follow-up "
                                   "calendar).", {"checkpoint": r["checkpoint"],
                                                  "booked": r["booked_date"].isoformat()}, ctx["now"]))
    return out


def check_sae_death_grade(ctx):
    """SAE report whose grade or outcome does not fit a death
    (sae_rules.death_grade_problems; gap list 2026-12-11, A1). The form warns
    and saves; this query follows it up. Withdrawn reports are left out."""
    from models import SAEReport
    from sae_rules import death_grade_problems
    out = []
    for r in ctx["db"].query(SAEReport).filter(SAEReport.withdrawn_at.is_(None)).all():
        problems = death_grade_problems(r)
        if not problems or not r.enrollment_id:
            continue
        out.append(finding(r.site or ctx["site_of_eid"].get(r.enrollment_id), "enrollment",
                           f"{r.enrollment_id}/sae/{r.id}", "SAE report: grade or outcome does not fit a death",
                           f"{r.enrollment_id}, SAE report #{r.id} ({r.report_type or 'type not chosen'}, "
                           f"{r.report_date or 'no date'}): " + " ".join(problems),
                           {"report": r.id, "problems": problems}, r.updated_at or r.created_at or ctx["now"]))
    return out


def check_formb_time_conflict(ctx):
    """Form B saved with SpO2 at 5 min above 80% but time to SpO2 > 80% after
    05:00, PPV longer than the total resuscitation time or than 36. Time to
    spontaneous respiratory efforts (PI 2026-12-27), or Deferred clamping
    with the cord clamped under 30 sec after birth (formb_time_checks.py;
    gap list 2026-12-11, B5). The form warns and asks once on Save. Only once
    Form B has been saved with the Save button (explicitly_saved): autosave
    while typing never raises it (user 2026-12-12)."""
    from formb_time_checks import problems
    rows = ctx["db"].execute(text(
        "SELECT b.enrollment_id, b.spo2_5min, b.time_to_spo2_80, b.ppv_duration, b.total_resus_time, "
        "b.placental_transfusion, b.transfusion_method, b.cord_clamp_time, b.time_to_respiration, b.randomised, "
        "s.site_name FROM birth_resuscitation b LEFT JOIN screenings s ON s.screening_id = b.screening_id "
        "WHERE b.enrollment_id IS NOT NULL AND b.explicitly_saved IS TRUE")).mappings()
    out = []
    for r in rows:
        found = problems(r)
        if found:
            eid = r["enrollment_id"]
            out.append(finding(r["site_name"] or ctx["site_of_eid"].get(eid), "enrollment", f"{eid}/formb/times",
                               "Form B: resuscitation times do not fit together", f"{eid}: " + " ".join(found),
                               {"problems": found}, ctx["now"]))
    return out


def check_formb_initial_steps_conflict(ctx):
    """Form B 22. Initial steps saved as Not required although 19. Respiratory
    effort, 20. Muscle tone or 21. HR < 100 shows the baby was not normal at
    birth (formb_time_checks.initial_steps_note; user 2026-12-26). The form
    warns and asks once on Save; only Form B saved with Save. Prospective (PI
    2026-12-27): only Form B first saved on or after INITIAL_STEPS_QUERY_FROM."""
    from formb_time_checks import initial_steps_note
    from initial_steps_not_done import INITIAL_STEPS_QUERY_FROM
    rows = ctx["db"].execute(text(
        "SELECT b.enrollment_id, b.poor_resp_efforts, b.poor_muscle_tone, b.hr_above_100, b.initial_steps, "
        "b.initial_steps_not_done, s.site_name FROM birth_resuscitation b "
        "LEFT JOIN screenings s ON s.screening_id = b.screening_id "
        "WHERE b.enrollment_id IS NOT NULL AND b.explicitly_saved IS TRUE AND b.initial_steps IS FALSE "
        "AND b.created_at >= :since"), {"since": INITIAL_STEPS_QUERY_FROM.isoformat()}).mappings()
    out = []
    for r in rows:
        note = initial_steps_note(r["poor_resp_efforts"], r["poor_muscle_tone"], r["hr_above_100"],
                                  r["initial_steps"], r["initial_steps_not_done"])
        if note:
            eid = r["enrollment_id"]
            out.append(finding(r["site_name"] or ctx["site_of_eid"].get(eid), "enrollment", f"{eid}/formb/initial-steps",
                               "Form B: initial steps Not required for a baby not normal at birth",
                               f"{eid}: {note}", {"note": note}, ctx["now"]))
    return out


def check_formc_indication_conflict(ctx):
    """Form B 18. Indication for delivery lists pPROM / preterm labour / APH /
    placenta previa / PIH / pre-eclampsia but Form C answers it No (or gives
    another type) (formc_indication_check.py; gap list 2026-12-11, B6).
    The form warns and asks once on Save; only Form C saved with Save."""
    from formc_indication_check import conflicts
    rows = ctx["db"].execute(text(
        "SELECT m.enrollment_id, m.pprom, m.preterm_labor, m.aph, m.aph_type, m.hdp, m.hdp_type, "
        "m.placental_abnormality, m.placental_type, b.indication_for_delivery, s.site_name "
        "FROM maternal_details m JOIN birth_resuscitation b ON b.enrollment_id = m.enrollment_id "
        "LEFT JOIN screenings s ON s.screening_id = b.screening_id "
        "WHERE m.explicitly_saved IS TRUE AND b.indication_for_delivery IS NOT NULL")).mappings()
    out = []
    for r in rows:
        found = [t for _, t in conflicts(r["indication_for_delivery"], dict(r))]
        if found:
            eid = r["enrollment_id"]
            out.append(finding(r["site_name"] or ctx["site_of_eid"].get(eid), "enrollment", f"{eid}/formc/indication",
                               "Form C: reason for delivery does not match Form B", f"{eid}: " + " ".join(found),
                               {"problems": found}, ctx["now"]))
    return out


def check_death_not_carried(ctx):
    """A death / discharge from the Daily Monitoring Sheet (Form H) or Helper 4
    not carried into Helper 4, the hospital course, Form I, Form K or the SAE
    report (death_carry.py; gap list 2026-12-11, A2). One query per form."""
    from death_carry import all_problems
    return [finding(ctx["site_of_eid"].get(p["enrollment_id"]), "enrollment",
                    f"{p['enrollment_id']}/death/{p['key']}", p["title"], f"{p['enrollment_id']}: {p['detail']}",
                    {"key": p["key"], "death_date": p["death_date"], "detail": p["detail"]}, ctx["now"])
            for p in all_problems(ctx["db"])]


def check_missed_ae_in_logs(ctx):
    """Abnormal values in the daily logs (sodium, potassium, glucose,
    temperature, extravasation) with no AE on the AE form (spurious_ae.py,
    PI 2026-12-14). Not raised for a single isolated value (the Spurious AE
    check lists those as possibly spurious), a term marked Not an AE, or a
    row the site has decided on. Raised 72 h after the last abnormal value,
    so the site has time to enter the AE. Trial babies only."""
    import spurious_ae
    from models import BirthResuscitation, Screening
    from trial_dates import trial_start
    db = ctx["db"]
    babies = [(site, eid) for eid, site in
              db.query(BirthResuscitation.enrollment_id, Screening.site_name)
              .join(Screening, Screening.screening_id == BirthResuscitation.screening_id)
              .filter(BirthResuscitation.randomised.is_(True), Screening.is_deleted.isnot(True),
                      BirthResuscitation.enrollment_id.isnot(None),
                      BirthResuscitation.date_of_birth >= trial_start()).all()]
    babies = [(site, eid) for site, eid in babies if ENROLLMENT_RE.match(eid.strip())]   # not NR-...
    lines = spurious_ae.collect(db, babies, set(spurious_ae.TERMS))
    out = []
    for f in spurious_ae.missed_ae_findings(lines):
        term = f["term"].split(" (")[0]
        n = f["n"]
        detail = (f"{f['enrollment_id']}: {term}: {n} abnormal value{'s' if n != 1 else ''} in the logs "
                  f"({f['values']}), {f['first']}" + (f" to {f['last']}" if f["last"] != f["first"] else "")
                  + ", and no matching AE on the AE form. Add the AE, or mark it Not an AE on the AE form, or "
                  "record a decision in Reports > Spurious AE check.")
        due = datetime.combine(f["last_day"], datetime.max.time()) if f["last_day"] else ctx["now"]
        out.append(finding(f["site"], "enrollment", f"{f['enrollment_id']}/missed_ae/{f['key']}",
                           f"Possible missed AE: {term}", detail,
                           {"term": f["term"], "values": f["values"], "isolated": f["isolated"],
                            "signs": f["signs"]}, due))
    return out


CHECKS = [
    Check("GA_ELIGIBLE_NO_FORM_A", "Gestation Log", "Eligible woman, still pregnant, with no Form A", check_ga_eligible_no_form_a),
    Check("GA_NOW_ELIGIBLE", "Gestation Log", "Logged before 25 weeks, now in the window, no Form A", check_ga_now_eligible),
    Check("GA_CR_MISMATCH", "Gestation Log", "CR number matches a birth whose GA or name does not fit", check_ga_cr_mismatch, second_signoff=True),
    Check("GA_DELIVERY_NOT_LOGGED", "Gestation Log", "No birth found by 42 weeks", check_ga_delivery_not_logged),
    Check("BIRTH_PRETERM_NO_FORM_A", "Log of All Births", "Preterm birth with no Form A and no reason not approached", check_birth_preterm_no_form_a),
    Check("BIRTH_ENROLLED_NOT_LOGGED", "Log of All Births", "Enrolled baby with no Log of All Births entry",
          check_birth_enrolled_not_logged),
    Check("BIRTH_GA_MISMATCH", "Log of All Births", "Gestation at birth does not agree with the Gestation Log check",
          check_birth_ga_mismatch),
    Check("BIRTH_POSSIBLE_MATCH", "Log of All Births", "Birth may belong to a Form A with a different CR", check_birth_possible_match, second_signoff=True),
    Check("FORMB_BAD_ENROLLMENT_ID", "Identity", "Form B enrollment ID incomplete or malformed", check_formb_bad_enrollment_id, second_signoff=True),
    Check("FORMB_NR_RANDOMISED", "Identity", "Form B marked randomised but has a not-randomised (NR-) ID", check_formb_nr_randomised, second_signoff=True),
    Check("FORMB_SPLIT_BABY", "Identity", "One Form A with two Form B for the same baby", check_formb_split_baby, second_signoff=True),
    Check("FORMB_NO_FORM_A", "Identity", "Form B pointing to a Form A that does not exist", check_formb_no_form_a, second_signoff=True),
    Check("FORMA_DUPLICATE_ID", "Identity", "Same CR or hospital number on two Form A", check_formA_duplicate_identifier, second_signoff=True),
    Check("FORMA_POSSIBLE_SAME_WOMAN", "Identity", "Two Form A with nearly the same CR, matching name and GA", check_formA_possible_same_woman, second_signoff=True),
    Check("RANDOMISED_IN_ERROR", "Consent / eligibility", "Blender activated for a baby who did not need PPV",
          check_randomised_in_error, second_signoff=True),
    Check("EXCLUSION_AFTER_CONSENT", "Consent / eligibility", "Form A exclusion criterion recorded after consent was taken",
          check_exclusion_after_consent),
    Check("STILLBIRTH_FORMS_DISAGREE", "Consent / eligibility", "Stillbirth: Form A pregnancy outcome and Form B disagree",
          check_stillbirth_forms_disagree),
    Check("EXCLUSION_AFTER_RANDOMISATION", "Consent / eligibility",
          "Form A exclusion recorded after consent for a randomised baby (found ineligible after randomisation)",
          check_exclusion_after_randomisation, second_signoff=True),
    Check("FORMB_NOT_ELIGIBLE", "Consent / eligibility", "Form B saved for a screening that is not Eligible", check_formb_not_eligible, second_signoff=True),
    Check("DAY1_DATE_MISMATCH", "Clinical consistency", "Form E Day 1 date differs from Form B date of birth", check_day1_date_mismatch),
    Check("URINE_OUT_OF_RANGE", "Plausible values", "Urine output above 6 or below 0.5 ml/kg/hr", check_urine_out_of_range),
    Check("URINE_WINDOW_MISSING", "Plausible values", "Urine output window left blank (no status)", check_urine_window_missing),
    Check("VALUE_OUT_OF_RANGE", "Plausible values", "Typed number outside the approved range", check_value_out_of_range),
    Check("STAY_DAYS_OVER_LOS", "Plausible values", "Form H support days longer than the stay", check_stay_days),
    Check("DISCHARGE_WEIGHT_LOW", "Plausible values", "Form H discharge weight below birth weight after 21 days", check_discharge_weight),
    Check("DMS_BP_ORDER", "Plausible values", "DMS diastolic not below systolic, or mean outside them", check_dms_bp_order),
    Check("DMS_WEIGHT_JUMP", "Plausible values", "DMS weight change over 10% from the previous weight", check_dms_weight_jump),
    Check("FORM_H_SOURCE_MISMATCH", "Form H",
          "Saved Form H answer differs from the helper or Form F / Form G", check_form_h_source_mismatch),
    Check("FORM_H_OUTCOME_NO_DATE", "Clinical consistency", "Form H outcome entered without a discharge date",
          check_form_h_outcome_no_date),
    Check("FOLLOWUP_NOT_BOOKED", "Follow-up", "Baby left alive with a Form I checkpoint not booked",
          check_followup_not_booked, raise_after=timedelta(hours=24)),
    Check("FOLLOWUP_BOOKED_MISSED", "Follow-up", "Booked follow-up date passed with nothing on Form I",
          check_followup_booked_missed),
    Check("FOLLOWUP_BOOKING_OUTSIDE_WINDOW", "Follow-up", "Booked follow-up date outside the checkpoint window",
          check_followup_booking_outside),
    Check("SAE_DEATH_GRADE_OUTCOME", "Safety", "SAE report: a death not Grade 5 or not Fatal, or Grade 5 without a death",
          check_sae_death_grade),
    Check("FORMC_INDICATION_CONFLICT", "Clinical consistency", "Form C pPROM / preterm labour / APH is No while Form B lists it as the indication for delivery", check_formc_indication_conflict),
    Check("FORMB_INITIAL_STEPS_CONFLICT", "Clinical consistency", "Form B: 22. Initial steps Not required although 19, 20 or 21 is not normal", check_formb_initial_steps_conflict),
    Check("FORMB_TIME_CONFLICT", "Clinical consistency", "Form B: SpO2 at 5 min vs time to SpO2 > 80%, PPV longer than the total resuscitation time or not shorter than the time to spontaneous efforts, total time less than the time to spontaneous efforts, cord clamped at the time of birth, or Deferred clamping under 30 sec", check_formb_time_conflict),
    Check("DEATH_NOT_CARRIED", "Safety", "Death or discharge from the daily sheet not carried into Helper 4, Form H, I, K or the SAE report",
          check_death_not_carried),
    Check("LOG_AFTER_STAY_END", "Clinical consistency", "DMS or Helper entries after death or discharge", check_entries_after_stay_end),
    Check("DISCHARGE_WEIGHT_VS_DMS", "Clinical consistency",
          "Form H discharge weight more than 5% (death: 20%) from the last DMS weight", check_discharge_weight_vs_dms),
    Check("MISSED_AE_IN_LOGS", "Safety", "Abnormal values in the daily logs with no AE reported",
          check_missed_ae_in_logs, raise_after=AMBER_AFTER),
    Check("FORM_C_INCOMPLETE", "Form timeliness", "Form C (maternal details) not complete", _incomplete("Form C", "maternal_details"), raise_after=AMBER_AFTER),
    Check("FORM_D_INCOMPLETE", "Form timeliness", "Form D (postnatal day 1) not complete", _incomplete("Form D", "postnatal_day1", 1), raise_after=AMBER_AFTER),
    Check("FORM_E_INCOMPLETE", "Form timeliness", "Form E (NICU admission) not complete", _incomplete("Form E", "nicu_admission"), raise_after=AMBER_AFTER),
]
CHECKS_BY_ID = {c.check_id: c for c in CHECKS}


def _day(v) -> Optional[date]:
    return date.fromisoformat(str(v)[:10]) if v else None


def _entries_after_stay(db) -> list:
    """Babies with a saved DMS or Helper entry after the end of stay
    (stay_end.py), or a DMS reading timed after the time of death."""
    from stay_end import end_of_stay, entries_after_death
    deaths = defaultdict(list)
    for eid, day in db.execute(text("SELECT enrollment_id, nicu_day FROM metab_renal_vasc_eye_day_logs "
                                    "WHERE survived_the_day IS FALSE AND nicu_day IS NOT NULL")):
        deaths[eid].append(day)
    forms = {r[0]: r for r in db.execute(text(
        "SELECT enrollment_id, discharge_date, outcome, death_time FROM neonatal_morbidities ORDER BY id"))}
    out = []
    from sheet_day import first_sheet_date
    for eid, dob, tob in db.execute(text("SELECT enrollment_id, date_of_birth, time_of_birth FROM birth_resuscitation "
                                         "WHERE enrollment_id IS NOT NULL")):
        h = forms.get(eid)
        # Helper days count from the first flow sheet (PI 2026-11-30)
        end = end_of_stay(first_sheet_date(_day(dob), tob), _day(h[1]) if h else None, h[2] if h else None,
                          deaths.get(eid, []),
                          h[3] if h else None)
        if not end or end["day"] is None:
            continue
        items = []
        for label, table in (("Helper 2", "resp_cv_neuro_day_logs"), ("Helper 3", "infect_gi_hema_day_logs"),
                             ("Helper 4", "metab_renal_vasc_eye_day_logs")):
            days = [r[0] for r in db.execute(text(f"SELECT nicu_day FROM {table} WHERE enrollment_id = :e "
                                                  "AND nicu_day > :d ORDER BY nicu_day"),
                                             {"e": eid, "d": end["day"]})]
            if days:
                items.append(f"{label} Day {', '.join(str(d) for d in days)}")
        for sheet, raw in db.execute(text("SELECT record_date, entries_json FROM minimal_monitoring_day_logs "
                                          "WHERE enrollment_id = :e"), {"e": eid}):
            if str(sheet) > end["date"].isoformat():
                items.append(f"DMS {sheet}")
            late = entries_after_death(end, sheet, raw)
            if late:
                items.append(f"DMS {sheet} after the time of death ({len(late)})")
        if items:
            out.append({"enrollment_id": eid, "end": end["date"].isoformat(), "items": items})
    return out


def _urine_days(db) -> list:
    """Helper 5 days of live babies with the urine windows, birth weight and site."""
    return [dict(r) for r in db.execute(text("""
        SELECT m.enrollment_id, m.nicu_day, b.birth_weight, b.date_of_birth, s.site_name,
               m.urine_output_8am_2pm, m.urine_output_8am_2pm_status,
               m.urine_output_2pm_8pm, m.urine_output_2pm_8pm_status,
               m.urine_output_8pm_8am, m.urine_output_8pm_8am_status
        FROM metab_renal_vasc_eye_day_logs m
        JOIN birth_resuscitation b ON b.enrollment_id = m.enrollment_id
        JOIN screenings s ON s.screening_id = b.screening_id
        WHERE s.is_deleted IS NOT TRUE AND m.nicu_day IS NOT NULL
    """)).mappings()]


def _dms_weights(db) -> dict:
    import value_ranges as vr
    rows = defaultdict(list)
    for eid, d, raw in db.execute(text("SELECT enrollment_id, record_date, entries_json "
                                       "FROM minimal_monitoring_day_logs")):
        rows[eid].append((d, raw))
    return {eid: vr.dms_weights(r) for eid, r in rows.items()}

def _ranged_rows(db) -> dict:
    """Rows of every table with range rules, with enrollment id, site and
    (helpers) day; live babies only."""
    import range_rules as rr
    extra = {"neonatal_morbidities": ["vent_days", "cpap_days", "oxygen_days", "pn_days", "outcome", "discharge_date"],
             "minimal_monitoring_day_logs": ["record_date"]}
    out = {}
    for table, rules in rr.BY_TABLE.items():
        cols = sorted({r.column for r in rules if r.kind != "dms"} | set(extra.get(table, [])))
        if table == "minimal_monitoring_day_logs":
            cols = sorted(set(cols) | {"entries_json"})
        if table.endswith("_day_logs") and table != "minimal_monitoring_day_logs":
            cols.append("nicu_day")
        sel = ", ".join(f"t.{c}" for c in cols)
        out[table] = [dict(r) for r in db.execute(text(f"""
            SELECT t.enrollment_id, s.site_name, {sel}
            FROM {table} t
            JOIN birth_resuscitation b ON b.enrollment_id = t.enrollment_id
            JOIN screenings s ON s.screening_id = b.screening_id
            WHERE s.is_deleted IS NOT TRUE
        """)).mappings()]
    return out


def formb_w(db) -> list:
    return [dict(r) for r in db.execute(text(
        "SELECT enrollment_id, birth_weight FROM birth_resuscitation WHERE birth_weight > 0")).mappings()]

def _context(db, now: datetime, today: date) -> dict:
    from birth_log_matching import refresh_birth_log_matches
    from models import BirthLogEntry, DataQuery, ParticipantPII, Screening
    from trial_dates import is_pre_trial

    refresh_birth_log_matches(db)
    formb = [dict(r) for r in db.execute(text("""
        SELECT b.id, b.enrollment_id, b.screening_id, b.date_of_birth, b.randomised, b.baby_number,
               b.blender_activated, b.required_resuscitation, b.blender_activation_reason,
               b.blender_activation_reason_other, b.blender_activation_time,
               s.consent_given, s.screening_status, s.site_name, s.exclusion_present
        FROM birth_resuscitation b LEFT JOIN screenings s ON s.screening_id = b.screening_id
    """)).mappings()]
    complete = {}
    for table in ("maternal_details", "postnatal_day1", "nicu_admission"):
        complete[table] = {r[0] for r in db.execute(text(
            f"SELECT DISTINCT enrollment_id FROM {table} WHERE is_complete IS TRUE"))}
    live_screens = db.query(Screening.screening_id, Screening.gestation_weeks, Screening.gestation_days,
                            Screening.screening_datetime).filter(Screening.is_deleted.isnot(True)).all()
    live_sids = {r[0] for r in live_screens}
    screening_ga = {sid: ((w * 7 + (d or 0)) if w is not None else None, dt.date() if dt else None)
                    for sid, w, d, dt in live_screens}
    from followup_booking import all_calendars
    try:
        followup_cal = all_calendars(db, None, today)
    except Exception:   # the follow-up checks then find nothing; the rest still run
        logger.exception("follow-up calendars failed")
        followup_cal = []
    return {
        "now": now,
        "today": today,
        "followup_cal": followup_cal,
        "formh_no_date": [dict(r) for r in db.execute(text("""
            SELECT n.enrollment_id, n.outcome,
                   (SELECT max(m.record_date) FROM minimal_monitoring_day_logs m
                     WHERE m.enrollment_id = n.enrollment_id) AS last_dms,
                   (SELECT max(h.nicu_day) FROM metab_renal_vasc_eye_day_logs h
                     WHERE h.enrollment_id = n.enrollment_id) AS last_h5
            FROM neonatal_morbidities n
            WHERE COALESCE(TRIM(n.outcome), '') <> '' AND n.discharge_date IS NULL
              AND n.id = (SELECT max(x.id) FROM neonatal_morbidities x WHERE x.enrollment_id = n.enrollment_id)
        """)).mappings()],
        "ga": _ga_rows(db, today),
        "births": db.query(BirthLogEntry).all(),
        "ga_open_queries": {q.record_key for q in db.query(DataQuery.record_key).filter(
            DataQuery.check_id == "BIRTH_GA_MISMATCH", DataQuery.status.in_(OPEN_STATES))},
        "pre_trial": lambda b: bool(is_pre_trial(b.date_of_birth, b.created_at)),
        "formb": formb,
        "site_of_eid": {r["enrollment_id"]: r["site_name"] for r in formb},
        "pii": [p for p in db.query(ParticipantPII).all() if p.screening_id in live_sids],
        "complete": complete,
        "screening_ga": screening_ga,
        "after_stay": _entries_after_stay(db),
        "urine_days": _urine_days(db),
        "dms_weights": _dms_weights(db),
        "ranged_rows": _ranged_rows(db),
        "weight_kg": {r["enrollment_id"]: (r["birth_weight"] / 1000.0) for r in formb_w(db)},
        # Day 1 date should be the first flow sheet (PI 2026-11-30): the date
        # of birth, or the day before for a birth before 08:00 (sheet_day.py).
        "day1_mismatch": [r for r in db.execute(text("""
            SELECT n.enrollment_id, n.day1_date, b.date_of_birth, b.time_of_birth
            FROM nicu_admission n JOIN birth_resuscitation b ON b.enrollment_id = n.enrollment_id
            WHERE n.day1_date IS NOT NULL AND b.date_of_birth IS NOT NULL
        """)).all() if r[1] != _first_sheet(r[2], r[3])],
        "db": db,
    }


def run_checks(db, now: Optional[datetime] = None, today: Optional[date] = None,
               only: Optional[Iterable[str]] = None) -> dict:
    """Run the catalogue and reconcile data_queries; commits. Returns counts."""
    from clinical_time import clinical_today
    from models import DataQuery

    now = now or datetime.utcnow()
    today = today or clinical_today()
    ctx = _context(db, now, today)  # may commit (birth-log match refresh)
    # One reconcile at a time across workers and the hourly timer: a
    # transaction-level advisory lock, released by the commit below.
    if db.get_bind().dialect.name == "postgresql":
        if not db.execute(text("SELECT pg_try_advisory_xact_lock(:k)"), {"k": RUN_LOCK_KEY}).scalar():
            db.rollback()
            return {"skipped": "another run in progress"}
    counts = defaultdict(int)
    from features import check_enabled
    checks = [c for c in CHECKS if (not only or c.check_id in set(only)) and check_enabled(c.check_id)]
    existing = defaultdict(dict)
    for q in db.query(DataQuery).filter(DataQuery.check_id.in_([c.check_id for c in checks])).all():
        existing[q.check_id][(q.record_type, q.record_key)] = q

    for c in checks:
        try:
            found = c.fn(ctx)
        except Exception:  # one broken check must not stop the others
            logger.exception("data check %s failed", c.check_id)
            counts["failed_checks"] += 1
            continue
        seen = set()
        for f in found:
            if f["due_at"] and now < f["due_at"] + c.raise_after:
                continue  # not yet late enough to raise
            key = (f["record_type"], f["record_key"])
            if key in seen:
                continue  # one query per record per check (e.g. CR and hospital number both shared)
            seen.add(key)
            q = existing[c.check_id].get(key)
            if q is None:
                db.add(DataQuery(check_id=c.check_id, rule_version=c.version, site_name=f["site_name"],
                                 record_type=f["record_type"], record_key=f["record_key"], title=f["title"],
                                 detail=f["detail"], facts=f["facts"], needs_second_signoff=c.second_signoff,
                                 status="open", due_at=f["due_at"] or now, first_seen_at=now, last_seen_at=now))
                counts["opened"] += 1
                continue
            facts_changed = (q.facts or {}) != (f["facts"] or {})
            q.title, q.detail, q.last_seen_at, q.site_name = f["title"], f["detail"], now, f["site_name"]
            q.rule_version, q.needs_second_signoff = c.version, c.second_signoff
            if q.status == "resolved" or (q.status == "confirmed_correct" and facts_changed):
                q.status, q.resolved_at = "open", None
                q.acknowledged_by = q.acknowledged_at = None
                q.confirmed_by = q.confirmed_at = q.confirmed_reason = None
                q.signoff_by = q.signoff_at = None
                q.reopened_count = (q.reopened_count or 0) + 1
                counts["reopened"] += 1
            q.facts = f["facts"]
        for key, q in existing[c.check_id].items():
            if key not in seen and q.status in OPEN_STATES:
                q.status, q.resolved_at = "resolved", now
                counts["resolved"] += 1
    if not only:   # under the run lock, so two workers cannot both send
        try:
            from death_alert import send_alerts
            counts["death_alerts"] = send_alerts(db)
        except Exception:
            logger.exception("death alerts failed")
        try:
            from randomised_in_error import send_alerts as send_in_error_alerts
            counts["randomised_in_error_alerts"] = send_in_error_alerts(db)
        except Exception:
            logger.exception("randomised-in-error alerts failed")
        try:
            from followup_due import send_reminders
            counts["followup_reminders"] = send_reminders(db)
        except Exception:
            logger.exception("follow-up reminders failed")
        try:   # MRI subset at 34 weeks PMA (PI 2026-12-22); its own savepoint, so a failure leaves the checks
            from mri_allocation import allocate as mri_allocate, send_emails as mri_emails
            with db.begin_nested():
                counts["mri_allocated"] = len(mri_allocate(db))
            counts["mri_emails"] = mri_emails(db)
        except Exception:
            logger.exception("MRI allocation failed")
        try:
            from followup_booking import send_emails as send_booking_emails
            for k, v in send_booking_emails(db).items():
                counts[k] = v
        except Exception:
            logger.exception("follow-up booking emails failed")
    db.commit()
    counts["open_total"] = db.query(DataQuery).filter(DataQuery.status.in_(OPEN_STATES)).count()
    return dict(counts)


def colour(q, now: Optional[datetime] = None) -> str:
    """'red' / 'amber' / 'new' by time since due (open states only)."""
    now = now or datetime.utcnow()
    if q.status not in OPEN_STATES or q.due_at is None:
        return ""
    age = now - q.due_at
    return "red" if age >= RED_AFTER else "amber" if age >= AMBER_AFTER else "new"
