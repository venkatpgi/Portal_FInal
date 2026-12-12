"""Spurious AE check (PI 2026-12-12): a baby-wise list that tests each AE
against the daily logs, so an AE that rests on one stray value can be found.

The PI's template (PORTAL_AE_Check_Template.xlsx) gives the layout and part of
the rules: the AE term with its cut-off (sodium below 135, potassium above
6.0, extravasation marked Yes), the reported start and end, the evidence in
the logs (count, values, dates), context (next normal value, days logged,
results awaited) and a flag (Match, start / end date mismatch, extreme value,
unreported AE?). The rest is the PI's request and the user's answers
(2026-12-12):

  * Other cut-offs = AE scale grade 1 (ae_reference.py): sodium 146 or more,
    glucose below 40 or above 150 mg/dL, temperature below 36.5 or above
    37.5 degC.
  * Isolated abnormal value: the AE has one abnormal value, and every value
    of the same measure within 12 h before and 12 h after it is normal (a
    24-hour window). At least one value is needed on each side, else
    "cannot judge". A value with no time recorded cannot be judged either.
    For a Yes / No daily item (extravasation) the window is the day before
    and the day after.
  * Associated sign or treatment, the same or the next day: hypoglycaemia
    treated or a clinical seizure (Helper 2) for low glucose; insulin for high
    glucose; insulin or dialysis for high potassium; a clinical seizure for
    low or high sodium. None is captured for temperature or extravasation.
    "Possibly spurious" = isolated and no such sign.
  * Extreme value = AE scale grade 3 or above: sodium below 120 or 161 or
    more, potassium above 8.0, glucose below 20, temperature below 32 or
    above 40. A check for a sample or entry error.
  * The CSV has one row per AE per baby, a column per check and no merged
    cells, so each AE can be filtered. Terms can be picked when the report is
    made.

Readings come from Helper 4 (sodium and potassium readings with their own
date and time, the day's summary when there are none) and the DMS (glucose
and axillary temperature, with time). The Helper 4 daily glucose and
temperature fill in only days with no DMS value; they have no time.

Abnormal values of one term less than SAME_EVENT_DAYS apart are one episode.
An episode belongs to the reported AE of that term whose dates it falls
within (give or take SAME_EVENT_DAYS), else to the nearest reported AE of
that term with no evidence yet within NEAR_DAYS, else it is an unreported AE
(or "marked not an AE" when the term was dismissed on the AE form).

Every reported AE also gets the AE-list date rules (safety_dates.py). Terms
with no rule here ("other reported AEs") get the date rules only.
IDs only, never names; nothing by study arm.
"""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from typing import Callable, Optional

SAME_EVENT_DAYS = 3     # as ae_terms.SAME_EVENT_DAYS
NEAR_DAYS = 14
WINDOW = timedelta(hours=12)
AWAITED = "result awaited"
OTHER = "other"


@dataclass
class Reading:
    day: date
    value: Optional[float]           # None = result awaited
    at: Optional[datetime] = None    # None = no time recorded
    source: str = ""

    @property
    def awaited(self) -> bool:
        return self.value is None


@dataclass(frozen=True)
class Term:
    key: str
    label: str            # sentence case, with the cut-off
    measure: str          # sodium | potassium | glucose | temperature | extravasation
    unit: str
    abnormal: Callable[[float], bool]
    extreme: Optional[Callable[[float], bool]]
    signs: tuple = ()     # keys of signs that count as associated (see SIGN_LABELS)


# Normal = inside this range (both ends included); the isolated-value rule
# needs the neighbouring values normal, not merely "not this AE".
NORMAL = {
    "sodium": (135, 145),
    "potassium": (3.5, 6.0),
    "glucose": (40, 150),
    "temperature": (36.5, 37.5),
}

TERMS = {t.key: t for t in (
    Term("hyponatremia", "Hyponatremia (sodium below 135)", "sodium", "mEq/L",
         lambda v: v < 135, lambda v: v < 120, ("seizure",)),
    Term("hypernatremia", "Hypernatremia (sodium 146 or more)", "sodium", "mEq/L",
         lambda v: v >= 146, lambda v: v >= 161, ("seizure",)),
    Term("hyperkalemia", "Hyperkalemia (potassium above 6.0)", "potassium", "mEq/L",
         lambda v: v > 6.0, lambda v: v > 8.0, ("insulin", "dialysis")),
    Term("hypoglycemia", "Hypoglycaemia (glucose below 40)", "glucose", "mg/dL",
         lambda v: v < 40, lambda v: v < 20, ("hypo_rx", "seizure")),
    Term("hyperglycemia", "Hyperglycaemia (glucose above 150)", "glucose", "mg/dL",
         lambda v: v > 150, None, ("insulin",)),
    Term("hypothermia", "Hypothermia (temperature below 36.5)", "temperature", "°C",
         lambda v: v < 36.5, lambda v: v < 32, ()),
    Term("hyperthermia", "Hyperthermia (temperature above 37.5)", "temperature", "°C",
         lambda v: v > 37.5, lambda v: v > 40, ()),
    Term("extravasation_injury", "Extravasation injury (marked Yes)", "extravasation", "",
         lambda v: v >= 1, None, ()),
)}
TERM_OPTIONS = [{"key": k, "label": t.label} for k, t in TERMS.items()] + \
               [{"key": OTHER, "label": "Other reported AEs (date checks only)"}]
SIGN_LABELS = {
    "seizure": "clinical seizure (Helper 2)",
    "hypo_rx": "hypoglycaemia treated (Helper 4)",
    "insulin": "insulin (Helper 4)",
    "dialysis": "dialysis / CRRT (Helper 4)",
}

COLUMNS = ["Enrollment ID", "Site", "AE term", "Reported start", "Reported end", "Abnormal values (n)",
           "Abnormal values and dates", "First abnormal", "Last abnormal", "Next normal", "Context",
           "Days with a value", "Results awaited", "Start date check", "End date check",
           "Isolated abnormal value (±12 h)", "Associated sign or treatment", "Extreme value", "Date errors",
           "Possibly spurious", "Flags"]
WIDTHS = [7, 4, 11, 6, 6, 4, 14, 6, 6, 8, 9, 5, 4, 10, 10, 12, 9, 6, 12, 5, 12]


# ------------------------------------------------------------------ helpers
def fmt(d) -> str:
    return d.strftime("%d/%m/%Y") if d else ""


def _short(d) -> str:
    return d.strftime("%d/%m") if d else ""


def _num(v) -> Optional[float]:
    try:
        return float(str(v).strip())
    except (TypeError, ValueError):
        return None


def _g(v) -> str:
    return f"{v:g}"


def to_day(v) -> Optional[date]:
    try:
        d = date.fromisoformat(str(v or "").strip()[:10])
    except ValueError:
        return None
    return d if d.year >= 2000 else None


def is_normal(measure: str, v: float) -> bool:
    lo, hi = NORMAL[measure]
    return lo <= v <= hi


# ------------------------------------------------------------------ rules (pure)
def _key(r: Reading):
    """Sort key: day, then time (a reading with no time sorts at noon)."""
    return (r.day, r.at or datetime.combine(r.day, datetime.min.time()) + timedelta(hours=12))


def episodes(abn: list[Reading]) -> list[list[Reading]]:
    """Abnormal readings of one term, grouped: a new episode starts when the
    next abnormal day is SAME_EVENT_DAYS or more after the last one."""
    out: list[list[Reading]] = []
    for r in sorted(abn, key=_key):
        if out and (r.day - out[-1][-1].day).days < SAME_EVENT_DAYS:
            out[-1].append(r)
        else:
            out.append([r])
    return out


def _span(row: dict) -> tuple[Optional[date], Optional[date]]:
    s = to_day(row.get("start_date"))
    e = to_day(row.get("end_date")) or s
    return s, e


def attach(rows: list[dict], eps: list[list[Reading]]) -> tuple[dict[int, list], list]:
    """{row index: [episodes]} and the episodes no reported row takes."""
    got: dict[int, list] = {i: [] for i in range(len(rows))}
    left = []
    for ep in eps:
        first, last = ep[0].day, ep[-1].day
        hit = None
        for i, r in enumerate(rows):
            s, e = _span(r)
            if s and (first - e).days <= SAME_EVENT_DAYS and (s - last).days <= SAME_EVENT_DAYS:
                hit = i
                break
        if hit is None:
            left.append(ep)
        else:
            got[hit].append(ep)
    still = []
    for ep in left:   # nearest reported AE with no evidence yet (e.g. dates typed wrong)
        best = None
        for i, r in enumerate(rows):
            s, e = _span(r)
            if got[i] or not s:
                continue
            gap = min(abs((ep[0].day - s).days), abs((ep[-1].day - e).days))
            if gap <= NEAR_DAYS and (best is None or gap < best[0]):
                best = (gap, i)
        if best:
            got[best[1]].append(ep)
        else:
            still.append(ep)
    return got, still


def isolated(term: Term, abn: list[Reading], all_readings: list[Reading],
             yes_no_days: Optional[dict] = None) -> tuple[str, bool]:
    """(text, isolated?) for the PI's rule: one abnormal value / episode, the
    values within 12 h before and after all normal."""
    if not abn:
        return "", False
    if len(abn) > 1:
        unit = "days marked Yes" if term.measure == "extravasation" else "abnormal values"
        return f"No: {len(abn)} {unit}", False
    one = abn[0]
    if term.measure == "extravasation":
        days = yes_no_days or {}
        before, after = days.get(one.day - timedelta(days=1)), days.get(one.day + timedelta(days=1))
        missing = [w for w, v in (("day before", before), ("day after", after)) if v is None]
        if missing:
            return f"Cannot judge: {' and '.join(missing)} not logged", False
        if before or after:
            return "No: next to a day marked Yes", False
        return "Yes: one day marked Yes, day before and after No", True
    if one.at is None:
        return "Cannot judge: time not recorded", False
    near = [r for r in all_readings if r is not one and r.value is not None and r.at is not None
            and abs(r.at - one.at) <= WINDOW]
    before = [r for r in near if r.at < one.at]
    after = [r for r in near if r.at >= one.at]
    missing = [w for w, xs in (("before", before), ("after", after)) if not xs]
    if missing:
        return f"Cannot judge: no value within 12 h {' or '.join(missing)}", False
    odd = [r for r in near if not is_normal(term.measure, r.value)]
    if odd:
        return f"No: {_g(odd[0].value)} at {odd[0].at:%d/%m %H:%M} is also outside normal", False
    lo, hi = NORMAL[term.measure]
    return (f"Yes: one abnormal value; {len(before)} before and {len(after)} after within 12 h all normal "
            f"({_g(lo)}–{_g(hi)})"), True


def signs_near(term: Term, abn: list[Reading], sign_days: dict[str, set]) -> list[str]:
    """Associated signs or treatment on the day of an abnormal value or the next."""
    found = []
    days = {r.day for r in abn} | {r.day + timedelta(days=1) for r in abn}
    for s in term.signs:
        hit = sorted(d for d in sign_days.get(s, set()) if d in days)
        if hit:
            found.append(f"{SIGN_LABELS[s][0].upper()}{SIGN_LABELS[s][1:]} on {', '.join(fmt(d) for d in hit)}")
    return found


def date_check(reported: Optional[date], expected: Optional[date], what: str) -> tuple[str, bool]:
    if expected is None:
        return "", False
    if reported is None:
        return f"{what} date missing (logs: {fmt(expected)})", True
    if reported == expected:
        return "Match", False
    return f"Differs: reported {fmt(reported)}, logs {fmt(expected)}", True


def date_errors(row: dict, lim: dict) -> list[str]:
    """The AE-list date rules (safety_dates.py), on every row."""
    import safety_dates as sd
    out = sd.problems(row, sd.AE_RULES, lim)
    if sd.to_day(row.get("end_date")) and not sd.to_day(row.get("start_date")):
        out.append("an end date needs a start date")
    if sd.to_day(row.get("end_date")) and str(row.get("ongoing") or "").strip():
        out.append("ticked ongoing but has an end date")
    if str(row.get("grade") or "").strip() == "5" and not lim.get("died"):
        out.append("grade 5 but no death recorded")
    return out


@dataclass
class BabyLogs:
    """Everything the rules read for one baby."""
    readings: dict = field(default_factory=dict)   # measure -> [Reading]
    yes_days: dict = field(default_factory=dict)   # "extravasation" / "piv" -> {date: bool}
    signs: dict = field(default_factory=dict)      # sign key -> {date}


def _ranges(days: list[date]) -> str:
    out, run = [], []
    for d in sorted(days):
        if run and (d - run[-1]).days != 1:
            out.append(run)
            run = []
        run.append(d)
    if run:
        out.append(run)
    return ", ".join(fmt(r[0]) if len(r) == 1 else f"{fmt(r[0])} to {fmt(r[-1])}" for r in out)


def term_rows(term: Term, rows: list[dict], logs: BabyLogs, lim: dict, dismissed: bool = False) -> list[dict]:
    """One result per reported AE of this term, plus one per unreported episode."""
    if term.measure == "extravasation":
        yes = logs.yes_days.get("extravasation", {})
        readings = [Reading(d, 1.0 if v else 0.0) for d, v in sorted(yes.items())]
    else:
        readings = sorted(logs.readings.get(term.measure, []), key=_key)
    abn_all = [r for r in readings if r.value is not None and term.abnormal(r.value)]
    got, left = attach(rows, episodes(abn_all))
    out = []
    for i, row in enumerate(rows):
        out.append(_result(term, row, [r for ep in got[i] for r in ep], readings, logs, lim, dismissed))
    for ep in left:
        out.append(_result(term, None, ep, readings, logs, lim, dismissed))
    return out


def _result(term, row, abn, readings, logs, lim, dismissed) -> dict:
    yes_no = term.measure == "extravasation"
    first = abn[0].day if abn else None
    last = abn[-1].day if abn else None
    rs, re_ = (_span(row) if row else (None, None))
    r_end = to_day(row.get("end_date")) if row else None
    ongoing = bool(row and str(row.get("ongoing") or "").strip())
    lo_day = min(d for d in (rs, first) if d) if (rs or first) else None
    hi_day = max(d for d in (r_end, re_, last) if d) if (r_end or re_ or last) else None

    def when(r):
        return f"{r.at:%d/%m %H:%M}" if r.at else _short(r.day)

    if yes_no:
        values = ", ".join(_short(r.day) for r in abn)
    else:
        values = ", ".join(f"{_g(r.value)} ({when(r)})" for r in abn)
    after = []
    if abn:
        k = _key(abn[-1])
        after = [r for r in readings if _key(r) > k and r.value is not None and not term.abnormal(r.value)
                 and (yes_no or is_normal(term.measure, r.value))]
    if yes_no:
        nxt = f"No on {fmt(after[0].day)}" if after else ("None after" if abn else "")
    else:
        nxt = f"{_g(after[0].value)} on {fmt(after[0].day)}" if after else ("None after" if abn else "")

    context = ""
    if yes_no:
        piv = [d for d, v in logs.yes_days.get("piv", {}).items() if v]
        context = f"Peripheral IV: {_ranges(piv)}" if piv else "No peripheral IV recorded"

    logged = ""
    awaited = "Not applicable" if term.measure not in ("sodium", "potassium") else ""
    if lo_day and hi_day:
        days_with = {r.day for r in readings if r.value is not None and lo_day <= r.day <= hi_day}
        logged = f"{len(days_with)}/{(hi_day - lo_day).days + 1}"
        if not awaited:
            awaited = str(sum(1 for r in readings if r.awaited and lo_day <= r.day <= hi_day))

    flags = []
    if row is None:
        flags.append("Marked not an AE" if dismissed else "Unreported AE?")
        start_txt = end_txt = "Not reported"
    elif not abn:
        flags.append("No abnormal value in the logs")
        start_txt = end_txt = ""
    else:
        start_txt, bad_s = date_check(rs, first, "Start")
        if ongoing:
            end_txt, bad_e = (f"Ongoing, but normal from {fmt(after[0].day)}", True) if after else ("Ongoing", False)
        else:
            end_txt, bad_e = date_check(r_end, last, "End")
        if bad_s and bad_e:
            flags.append("Start & end date mismatch")
        elif bad_s:
            flags.append("Start date mismatch")
        elif bad_e:
            flags.append("End date mismatch")

    iso_txt, iso = isolated(term, abn, readings, logs.yes_days.get("extravasation"))
    signs = signs_near(term, abn, logs.signs)
    if not abn:
        sign_txt = ""
    elif not term.signs:
        sign_txt = "Not captured in the logs"
    else:
        sign_txt = "; ".join(signs) or "None recorded"
    spurious = iso and not signs
    if spurious:
        flags.append("Possibly spurious: isolated abnormal value")
    extreme = [r for r in abn if term.extreme and r.value is not None and term.extreme(r.value)]
    extreme_txt = ", ".join(f"{_g(r.value)} ({when(r)})" for r in extreme)
    if extreme:
        flags.append("Extreme value")
    errs = date_errors(row, lim) if row else []
    if errs:
        flags.append("Date error")
    return {
        "term": term.label,
        "reported_start": fmt(rs) if row else "Not reported",
        "reported_end": ("Ongoing" if ongoing else fmt(r_end)) if row else "Not reported",
        "n": len(abn),
        "values": values,
        "first": fmt(first), "last": fmt(last), "next": nxt, "context": context,
        "logged": logged, "awaited": awaited,
        "start_check": start_txt, "end_check": end_txt,
        "isolated": iso_txt, "signs": sign_txt, "extreme": extreme_txt,
        "date_errors": "; ".join(e[0].upper() + e[1:] for e in errs),
        "spurious": "Yes" if spurious else "No",
        "flags": "; ".join(flags) or "Match",
        "anchor": rs or first,
    }


def other_row(row: dict, lim: dict, label: str) -> dict:
    """A reported AE with no rule here: the date checks only."""
    rs, _ = _span(row)
    ongoing = bool(str(row.get("ongoing") or "").strip())
    errs = date_errors(row, lim)
    return {
        "term": label, "reported_start": fmt(rs),
        "reported_end": "Ongoing" if ongoing else fmt(to_day(row.get("end_date"))),
        "n": "", "values": "Not checked against the logs", "first": "", "last": "", "next": "", "context": "",
        "logged": "", "awaited": "", "start_check": "", "end_check": "", "isolated": "", "signs": "",
        "extreme": "", "date_errors": "; ".join(e[0].upper() + e[1:] for e in errs), "spurious": "No",
        "flags": "Date error" if errs else "No date error", "anchor": rs,
    }


def baby_results(rows: list[dict], logs: BabyLogs, lim: dict, terms: set, dismissed: set) -> list[dict]:
    """All result rows for one baby: reported AEs (in AE-list order within a
    term), then unreported episodes. rows = the AE list's rows."""
    from ae_terms import term_of
    from ae_summary import term_of as label_of
    by_term: dict[str, list] = {}
    others = []
    for r in rows or []:
        if not isinstance(r, dict) or not (r.get("description") or r.get("definition_no")):
            continue
        t = term_of(r)
        if t in TERMS:
            by_term.setdefault(t, []).append(r)
        else:
            others.append(r)
    out = []
    for key, term in TERMS.items():
        if key in terms:
            out += term_rows(term, by_term.get(key, []), logs, lim, key in dismissed)
    if OTHER in terms:
        for r in others:
            out.append(other_row(r, lim, label_of(r)[1]))
    return out


def in_period(res: dict, date_from, date_to) -> bool:
    if not date_from and not date_to:
        return True
    d = res.get("anchor")
    return d is not None and (not date_from or d >= date_from) and (not date_to or d <= date_to)


def table_row(eid, site, res) -> list:
    return [eid, site, res["term"], res["reported_start"], res["reported_end"], res["n"], res["values"],
            res["first"], res["last"], res["next"], res["context"], res["logged"], res["awaited"],
            res["start_check"], res["end_check"], res["isolated"], res["signs"], res["extreme"],
            res["date_errors"], res["spurious"], res["flags"]]


def parse_terms(raw: Optional[str]) -> set:
    """'hyperkalemia,other' -> {...}; blank or unknown only = every term."""
    picked = {t.strip() for t in str(raw or "").split(",") if t.strip()}
    known = set(TERMS) | {OTHER}
    picked &= known
    return picked or known


def sections(lines: list[list], picked: set, site_label=lambda s: s) -> list[dict]:
    """lines: [[eid, site, result]]."""
    from collections import Counter
    flag_count, babies = Counter(), Counter()
    for eid, _site, res in lines:
        for f in res["flags"].split("; "):
            flag_count[f] += 1
            babies[(f, eid)] = 1
    per_flag_babies = Counter(f for f, _ in babies)
    order = ["Possibly spurious: isolated abnormal value", "Unreported AE?", "No abnormal value in the logs",
             "Start & end date mismatch", "Start date mismatch", "End date mismatch", "Extreme value",
             "Date error", "Marked not an AE", "Match", "No date error"]
    summary = [[f, flag_count[f], per_flag_babies[f]] for f in order if flag_count[f]]
    names = [o["label"] for o in TERM_OPTIONS if o["key"] in picked]
    return [{
        "title": "Summary by flag",
        "note": "A row can carry more than one flag. AEs checked: " + "; ".join(names) + ".",
        "columns": ["Flag", "AE rows", "Babies"],
        "rows": summary,
        "csv": False,
    }, {
        "title": f"AEs checked, baby by baby ({len(lines)})",
        "note": "One row per AE per baby; no merged cells, so the CSV can be filtered on any column. "
                "Isolated abnormal value = the AE's only abnormal value, with every value of the same measure "
                "within 12 h before and after it normal (at least one on each side). Possibly spurious = isolated "
                "and no associated sign or treatment that day or the next. Extreme = AE scale grade 3 or above. "
                "Start and end are compared with the first and last abnormal date in the logs. Days with a "
                "value = days with a reading of the measure in the AE period. Dates DD/MM/YYYY.",
        "columns": COLUMNS,
        "widths": WIDTHS,
        "rows": [table_row(eid, site_label(site), res) for eid, site, res in lines],
    }]


# ------------------------------------------------------------------ database
def _yes(v) -> bool:
    return v is True


def _reading_rows(raw, sheet_day: Optional[date], source: str) -> list[Reading]:
    """Helper 4 readings [{date, time, value}]: numbers and 'Result Awaited'."""
    import json

    from dms_day_window import entry_datetime
    try:
        rows = json.loads(raw) if isinstance(raw, str) else raw
    except ValueError:
        return []
    out = []
    for e in rows if isinstance(rows, list) else []:
        if not isinstance(e, dict):
            continue
        val = e.get("value")
        n = _num(val)
        awaited = str(val or "").strip().lower() == AWAITED
        if n is None and not awaited:
            continue
        day = to_day(e.get("date")) or sheet_day
        if day is None:
            continue
        at = entry_datetime(e, sheet_day.isoformat() if sheet_day else None)
        out.append(Reading(day, n, at, source))
    return out


def _summary(raw, day, source) -> list[Reading]:
    if day is None:
        return []
    n = _num(raw)
    if n is not None:
        return [Reading(day, n, None, source)]
    if str(raw or "").strip().lower() == AWAITED:
        return [Reading(day, None, None, source)]
    return []


def baby_logs(db, eid: str) -> BabyLogs:
    import json

    from dms_day_window import entry_datetime
    from models import BirthResuscitation, MetabRenalVascEyeDayLog, MinimalMonitoringDayLog, NICUAdmission, \
        RespCVNeuroDayLog
    from sheet_day import first_sheet_for, sheet_date

    br = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == eid).first()
    nicu = db.query(NICUAdmission).filter(NICUAdmission.enrollment_id == eid).first()
    first = (nicu.day1_date if nicu else None) or first_sheet_for(br)   # as ae_candidates.py
    logs = BabyLogs(readings={"sodium": [], "potassium": [], "glucose": [], "temperature": []},
                    yes_days={"extravasation": {}, "piv": {}},
                    signs={"seizure": set(), "hypo_rx": set(), "insulin": set(), "dialysis": set()})

    # DMS: glucose and temperature with their own time
    dms_days = {"glucose": set(), "temperature": set()}
    for m in db.query(MinimalMonitoringDayLog).filter(MinimalMonitoringDayLog.enrollment_id == eid):
        try:
            blocks = json.loads(m.entries_json) if isinstance(m.entries_json, str) else (m.entries_json or {})
        except ValueError:
            blocks = {}
        for measure, block, key in (("glucose", "met_a", "glucose"), ("temperature", "cv_a", "axillary_temp")):
            for e in (blocks.get(block) or []) if isinstance(blocks, dict) else []:
                if not isinstance(e, dict):
                    continue
                n = _num(e.get(key))
                if n is None:
                    continue
                day = to_day(e.get("date")) or to_day(m.record_date)
                if day is None:
                    continue
                logs.readings[measure].append(Reading(day, n, entry_datetime(e, m.record_date), "DMS"))
                dms_days[measure].add(day)

    for h in db.query(MetabRenalVascEyeDayLog).filter(MetabRenalVascEyeDayLog.enrollment_id == eid):
        day = sheet_date(first, h.nicu_day)
        if day is None:
            continue
        for measure, js, summary in (("sodium", h.sodium_readings_json, h.sodium_value),
                                     ("potassium", h.potassium_readings_json, h.potassium_value)):
            rs = _reading_rows(js, day, "Helper 4")
            logs.readings[measure] += rs or _summary(summary, day, "Helper 4")
        if day not in dms_days["glucose"]:
            for raw in (h.lowest_glucose, h.highest_glucose):
                logs.readings["glucose"] += _summary(raw, day, "Helper 4")
        if day not in dms_days["temperature"]:
            logs.readings["temperature"] += _summary(h.axillary_temperature, day, "Helper 4")
        if h.extravasation_injury is not None:
            logs.yes_days["extravasation"][day] = _yes(h.extravasation_injury)
        if h.peripheral_iv is not None:
            logs.yes_days["piv"][day] = _yes(h.peripheral_iv)
        for key, v in (("hypo_rx", h.hypoglycemia_rx), ("insulin", h.insulin), ("dialysis", h.dialysis_crrt)):
            if v is True:
                logs.signs[key].add(day)
    for r in db.query(RespCVNeuroDayLog.nicu_day, RespCVNeuroDayLog.clinical_seizures).filter(
            RespCVNeuroDayLog.enrollment_id == eid, RespCVNeuroDayLog.clinical_seizures.is_(True)):
        day = sheet_date(first, r[0])
        if day:
            logs.signs["seizure"].add(day)
    return logs


def collect(db, babies: list[tuple[str, str]], picked: set, date_from=None, date_to=None) -> list[list]:
    """[[eid, site, result]] for these (site, eid) babies, in ID order."""
    import safety_dates
    from ae_candidates import dismissed_terms
    from models import AdverseEvents
    eids = [eid for _, eid in babies]
    if not eids:
        return []
    events = {a.enrollment_id: a.events for a in
              db.query(AdverseEvents).filter(AdverseEvents.enrollment_id.in_(eids))}
    lines = []
    for site, eid in sorted(babies, key=lambda b: (b[1] or "")):
        rows = events.get(eid) or []
        logs = baby_logs(db, eid)
        lim = safety_dates.limits(db, eid)
        for res in baby_results(rows, logs, lim, picked, set(dismissed_terms(db, eid))):
            if in_period(res, date_from, date_to):
                lines.append([eid, site, res])
    return lines
