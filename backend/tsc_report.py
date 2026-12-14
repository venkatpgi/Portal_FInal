"""Monthly Trial Steering Committee (TSC) report (PI 2026-12-12, template
PORTAL_Trial_Monthly_TSC_Report_Template_VSedits12deec2026.docx).

Periods: the first report covers 14/10/2026 (trial start) to 30/11/2026, then
one per calendar month. Every count is "as at" the period end (user
2026-12-14): records dated by then -- Gestation Log check, Form A screening,
consent, date of birth, AE start, SAE onset -- and due dates worked out on
that day (routers/dashboard.consort_rows and the outcome matrix with
as_of). Statuses that keep no history (exclusions, Form I answers) are as
they stand now.

Sections, as in the template:
  Report details; Executive snapshot; 1. CONSORT flow; 1B. Site-wise
  screening and enrollment; 2. Trial progress graph and 2B. Recruitment
  forecast; 3A. Clinical outcomes assessed; 4. Adverse events (top 10 terms
  by babies affected, with proportions: PI comment 2026-12-12); 5. Serious
  adverse events (new in the period, and earlier ones still open or updated).

Forecast: target 700 babies over 36 months from the trial start (planned
line straight from 0 to 700); current rate = babies randomised in the last 3
months (fewer at the start) per month; required rate = remaining / months
left in the window; forecast completion = period end + remaining / rate.

Pooled across arms (never by arm), IDs only. Emailed on the 1st of each
month by tsc_monthly_email.py; also a Ready report (ready_reports.py).
"""
from __future__ import annotations

from collections import Counter, defaultdict
from datetime import date, datetime, timedelta
from typing import Optional

TARGET = 700
WINDOW_MONTHS = 36
FIRST_END = date(2026, 11, 30)
PROJECT_ID = "IIRPIG-2024-01-00478"
NODAL_CENTRE = "PGIMER, Chandigarh"
TRIAL_TITLE = ("Initial Oxygen for Delivery Room Resuscitation of Preterm Neonates: A Triple-Arm, "
               "Multi-Site, Randomized, Controlled Trial")
SITES = ["PGIMER", "GMCH", "IOG", "AFMC", "GMCH-A", "AMC"]
SITE_NAMES = {   # as in the template
    "PGIMER": "PGIMER, Chandigarh (01)", "GMCH": "GMCH, Chandigarh (02)", "IOG": "IOG, Chennai (03)",
    "AFMC": "AFMC, Pune (04)", "GMCH-A": "GMCH, Aurangabad (05)", "AMC": "AMC, Dibrugarh (06)",
}
SITE_CODES = {"PGIMER": "01", "GMCH": "02", "IOG": "03", "AFMC": "04", "GMCH-A": "05", "AMC": "06"}
TOP_AES = 10
FORECAST_AFTER_DAYS = 91   # 3 months of recruitment before a completion date is forecast


# ------------------------------------------------------------------ dates
def fmt(d) -> str:
    return d.strftime("%d/%m/%Y") if d else "—"


def to_day(v) -> Optional[date]:
    if isinstance(v, datetime):
        return v.date()
    if isinstance(v, date):
        return v
    try:
        d = date.fromisoformat(str(v or "").strip()[:10])
    except ValueError:
        return None
    return d if d.year >= 2000 else None


def add_months(d: date, n: int) -> date:
    y, m = divmod(d.month - 1 + n, 12)
    y, m = d.year + y, m + 1
    last = (date(y + (m == 12), m % 12 + 1, 1) - timedelta(days=1)).day
    return date(y, m, min(d.day, last))


def trial_start() -> date:
    from trial_dates import trial_start as ts
    return ts()


def window_end(start: date) -> date:
    return add_months(start, WINDOW_MONTHS) - timedelta(days=1)


def periods(today: date, start: Optional[date] = None) -> list[tuple[date, date]]:
    """Complete reporting periods up to today, newest first: the first runs
    from the trial start to 30/11/2026, then calendar months."""
    start = start or trial_start()
    out = []
    if FIRST_END < today:
        out.append((start, FIRST_END))
        m = FIRST_END + timedelta(days=1)
        while True:
            end = add_months(m, 1) - timedelta(days=1)
            if end >= today:
                break
            out.append((m, end))
            m = end + timedelta(days=1)
    return out[::-1]


def period_for(date_from: Optional[date], date_to: Optional[date], today: date) -> tuple[date, date]:
    """The dates asked for, else the latest complete period (the first period
    while it is still running)."""
    done = periods(today)
    if date_from or date_to:
        end = date_to or today
        return date_from or (done[0][0] if done else trial_start()), end
    return done[0] if done else (trial_start(), FIRST_END)


def period_options(today: date) -> list[dict]:
    return [{"from": a.isoformat(), "to": b.isoformat(), "label": f"{fmt(a)} to {fmt(b)}"} for a, b in periods(today)]


# ------------------------------------------------------------------ pure parts
def pct(n, d, digits=1) -> str:
    return f"{100 * n / d:.{digits}f}%" if d else "—"


def n_pct(n, d) -> str:
    return f"{n} ({pct(n, d)})" if d else str(n)


def box(rows: list, n: int, sites=None) -> int:
    r = next((r for r in rows if r.get("box") == n), None)
    if not r:
        return 0
    return sum(v for s, v in (r.get("by_site") or {}).items() if sites is None or s in sites)


def sub(rows: list, n: int, label_start: str, sites=None) -> int:
    r = next((r for r in rows if r.get("box") == n), None)
    for x in (r or {}).get("sub_rows") or []:
        if str(x.get("label") or "").startswith(label_start):
            return sum(v for s, v in (x.get("by_site") or {}).items() if sites is None or s in sites)
    return 0


def monthly_cumulative(dobs: list[date], start: date, end: date) -> list[int]:
    """Cumulative babies randomised at the end of trial months 1, 2, ... up to
    the month holding `end` (that month counted to `end`)."""
    out, m = [], 1
    while True:
        m_end = min(add_months(start, m) - timedelta(days=1), end)
        out.append(sum(1 for d in dobs if d <= m_end))
        if m_end >= end:
            return out
        m += 1


def forecast(dobs: list[date], start: date, end: date) -> dict:
    """Recruitment forecast metrics as at `end`."""
    done = sum(1 for d in dobs if d <= end)
    w_end = window_end(start)
    from_ = max(start, end - timedelta(days=90) + timedelta(days=1))
    span_days = (end - from_).days + 1
    span_months = span_days / (365.25 / 12)
    recent = sum(1 for d in dobs if from_ <= d <= end)
    rate = recent / span_months if span_months > 0 else 0.0
    months_left = max(0.0, ((w_end - end).days) / (365.25 / 12))
    remaining = max(0, TARGET - done)
    required = remaining / months_left if months_left > 0 else None
    finish = None
    early = (end - start).days + 1 < FORECAST_AFTER_DAYS
    status = "Not estimable yet (no babies randomised in the last 3 months)"
    if remaining == 0:
        finish, status = end, "Target reached"
    elif early:
        # a few weeks' rate says nothing about 3 years (user 2026-12-14)
        status = "Too early to forecast: needs 3 full months of recruitment (from " \
                 f"{fmt(start + timedelta(days=FORECAST_AFTER_DAYS - 1))})"
    elif rate > 0:
        finish = end + timedelta(days=round(remaining / rate * 365.25 / 12))
        diff = (finish - w_end).days / (365.25 / 12)
        if abs(diff) < 0.5:
            status = "On track"
        else:
            status = f"{'Ahead' if diff < 0 else 'Delayed'} by {_span(abs(diff))}"
    return {"done": done, "remaining": remaining, "rate": rate, "rate_months": span_months, "required": required,
            "months_left": months_left, "finish": finish, "status": status, "window_end": w_end, "early": early}


def _span(months: float) -> str:
    if months >= 24:
        return f"about {months / 12:.0f} years"
    n = round(months)
    return f"{n} month{'s' if n != 1 else ''}"


def graph(dobs: list[date], start: date, end: date, fc: dict) -> dict:
    """Line chart: planned target, actual cumulative, forecast (3-month rate)."""
    actual = monthly_cumulative(dobs, start, end)
    n = len(actual)
    months = list(range(1, WINDOW_MONTHS + 1))
    planned = [round(TARGET * m / WINDOW_MONTHS) for m in months]
    fore = [None] * WINDOW_MONTHS
    if fc["rate"] > 0 and n and not fc.get("early"):
        for m in range(n, WINDOW_MONTHS + 1):
            fore[m - 1] = min(TARGET, round(actual[-1] + fc["rate"] * (m - n)))
    return {"type": "line", "title": "Cumulative babies randomised vs target and forecast", "unit": "n",
            "labels": [str(m) for m in months], "x_title": "Trial month (month 1 starts on the trial start date)",
            "hline": TARGET, "hline_label": f"Target sample size: {TARGET}",
            "series": [{"name": f"Planned cumulative target (N = {TARGET})", "values": planned, "dash": True},
                       {"name": "Actual cumulative enrollment", "values": actual + [None] * (WINDOW_MONTHS - n)},
                       {"name": "Forecast (3-month rolling average)", "values": fore, "dot": True}]}


# Outcome domains: (domain, time point, outcome-matrix column)
OUTCOMES = [
    ("All-cause mortality", "≤ 7 days", "mortality_7_days"),
    ("All-cause mortality", "≤ 28 days", "mortality_28_days"),
    ("BPD", "36 wk PMA", "k_bpd"),
    ("NEC stage ≥ IIA", "By 44 wk PMA (36 / 40 / 44)", "k_nec"),
    ("IVH grade ≥ III / cPVL grade ≥ II", "By 44 wk PMA (36 / 40 / 44)", "k_brain"),
    ("ROP requiring treatment", "By 44 wk PMA (36 / 40 / 44)", "k_rop"),
    ("Brain MRI (25% subset)", "40–44 wk PMA", "k_mri"),
    ("Death", "By 36 wk PMA", "death36"),
    ("Death", "36–40 wk PMA", "death40"),
    ("Death", "40–44 wk PMA", "death44"),
]


def outcome_rows(totals: dict) -> list[list]:
    """totals: outcome_matrix.totals() {column: {state: n}}."""
    out = []
    for domain, when, key in OUTCOMES:
        t = totals.get(key) or {}
        yes, no, over = t.get("yes", 0), t.get("no", 0), t.get("overdue", 0)
        due = yes + no + over + t.get("val", 0)
        assessed = yes + no
        out.append([domain, when, due, n_pct(assessed, due), over, n_pct(yes, assessed)])
    return out


def ae_rows(events: list[tuple], n_babies: int, start: date, end: date) -> tuple[list, list]:
    """events: (eid, slug_or_None, label, start_date). Top TOP_AES terms by
    babies affected (cumulative), then all others, then the total.
    Returns (table rows, chart labels/values)."""
    cum = [e for e in events if e[3] is None or e[3] <= end]
    terms = defaultdict(list)
    for e in cum:
        terms[e[2]].append(e)
    ranked = sorted(terms.items(), key=lambda kv: (-len({x[0] for x in kv[1]}), -len(kv[1]), kv[0]))

    def line(label, es):
        month = sum(1 for x in es if x[3] is not None and start <= x[3] <= end)
        kids = len({x[0] for x in es})
        return [label, month, len(es), n_pct(kids, n_babies)]

    rows = [line(label, es) for label, es in ranked[:TOP_AES]]
    rest = [x for _, es in ranked[TOP_AES:] for x in es]
    if rest:
        rows.append(line(f"All other AEs ({len(ranked) - TOP_AES} terms)", rest))
    rows.append(line("Total adverse events", cum))
    chart = [(label, round(100 * len({x[0] for x in es}) / n_babies, 1) if n_babies else 0.0)
             for label, es in ranked[:TOP_AES]]
    return rows, chart


def sae_groups(reports: list, list_rows: dict) -> list[dict]:
    """One entry per SAE across its Initial / Follow-up / Final reports (same
    baby, term and onset date), from the latest report. list_rows:
    {enrollment_id: SAE list rows} for the IEC notification dates."""
    from sae_rules import STATUS_LABEL, event_title, is_death_term, report_events
    groups: dict = {}
    for r in sorted(reports, key=lambda r: r.id or 0):
        for e in report_events(r):
            onset = to_day(e.get("onset_datetime")) or to_day(r.onset_datetime)
            term = " ".join(str(e.get("term") or "").split())
            key = (r.enrollment_id, term.lower(), onset)
            g = groups.setdefault(key, {"eid": r.enrollment_id, "term": term, "onset": onset, "report_ids": [],
                                        "first_report": to_day(r.report_date) or to_day(r.created_at)})
            g["report_ids"].append(r.id)
            led = bool(e.get("led_to_death"))
            g.update({
                "title": " ".join(str(event_title(term, led) or term).split()),
                "outcome": e.get("outcome") or r.outcome or "",
                "ongoing": e.get("ongoing"),
                "status": STATUS_LABEL.get(e.get("ongoing")) or "",
                "causality": e.get("causality") or r.causality or "",
                "death": led or is_death_term(term) or (e.get("outcome") or "") == "Fatal",
                "last_report": to_day(r.report_date) or to_day(r.created_at),
                "report_type": r.report_type or "",
            })
    for g in groups.values():
        rows = [x for x in list_rows.get(g["eid"], []) if isinstance(x, dict)]
        mine = [x for x in rows if x.get("report_id") in g["report_ids"]] or \
               [x for x in rows if to_day(x.get("start_date")) == g["onset"]
                and str(x.get("sae") or "").strip().lower() == g["term"].lower()]
        match = next((x for x in mine if str(x.get("sae") or "").strip().lower() == g["term"].lower()),
                     mine[0] if mine else None)
        g["iec24"] = to_day((match or {}).get("notification_24h"))
        g["iec14"] = to_day((match or {}).get("notify_10d"))
    return sorted(groups.values(), key=lambda g: (g["onset"] or date.min, g["eid"]))


def sae_in_report(g: dict, start: date, end: date) -> bool:
    """New in the period, or earlier and still open, or updated in the period."""
    onset = g["onset"]
    if onset is not None and onset > end:
        return False
    if onset is None or onset >= start:
        return True
    still_open = bool(g.get("ongoing")) and g.get("ongoing") != "ongoing_at_death"
    updated = g.get("last_report") is not None and start <= g["last_report"] <= end
    return still_open or updated


def sae_status(g: dict) -> str:
    out = (g.get("outcome") or "").strip()
    st = g.get("status") or ""
    if g.get("death"):
        # led to the death: say so first; a different outcome typed on the form is shown, not hidden
        txt = "Fatal (ongoing at death)" if g.get("ongoing") == "ongoing_at_death" else "Fatal"
        return txt + (f"; outcome on the form: {out}" if out and out.lower() not in ("fatal", "death") else "")
    return " · ".join(x for x in (out, st) if x) or "—"


def unrecorded_deaths(groups: list[dict], om_rows: list[dict], end: date) -> list[str]:
    """Babies with an SAE that led to death (onset by `end`) whose death is
    not on the end of stay or Form I (outcome matrix status), so not yet in 3A."""
    died = {r["enrollment_id"] for r in om_rows if r.get("status") == "Died"}
    known = {r["enrollment_id"] for r in om_rows}
    return sorted({g["eid"] for g in groups if g.get("death") and (g["onset"] is None or g["onset"] <= end)
                   and g["eid"] in known and g["eid"] not in died})


def death_gap_note(eids: list[str]) -> str:
    if not eids:
        return ""
    return (f" Check: the SAE report gives a death not yet recorded at the end of stay or on Form I for "
            f"{', '.join(eids)}; the outcome counts above leave {'it' if len(eids) == 1 else 'them'} out "
            "until the site records it.")


def sae_rows(groups: list[dict], start: date, end: date, site_of: dict) -> list[list]:
    rows = []
    for g in groups:
        if not sae_in_report(g, start, end):
            continue
        rows.append([SITE_CODES.get(site_of.get(g["eid"]), site_of.get(g["eid"]) or "—"), g["eid"],
                     g.get("title") or g["term"], fmt(g["onset"]),
                     ("New" if g["onset"] is None or g["onset"] >= start else "Earlier, update"),
                     sae_status(g), g.get("causality") or "—",
                     f"Yes ({fmt(g['iec24'])})" if g["iec24"] else "No",
                     f"Yes ({fmt(g['iec14'])})" if g["iec14"] else "Pending"])
    return rows


def previous_period(start: date, ts: date) -> Optional[tuple[date, date]]:
    """The reporting period before the one starting on `start`, or None for
    the first (periods(): the first ends 30/11/2026, then calendar months)."""
    if start <= ts:
        return None
    end = start - timedelta(days=1)
    if end <= FIRST_END:
        return ts, end
    return end.replace(day=1), end


def consent_counts(rows, ts: date, trial_mothers: set, cutoff: date) -> tuple[int, int, dict]:
    """rows: (screening_id, site, screening date, consent date, consent_given).
    Mothers screened from the trial start (or with a trial baby), consent
    given or refused by `cutoff`. Returns (consented, refused, {site: Counter})."""
    yes = no = 0
    by = defaultdict(Counter)
    for sid, site, screened, consented_on, given in rows:
        if screened is not None and screened < ts and sid not in trial_mothers:
            continue
        if screened is not None and screened > cutoff:
            continue
        if consented_on is not None and consented_on > cutoff:
            continue
        if given == "Yes":
            yes += 1
            by[site]["consented"] += 1
        elif given == "No":
            no += 1
            by[site]["refused"] += 1
    return yes, no, by


def change(now, before, unit="") -> str:
    """'+2' / '-1' / 'No change' against the last report; '—' when none."""
    if before is None:
        return "—"
    diff = now - before
    if not diff:
        return "No change"
    return f"{'+' if diff > 0 else '−'}{abs(diff)}{unit}"


def query_open_at(q, end: date) -> bool:
    """q: (site, status, raised, due, closed) with datetimes; open at the end
    of the day `end` (raised by then, not closed by then)."""
    _, status, raised, _, closed = q
    if raised is None or to_day(raised) > end:
        return False
    if closed is not None and to_day(closed) <= end:
        return False
    return closed is not None or status in ("open", "acknowledged", "awaiting_signoff")


def completeness_rows(queries: list, om_rows: list, start: date, end: date, live: list) -> list[list]:
    """Per site: data queries open at the end, of them over 7 days past due,
    raised and closed in the period; Form I visits overdue (outcome matrix)."""
    red = timedelta(days=7)
    end_dt = datetime.combine(end, datetime.max.time())
    out, tot = [], Counter()
    for s in SITES:
        mine = [q for q in queries if q[0] == s]
        open_ = [q for q in mine if query_open_at(q, end)]
        c = Counter(
            open=len(open_),
            overdue=sum(1 for q in open_ if q[3] is not None and end_dt - q[3] >= red),
            raised=sum(1 for q in mine if q[2] is not None and start <= to_day(q[2]) <= end),
            closed=sum(1 for q in mine if q[4] is not None and start <= to_day(q[4]) <= end),
            visits=sum(1 for r in om_rows if r.get("site") == s for wk in (36, 40, 44)
                       if (r["cells"].get(f"visit{wk}") or {}).get("state") == "overdue"),
        )
        if s not in live and not any(c.values()):
            continue
        tot.update(c)
        out.append([SITE_NAMES[s], c["open"], c["overdue"], c["raised"], c["closed"], c["visits"]])
    out.append(["Total", tot["open"], tot["overdue"], tot["raised"], tot["closed"], tot["visits"]])
    return out


_EID_AT_START = __import__("re").compile(r"^\d{2}-[A-Da-d]-\d{3}")


def is_trial_record(record_type, record_key, trial_eids: set, trial_sids: set) -> bool:
    """A data query on a trial record (not a dry-run baby or mother)."""
    if record_type == "enrollment":
        return record_key in trial_eids
    if record_type == "screening":
        return record_key in {str(x) for x in trial_sids}
    m = _EID_AT_START.match(str(record_key or ""))   # range / daily-log queries: "01-A-123/field..."
    return m.group(0).upper() in trial_eids if m else True


def month_label(d: date) -> str:
    return d.strftime("%b %Y")


def monthly_by_site(born: list[tuple], ts: date, end: date) -> tuple[list, list, dict]:
    """born: (eid, dob, site) of trial babies. Babies randomised per calendar
    month (by date of birth) and site, from the trial start month to `end`.
    Returns (site columns, table rows, chart)."""
    months, m = [], ts.replace(day=1)
    while m <= end:
        months.append(m)
        m = add_months(m, 1)
    used = [s for s in SITES if any(b[2] == s for b in born)]
    count = Counter((b[1].replace(day=1), b[2]) for b in born if b[1])
    rows = []
    for m in months:
        vals = [count[(m, s)] for s in used]
        rows.append([month_label(m)] + vals + [sum(vals)])
    rows.append(["Total"] + [sum(count[(m, s)] for m in months) for s in used] + [len(born)])
    chart = {"title": "Babies randomised per month, by site", "unit": "n",
             "labels": [month_label(m) for m in months],
             "series": [{"name": SITE_NAMES[s], "values": [count[(m, s)] for m in months]} for s in used]}
    return used, rows, chart


# ------------------------------------------------------------------ sections
def build_sections(d: dict) -> list[dict]:
    """d: the collected figures (see collect())."""
    start, end = d["start"], d["end"]
    cons, live = d["consort"], d["live_sites"]
    fc = d["forecast"]
    n_sites = len(SITES)
    sae_all = [g for g in d["saes"] if g["onset"] is None or g["onset"] <= end]
    sae_month = [g for g in sae_all if g["onset"] is not None and start <= g["onset"] <= end]
    deaths = sum(1 for g in sae_all if g["death"])
    asked = d["consented"] + d["refused"]
    period_txt = f"{fmt(start)} to {fmt(end)}"

    details = {
        "title": "Report details",
        "note": TRIAL_TITLE,
        "columns": ["Item", "Value"],
        "rows": [["ICMR project ID", PROJECT_ID], ["Reporting period", period_txt],
                 ["Nodal centre", NODAL_CENTRE], ["Reporting date", fmt(d["today"])]],
    }
    pv = d.get("prev")
    pv_asked = (pv["consented"] + pv["refused"]) if pv else 0
    pv_rate = round(100 * pv["refused"] / pv_asked, 1) if pv and pv_asked else None
    rate = round(100 * d["refused"] / asked, 1) if asked else None
    pv_label = f"{fmt(pv['start'])} to {fmt(pv['end'])}" if pv else ""
    snapshot = {
        "title": "Executive snapshot",
        "note": f"Counts as at {fmt(end)}. Enrollment = babies randomised (Form B) and born from the trial "
                f"start ({fmt(d['trial_start'])}), by date of birth. Last report = the same counts as at the end of "
                "the previous period, worked out today." + ("" if pv else " This is the first report."),
        "columns": ["Measure", "Value", "Last report" + (f" ({pv_label})" if pv else ""), "Change"],
        "rows": [
            ["Active enrolling sites", f"{len(live)} / {n_sites} sites", "—", "—"],
            ["Enrollment in the period", f"{d['enrolled_period']} babies",
             f"{pv['enrolled_period']} babies" if pv else "—",
             change(d["enrolled_period"], pv["enrolled_period"] if pv else None)],
            ["Cumulative enrollment", f"{fc['done']} / {TARGET} ({pct(fc['done'], TARGET)})",
             f"{pv['cumulative']} / {TARGET}" if pv else "—", change(fc["done"], pv["cumulative"] if pv else None)],
            ["Consent refusal rate (cumulative)", f"{pct(d['refused'], asked)} ({d['refused']} of {asked} asked)",
             f"{pct(pv['refused'], pv_asked)} ({pv['refused']} of {pv_asked} asked)" if pv else "—",
             change(rate, pv_rate, " points") if rate is not None and pv_rate is not None else "—"],
            ["SAEs in the period", str(len(sae_month)), str(pv["sae_period"]) if pv else "—",
             change(len(sae_month), pv["sae_period"] if pv else None)],
            ["Total SAEs till now", str(len(sae_all)), str(pv["sae_total"]) if pv else "—",
             change(len(sae_all), pv["sae_total"] if pv else None)],
        ],
        "widths": [28, 26, 30, 16],
    }
    fu = [[f"6{x}. Follow-up at {wk} wk PMA: assessed", sub(cons, b, "Assessed"),
           "Died / lost to follow-up / awaiting",
           f"{sub(cons, b, 'Died')} / {sub(cons, b, 'Lost')} / {sub(cons, b, 'Awaiting')}"]
          for x, wk, b in (("a", 36, 9), ("b", 40, 10), ("c", 44, 11))]
    consort = {
        "title": "1. CONSORT flow",
        "note": f"Cumulative from the trial start ({fmt(d['trial_start'])}) to {fmt(end)}: babies born from the "
                "trial start, and mothers screened from it or with such a baby (dry-run babies born earlier are "
                "left out, so counts can be below the Trial Monitoring CONSORT). Mothers in steps 1 to 4, babies "
                "in step 5 (twins count twice).",
        "columns": ["Step", "N", "Not taken forward", "n"],
        "rows": [
            ["1. Approached for screening (Gestation Log)", box(cons, 1),
             "Not approached / not screened for eligibility", box(cons, 2)],
            ["2. Screened for eligibility (Form A completed)", box(cons, 3), "Excluded after screening", box(cons, 4)],
            ["3. Eligible mothers", box(cons, 5), "Refused consent", d["refused"]],
            ["4. Consented mothers", d["consented"],
             "Not randomised yet (no Form B) / not randomised (Form B saved)",
             f"{sub(cons, 7, 'No Form B')} / {sub(cons, 7, 'Form B saved')}"],
            ["5. Randomised and enrolled neonates", box(cons, 8), "—", ""],
        ] + fu,
        "widths": [34, 8, 40, 18],
    }
    site_rows = []
    for s in SITES:
        st = d["site"].get(s, {})
        a = st.get("consented", 0) + st.get("refused", 0)
        site_rows.append([SITE_NAMES[s], "Active" if s in live else "Dry run", st.get("approached", 0),
                          st.get("eligible", 0), f"{st.get('consented', 0)} ({pct(st.get('refused', 0), a)} refused)",
                          f"{st.get('enrolled_period', 0)} ({st.get('enrolled', 0)})"])
    tot = lambda k: sum(d["site"].get(s, {}).get(k, 0) for s in SITES)  # noqa: E731
    site_rows.append(["Total", f"{len(live)} / {n_sites} active", tot("approached"), tot("eligible"),
                      f"{tot('consented')} ({pct(tot('refused'), tot('consented') + tot('refused'))} refused)",
                      f"{tot('enrolled_period')} ({tot('enrolled')}) / {TARGET}"])
    sites = {
        "title": "1B. Site-wise screening and enrollment",
        "note": "Active = the site enters trial data on the portal; dry run = not yet live. Gestation screened = "
                "approached (CONSORT step 1). Refusal % = refused of those asked. Enrolled = in the period "
                "(cumulative).",
        "columns": ["Site (code)", "Status", "Gestation screened", "Eligible", "Consented (refusal %)",
                    "Enrolled (cumulative)"],
        "rows": site_rows,
        "widths": [24, 10, 12, 10, 18, 16],
    }
    progress = {
        "title": "2. Trial progress graph and 2B. Recruitment forecast",
        "note": f"Target {TARGET} babies over {WINDOW_MONTHS} months from the trial start ({fmt(d['trial_start'])}); "
                "the planned line runs straight from 0 to the target. Forecast = the current 3-month rate carried "
                "forward, shown once there are 3 full months of recruitment.",
        "chart": d["graph"],
        "columns": ["Metric", "Current value", "Notes / basis"],
        "rows": [
            ["Target sample size", f"{TARGET} neonates", f"Across {n_sites} sites over {WINDOW_MONTHS} months"],
            ["Cumulative enrolled to date", f"{fc['done']} ({pct(fc['done'], TARGET)})", f"As of {fmt(end)}"],
            ["Remaining to target", str(fc["remaining"]), "—"],
            ["Current monthly recruitment rate", f"{fc['rate']:.1f} babies / month",
             f"Rolling average over the last {fc['rate_months']:.1f} months (3 months once available), all sites"],
            ["Required monthly rate (to finish on time)",
             f"{fc['required']:.1f} babies / month" if fc["required"] is not None else "—",
             f"Based on {fc['months_left']:.1f} months remaining in the recruitment window "
             f"(to {fmt(fc['window_end'])})"],
            ["Forecasted completion date",
             fc["finish"].strftime("%B %Y") if fc["finish"] else ("Too early" if fc.get("early") else "—"),
             fc["status"]],
        ],
        "widths": [26, 20, 54],
    }
    outcomes = {
        "title": "3A. Clinical outcomes assessed (pooled)",
        "note": f"Randomised babies born from the trial start to {fmt(end)} (outcome matrix). Due = the time point "
                "has passed by then, or is already answered; babies who died earlier, and those outside the MRI "
                "subset, are left out. Assessed = known on Form I, or found in the logs and not yet on Form I. "
                "Event % = of those assessed. Pooled across arms." + death_gap_note(d.get("death_gap", [])),
        "columns": ["Outcome domain", "Assessment time point", "Babies due", "Assessed (%)", "Overdue",
                    "Event count (pooled %)"],
        "rows": outcome_rows(d["outcome_totals"]),
        "widths": [24, 22, 10, 14, 10, 16],
    }
    rows, chart = d["ae"]
    aes = {
        "title": "4. Adverse events",
        "note": f"Top {TOP_AES} AE terms by babies affected (PI 2026-12-12), from the AE forms; terms grouped as on "
                f"the AE scale. Events (month) = AE rows starting {period_txt}; cumulative = started by "
                f"{fmt(end)}. Unique babies = % of the {d['n_babies']} babies randomised by then.",
        "columns": ["AE category / term", "Events (month)", "Events (cumulative)", "Unique babies (n, %)"],
        "rows": rows,
        "widths": [40, 15, 15, 20],
        "chart": {"title": "% of randomised babies with each AE (top 10, cumulative)", "unit": "%",
                  "labels": [c[0] for c in chart], "series": [{"name": "% of babies", "values": [c[1] for c in chart]}]},
    }
    saes = {
        "title": "5. Serious adverse events (SAE)",
        "note": "All new SAEs with onset in the period, and earlier SAEs still open or with a report in the period. "
                f"Cumulative SAEs to date: {len(sae_all)} total ({deaths} deaths; {len(sae_all) - deaths} non-fatal "
                "SAEs). Causality as reported (blinded). IEC notification dates from the SAE list."
                + death_gap_note(d.get("death_gap", [])).replace("the outcome counts above", "section 3A"),
        "columns": ["Site", "Enrollment ID", "SAE term", "Onset date", "New / update", "Outcome / status",
                    "Causality (blinded)", "24 h IEC", "14 d IEC"],
        "rows": d["sae_rows"],
        "widths": [5, 9, 20, 9, 9, 14, 12, 11, 11],
    }
    used, m_rows, m_chart = d["monthly"]
    monthly = {
        "title": "1C. Monthly enrollment by site",
        "note": "Babies randomised per calendar month (by date of birth), at sites that have randomised a baby. "
                "The first month starts on the trial start date.",
        "columns": ["Month"] + [SITE_NAMES[s] for s in used] + ["All sites"],
        "rows": m_rows,
        "chart": m_chart if used else None,
    }
    complete = {
        "title": "1D. Data completeness by site",
        "note": f"Data queries from the portal's checks on trial records, as at {fmt(end)}: open = raised and not yet resolved or "
                "confirmed correct; overdue = open more than 7 days past its due date. Raised / closed = in the "
                f"period. Form I visits overdue = 36 / 40 / 44 wk PMA visits past their window with no Form I "
                "(outcome matrix). Live sites, and others with any count.",
        "columns": ["Site (code)", "Queries open", "Of these, overdue (> 7 d)", "Raised in period",
                    "Closed in period", "Form I visits overdue"],
        "rows": d["completeness"],
        "widths": [26, 14, 18, 14, 14, 14],
    }
    return [details, snapshot, consort, sites, monthly, complete, progress, outcomes, aes, saes]


# ------------------------------------------------------------------ database
def collect(db, sites: list, start: date, end: date, outcome_rows_for, today: Optional[date] = None) -> dict:
    """Figures for one period. outcome_rows_for(as_of) -> outcome-matrix rows
    (main._outcome_matrix_rows)."""
    import outcome_matrix as om
    from ae_summary import term_of
    from deps import live_sites
    from models import AdverseEvents, BirthResuscitation, SAEList, SAEReport, Screening
    from ready_reports import screenings
    from routers.dashboard import consort_rows
    from clinical_time import clinical_today

    today = today or clinical_today()
    ls = live_sites()
    live = [s for s in SITES if ls is None or s in ls]
    ts = trial_start()
    # trial babies only (born from the trial start, as on the follow-up lists
    # and the outcome matrix): dry-run babies born before it are left out
    cons, _ = consort_rows(db, sites, as_of=end, since=ts)

    # randomised babies by date of birth
    babies = (db.query(BirthResuscitation.enrollment_id, BirthResuscitation.date_of_birth, Screening.site_name,
                       BirthResuscitation.screening_id)
              .join(Screening, Screening.screening_id == BirthResuscitation.screening_id)
              .filter(BirthResuscitation.randomised.is_(True), Screening.is_deleted.isnot(True),
                      Screening.site_name.in_(list(sites))).all())
    # mothers with any baby born from the trial start (Form B, randomised or
    # not), as the CONSORT counts them (routers/dashboard._SCREENINGS_AS_OF_SQL)
    trial_mothers = {sid for (sid,) in db.query(BirthResuscitation.screening_id)
                     .filter(BirthResuscitation.date_of_birth >= ts)}

    # consent as at the end date, mothers screened from the trial start (or with a trial baby)
    scr = [(r.screening_id, r.site_name, to_day(r.screening_datetime or r.created_at), to_day(r.consent_datetime),
            r.consent_given) for r in screenings(db, sites, None, end)]
    consented, refused, by = consent_counts(scr, ts, trial_mothers, end)
    site = {s: Counter(by.get(s, {})) for s in SITES}
    for s in SITES:
        site[s]["approached"] = box(cons, 1, [s])
        site[s]["eligible"] = box(cons, 5, [s])

    babies = [(eid, to_day(dob), s) for eid, dob, s, _ in babies if eid]
    born = [(eid, dob, s) for eid, dob, s in babies if dob and ts <= dob <= end]
    site_of = {eid: s for eid, _, s in born}
    dobs = sorted(dob for _, dob, _ in born if dob)
    for eid, dob, s in born:
        site.setdefault(s, Counter())["enrolled"] += 1
        if dob and dob >= start:
            site[s]["enrolled_period"] += 1
    fc = forecast(dobs, ts, end)

    # AEs
    eids = list(site_of)
    events = []
    if eids:
        for a in db.query(AdverseEvents).filter(AdverseEvents.enrollment_id.in_(eids)):
            for e in a.events or []:
                if isinstance(e, dict) and (e.get("description") or e.get("definition_no")):
                    slug, label = term_of(e)
                    events.append((a.enrollment_id, slug, label, to_day(e.get("start_date"))))
    # SAEs
    reports = db.query(SAEReport).filter(SAEReport.enrollment_id.in_(eids), SAEReport.withdrawn_at.is_(None)).all() \
        if eids else []
    lists = {x.enrollment_id: x.rows or [] for x in db.query(SAEList).filter(SAEList.enrollment_id.in_(eids))} \
        if eids else {}
    groups = sae_groups(reports, lists)

    om_rows = outcome_rows_for(end)

    # the previous period's figures, for the change column
    prev = None
    pp = previous_period(start, ts)
    if pp:
        p_yes, p_no, _ = consent_counts(scr, ts, trial_mothers, pp[1])
        p_sae = [g for g in groups if g["onset"] is not None and g["onset"] <= pp[1]]
        prev = {"start": pp[0], "end": pp[1], "consented": p_yes, "refused": p_no,
                "enrolled_period": sum(1 for d in dobs if pp[0] <= d <= pp[1]),
                "cumulative": sum(1 for d in dobs if d <= pp[1]),
                "sae_period": sum(1 for g in p_sae if g["onset"] >= pp[0]), "sae_total": len(p_sae)}

    # data queries (rows of every kind at these sites)
    from models import DataQuery
    # on trial records only: trial babies, mothers screened from the trial
    # start or with a trial baby; Gestation Log / birth log rows are from the
    # trial start already (data_checks)
    trial_eids = {eid for eid, dob, _ in babies if dob and dob >= ts}
    trial_sids = trial_mothers | {x[0] for x in scr if x[2] is None or x[2] >= ts}
    queries = [(q.site_name, q.status, q.first_seen_at, q.due_at, q.resolved_at or q.confirmed_at)
               for q in db.query(DataQuery.site_name, DataQuery.status, DataQuery.first_seen_at, DataQuery.due_at,
                                 DataQuery.resolved_at, DataQuery.confirmed_at, DataQuery.record_type,
                                 DataQuery.record_key)
               .filter(DataQuery.site_name.in_(list(sites)))
               if is_trial_record(q.record_type, q.record_key, trial_eids, trial_sids)]
    return {
        "start": start, "end": end, "today": today, "trial_start": ts, "live_sites": live,
        "consort": cons, "consented": consented, "refused": refused,
        "site": site, "enrolled_period": sum(1 for _, dob, _ in born if dob and dob >= start),
        "n_babies": len(born), "forecast": fc, "graph": graph(dobs, ts, end, fc),
        "outcome_totals": om.totals(om_rows),
        "ae": ae_rows(events, len(born), start, end),
        "saes": groups, "sae_rows": sae_rows(groups, start, end, site_of),
        "prev": prev, "monthly": monthly_by_site(born, ts, end),
        "death_gap": unrecorded_deaths(groups, om_rows, end),
        "completeness": completeness_rows(queries, om_rows, start, end, live),
    }
