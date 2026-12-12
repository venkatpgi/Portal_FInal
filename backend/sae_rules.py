"""Form Y rules (PI 2026-10-31), shared by the save endpoints, the Word report
and the site summary.

Causality (items 19, 20): not asked on an Initial report, optional on a
Follow-up, required on a Final. An Initial report saved before this rule keeps
what it holds.

Death: one report per SAE. A fatal SAE is reported once, as "<SAE>, Death"
(worked out when shown, the diagnosis stays as typed). A death from an SAE
already reported is a Follow-up or Final of that SAE. An unrelated death is a
separate report, so a report marked fatal must be about the death.

Several SAEs in one report (PI 2026-12-04): a cluster of SAEs that happen
together or back to back, often ending in death, is one report listing every
SAE (`events`). The reporter chooses the format (`multi_sae`): "One SAE" is
the single-SAE form; "Several SAEs" gives each SAE its own term, onset, end or
"ongoing", seriousness, grade, action taken, outcome and causality. "Death"
ticked under an SAE's seriousness means that SAE led to the death. Such an event did not end: it is "ongoing at death" and takes no end
date. A report saved before is read as one event (report_events). The single
fields (diagnosis, onset, end, severity, causality ...) are filled from the
events on save (summarize), so everything that reads them keeps working; the
SAE list gets one row per event.
"""
from datetime import date, timedelta
from types import SimpleNamespace

from ae_terms import term_of

CAUSALITY_FIELDS = ("causality", "sponsor_causality")
CAUSALITY_PENDING = "To be provided in the final report"


ONGOING = "ongoing"
AT_DEATH = "ongoing_at_death"
STATUS_LABEL = {ONGOING: "Ongoing", AT_DEATH: "Ongoing at death"}
GRADE_LABELS = {"1": "Grade 1 — Mild", "2": "Grade 2 — Moderate", "3": "Grade 3 — Severe",
                "4": "Grade 4 — Life-threatening", "5": "Grade 5 — Death"}
# strongest last: the report-level value is the strongest of its events
CAUSALITY_ORDER = ["Not Related (Clearly extraneous)", "Unlikely (Doubtfully related)",
                   "Possible (May be related)", "Probable (Likely related)", "Definite (Clearly related)"]
SPONSOR_ORDER = ["Unrelated", "Awaiting sponsor assessment", "Related"]


def is_death_term(term) -> bool:
    """An SAE written as "Death" (e.g. the portal's draft row, or a death of
    unknown cause): death is an outcome, not an event with an onset and an
    end (PI 2026-12-04). It has its date of death only."""
    import re
    return bool(re.match(r"\s*death\b", str(term or ""), re.I))


def _get(sae, k):
    return sae.get(k) if isinstance(sae, dict) else getattr(sae, k, None)


def _txt(v) -> str:
    return str(v or "").strip()


def grade_of(severity) -> str:
    import re
    m = re.search(r"([1-5])", _txt(severity))
    return m.group(1) if m else ""


def _strongest(values, order):
    vals = [v for v in values if _txt(v)]
    if not vals:
        return None
    return max(vals, key=lambda v: order.index(v) if v in order else -1)


def report_events(sae) -> list[dict]:
    """The SAEs in a report: its events, or (a report saved before 4 Dec 2026)
    one event made from the single fields."""
    ev = _get(sae, "events")
    if isinstance(ev, list) and any(isinstance(e, dict) and _txt(e.get("term")) for e in ev):
        return [e for e in ev if isinstance(e, dict) and _txt(e.get("term"))]
    term = _txt(_get(sae, "diagnosis"))
    if not term:
        return []
    fatal = is_fatal(SimpleNamespace(seriousness=_get(sae, "seriousness"), outcome=_get(sae, "outcome")))
    led = bool(fatal and _get(sae, "death_from_event"))
    linked = _get(sae, "linked_ae") if isinstance(_get(sae, "linked_ae"), dict) else None
    if is_death_term(term):
        when = _get(sae, "date_of_death") or _get(sae, "onset_datetime")
        return [{"row_id": "legacy", "term": term, "definition_no": None, "linked_ae": linked,
                 "onset_datetime": when, "end_datetime": None, "ongoing": None, "grade": "5",
                 "outcome": "Fatal", "led_to_death": True, "causality": _get(sae, "causality"),
                 "sponsor_causality": _get(sae, "sponsor_causality"), "seriousness": ["Death"],
                 "action_taken": _get(sae, "action_taken")}]
    return [{
        "row_id": "legacy", "term": term, "definition_no": (linked or {}).get("definition_no"),
        "linked_ae": linked, "onset_datetime": _get(sae, "onset_datetime"),
        "end_datetime": None if led else _get(sae, "end_datetime"),
        "ongoing": AT_DEATH if led else (ONGOING if _get(sae, "ongoing") else None),
        "grade": grade_of(_get(sae, "severity")), "outcome": _get(sae, "outcome"),
        "led_to_death": led, "causality": _get(sae, "causality"),
        "sponsor_causality": _get(sae, "sponsor_causality"),
        "seriousness": list(_get(sae, "seriousness") or []) if isinstance(_get(sae, "seriousness"), list) else [],
        "action_taken": _get(sae, "action_taken"),
    }]


def led_to_death(e) -> bool:
    """An SAE led to the death: "Death" ticked under its seriousness (or the flag)."""
    ser = e.get("seriousness") if isinstance(e.get("seriousness"), list) else []
    return bool(e.get("led_to_death")) or "Death" in ser


def check_events(events, fatal: bool) -> str | None:
    """Refusal for a report's event list, or None."""
    named = [e for e in events if _txt(e.get("term"))]
    if not named:
        return "List at least one SAE (its term) in the report."
    for i, e in enumerate(events, start=1):
        if not _txt(e.get("term")) and any(_txt(v) for k, v in e.items() if k not in ("row_id", "ongoing")):
            return f"SAE {i}: enter the term (what the SAE is) or remove the row."
        if is_death_term(e.get("term")) and _txt(e.get("end_datetime")):
            return f"SAE {i} is the death itself: it has its date of death only, no end date."
        if led_to_death(e) and _txt(e.get("end_datetime")):
            return (f"SAE {i} ({_txt(e.get('term'))}) led to the death: leave its end date empty. "
                    "It did not end; it is recorded as ongoing at death.")
        if e.get("ongoing") == ONGOING and _txt(e.get("end_datetime")):
            return f"SAE {i} ({_txt(e.get('term'))}) is ticked ongoing: remove its end date, or untick ongoing."
    led = [e for e in named if led_to_death(e)]
    if fatal and not led:
        return ("This report is marked as a death: tick \"Death\" under the seriousness of the SAE(s) that caused it. "
                "If none of these SAEs caused the death, remove Death and Fatal here and report the death separately.")
    if not fatal and led:
        return "An SAE has \"Death\" ticked, but the report is not marked Death / Fatal."
    return None


def _grade_text(g: str) -> str:
    return GRADE_LABELS.get(g, "not chosen")


def death_grade_problems(sae) -> list[str]:
    """Grade and outcome that do not fit a death (gap list 2026-12-11, A1): a
    death is Grade 5 (Death) with outcome Fatal, and Grade 5 is only for an
    SAE that led to the death. Warned on the form and raised as a data query
    (SAE_DEATH_GRADE_OUTCOME); never refused. "Ongoing" is not a problem: the
    SAE that led to the death is recorded as ongoing at death (PI 2026-12-04).
    Same rule as frontend utils/saeDeathCheck.js and the app's
    lib/utils/sae_death_check.dart."""
    ev = _get(sae, "events")
    several = isinstance(ev, list) and any(isinstance(e, dict) and _txt(e.get("term")) for e in ev)
    fatal = is_fatal(SimpleNamespace(seriousness=_get(sae, "seriousness"), outcome=_get(sae, "outcome")))
    events = report_events(sae)
    out = []
    for i, e in enumerate(events, start=1):
        term = _txt(e.get("term"))
        who = f"SAE {i} ({term})" if several else f"The SAE ({term})"
        died = led_to_death(e) or is_death_term(term) or (not several and fatal)
        g = "5" if is_death_term(term) else grade_of(e.get("grade"))
        outcome = _txt(e.get("outcome")) or ("Fatal" if several and died else "")
        if died and g != "5":
            out.append(f"{who} led to the death but its grade is {_grade_text(g)}: a death is Grade 5 — Death.")
        if died and outcome != "Fatal":
            out.append(f"{who} led to the death but its outcome is {outcome or 'not chosen'}: the outcome of a death is Fatal.")
        if not died and g == "5":
            out.append(f"{who} is Grade 5 — Death, but it is not marked as leading to the death: "
                       "tick Death, or choose a lower grade.")
    return out


def summarize(payload: dict) -> None:
    """Fill the single fields of a report from its events (in place)."""
    events = [e for e in payload.get("events") or [] if isinstance(e, dict) and _txt(e.get("term"))]
    if not events:
        payload["events"] = None
        return
    for e in events:
        ser = [x for x in (e.get("seriousness") or []) if x] if isinstance(e.get("seriousness"), list) else []
        if led_to_death(e) and "Death" not in ser:
            ser = ["Death", *ser]
        if is_death_term(e.get("term")):        # death itself: its date, no onset / end
            ser = ["Death"]
            e.update(onset_datetime=payload.get("date_of_death") or e.get("onset_datetime"),
                     end_datetime=None, ongoing=None, grade="5")
        e["seriousness"] = ser
        e["led_to_death"] = "Death" in ser
        if e["led_to_death"] and not is_death_term(e.get("term")):
            e.update(ongoing=AT_DEATH, end_datetime=None, outcome="Fatal")
        elif e["led_to_death"]:
            e["outcome"] = "Fatal"
        elif e.get("ongoing") == AT_DEATH:
            e["ongoing"] = ONGOING
        if e.get("ongoing"):
            e["end_datetime"] = None
        g = grade_of(e.get("grade"))
        e["grade"] = g or None
    payload["events"] = events
    payload["diagnosis"] = "; ".join(_txt(e["term"]) for e in events)
    onsets = sorted(_txt(e.get("onset_datetime")) for e in events if _txt(e.get("onset_datetime")))
    payload["onset_datetime"] = onsets[0] if onsets else None
    open_ = [e for e in events if e.get("ongoing") or not _txt(e.get("end_datetime"))]
    ends = sorted(_txt(e.get("end_datetime")) for e in events if _txt(e.get("end_datetime")))
    payload["end_datetime"] = ends[-1] if ends and not open_ else None
    payload["ongoing"] = any(e.get("ongoing") for e in events)
    grades = [e["grade"] for e in events if e.get("grade")]
    if grades:
        payload["severity"] = GRADE_LABELS[max(grades)]
    payload["causality"] = _strongest([e.get("causality") for e in events], CAUSALITY_ORDER)
    payload["sponsor_causality"] = _strongest([e.get("sponsor_causality") for e in events], SPONSOR_ORDER)
    payload["linked_ae"] = next((e["linked_ae"] for e in events if isinstance(e.get("linked_ae"), dict)), None)
    payload["death_from_event"] = True if any(e.get("led_to_death") for e in events) else None
    # report-level seriousness / outcome / action: what the SAEs say together
    union = []
    for e in events:
        union += [x for x in e["seriousness"] if x not in union]
    payload["seriousness"] = union
    outcomes = {_txt(e.get("outcome")) for e in events if _txt(e.get("outcome"))}
    payload["outcome"] = "Fatal" if payload["death_from_event"] else (outcomes.pop() if len(outcomes) == 1 else None)
    actions = []
    for e in events:
        if _txt(e.get("action_taken")) and e["action_taken"] not in actions:
            actions.append(e["action_taken"])
    payload["action_taken"] = "; ".join(actions) or None


def is_fatal(sae) -> bool:
    """Fatal SAE: "Death" ticked under seriousness OR outcome "Fatal"."""
    seriousness = sae.seriousness if isinstance(sae.seriousness, list) else []
    return "Death" in seriousness or (getattr(sae, "outcome", None) or "") == "Fatal"


def event_title(diagnosis, fatal: bool) -> str:
    """The event as reported: "NEC, Death" for a fatal SAE."""
    dx = (diagnosis or "").strip()
    if not fatal or "death" in dx.lower():
        return dx
    return f"{dx}, Death" if dx else "Death"


def list_row(sae) -> dict:
    """The SAE list row of a one-event report (kept for callers that want one)."""
    return list_rows(sae)[0]


def list_rows(sae) -> list[dict]:
    """SAE list rows for a saved Initial report, one per SAE in it (PI
    2026-12-04); their deadlines start here. The SAE that led to the death
    comes first and is named "<SAE>, Death"."""
    fallback = (_get(sae, "date_of_death") or _get(sae, "report_date") or "")[:10] or None
    rows = []
    for e in report_events(sae) or [{"term": _get(sae, "diagnosis") or "Death", "led_to_death": is_fatal(sae)}]:
        linked = e.get("linked_ae") if isinstance(e.get("linked_ae"), dict) else {}
        rows.append({
            "sae": event_title(e.get("term"), bool(e.get("led_to_death"))),
            "definition_no": e.get("definition_no") or linked.get("definition_no"),
            "start_date": (_txt(e.get("onset_datetime"))[:10] or fallback),
            "end_date": None if is_death_term(e.get("term")) else (_txt(e.get("end_datetime"))[:10] or None),
            "ongoing": None if is_death_term(e.get("term")) else STATUS_LABEL.get(e.get("ongoing")),
            "report_id": _get(sae, "id"),
        })
    return sorted(rows, key=lambda r: not r["sae"].endswith(", Death"))


def report_title(sae) -> str:
    """All SAEs of a report, the one(s) that led to the death as "<SAE>, Death"."""
    events = report_events(sae)
    if len(events) <= 1:
        return event_title(_get(sae, "diagnosis"), is_fatal(sae))
    return "; ".join(event_title(e.get("term"), bool(e.get("led_to_death"))) for e in events)


def _base(name) -> str:
    return (name or "").lower().replace(", death", "").strip()


def filled_rows(rows) -> list:
    return [r for r in rows or [] if isinstance(r, dict) and any(v for k, v in r.items() if k != "row_id")]


def on_list(rows, row: dict) -> bool:
    """Already listed: same event name, or the same name before ", Death" was added."""
    return any(_base(r.get("sae")) == _base(row["sae"]) for r in filled_rows(rows))


def add_all_to_list(rows, new_rows) -> list:
    out = filled_rows(rows)
    for r in new_rows:
        out = add_to_list(out, r)
    return out


NOTIFY_FIELDS = ("notification_24h", "notify_initial", "notify_10d", "notify_resolution")


def is_draft_death(r) -> bool:
    """The "Death" row the portal adds to the SAE list after a death."""
    return _base(r.get("sae")) == "death" and not str(r.get("sae") or "").lower().endswith(", death") \
        and str(r.get("sae") or "").strip().lower() == "death"


def draft_death_typed(r) -> bool:
    """Something typed into a draft "Death" row beyond its start date."""
    return any(str(r.get(f) or "").strip() for f in (*NOTIFY_FIELDS, "end_date", "definition_no"))


def add_to_list(rows, row: dict) -> list:
    """rows with this report's SAE (PI 2026-10-31, 2026-12-04).

    Not listed yet: a draft "Death" row takes the SAE's name, else a new row.
    Listed under its plain name and this report says it led to the death
    (row "<SAE>, Death"): that row is renamed "<SAE>, Death", marked "Ongoing at
    death" and loses its end date (keeping its start and notification dates),
    and the draft "Death" row goes, unless something was typed into it (then
    it stays and the SAE list page asks the site to merge it by hand)."""
    out = filled_rows(rows)
    fatal = str(row.get("sae") or "").lower().endswith(", death")
    if on_list(out, row):
        if not fatal or _base(row["sae"]) == "death":
            return out
        hit = next((r for r in out if _base(r.get("sae")) == _base(row["sae"])), None)
        if hit is None or str(hit.get("sae") or "").lower().endswith(", death"):
            return out
        renamed = {**hit, "sae": row["sae"], "ongoing": "Ongoing at death", "end_date": None,
                   "report_id": hit.get("report_id") or row.get("report_id")}
        if not renamed.get("definition_no") and row.get("definition_no"):
            renamed["definition_no"] = row["definition_no"]
        return [renamed if x is hit else x for x in out
                if not (is_draft_death(x) and not draft_death_typed(x))]
    for r in out:
        if is_draft_death(r):
            named = {**r, "sae": row["sae"], "definition_no": r.get("definition_no") or row.get("definition_no"),
                     "report_id": r.get("report_id") or row.get("report_id")}
            if fatal:
                named.update(ongoing="Ongoing at death", end_date=None)
            return [named if x is r else x for x in out]
    return [*out, row]


DETAIL_REPORT_DAYS = 14
WARN_DAYS = 3


def _day(v):
    try:
        return date.fromisoformat(str(v)[:10]) if v else None
    except ValueError:
        return None


def fourteen_day_items(rows, today: date) -> list[dict]:
    """SAE list rows whose 14-day report is due within WARN_DAYS or overdue. The
    report date is the list's "14 days" field (column notify_10d, once labelled
    10 days)."""
    out = []
    for r in filled_rows(rows):
        start = _day(r.get("start_date"))
        if not start or str(r.get("notify_10d") or "").strip():
            continue
        due = start + timedelta(days=DETAIL_REPORT_DAYS)
        if today >= due - timedelta(days=WARN_DAYS):
            out.append({"sae": r.get("sae") or "SAE", "due": due, "overdue": today > due})
    return out


def mark_14_day(rows, record) -> list | None:
    """A saved Follow-up or Final report fills its row's 14-day date. None if no change."""
    if record.report_type not in ("Follow-up", "Final") or not _day(record.report_date):
        return None
    names = {_base(e.get("term")) for e in report_events(record)} - {""}
    changed = False
    out = []
    for r in rows or []:
        if isinstance(r, dict) and _base(r.get("sae")) in names and not str(r.get("notify_10d") or "").strip():
            r = {**r, "notify_10d": str(record.report_date)[:10]}
            changed = True
        out.append(r)
    return out if changed else None


def unreported_sae(events, reports) -> list[str]:
    """AE rows answered Converted to SAE = Yes with no Form Y report for them."""
    def keys(x):
        return {k for k in (term_of(x), _base(x.get("description"))) if k}

    filed = set()
    fatal = False
    for r in reports or []:
        if not (r.diagnosis or "").strip():
            continue
        fatal = fatal or is_fatal(r)
        filed |= keys({"description": r.diagnosis})
        if isinstance(r.linked_ae, dict):
            filed |= keys(r.linked_ae)
        for e in report_events(r):            # every SAE of a multi-SAE report
            filed |= keys({"description": e.get("term"), "definition_no": e.get("definition_no")})
            if isinstance(e.get("linked_ae"), dict):
                filed |= keys(e["linked_ae"])
    out = []
    for e in events or []:
        if not isinstance(e, dict) or str(e.get("converted_to_sae") or "").strip() != "Yes":
            continue
        name = (e.get("description") or e.get("definition_no") or "AE").strip()
        if keys(e) & filed or (fatal and "death" in name.lower()):
            continue
        out.append(" ".join(name.split()))
    return out


def apply_rules(payload: dict, old=None) -> str | None:
    """Fix up a Form Y payload before saving; returns a refusal message or None.
    old: the saved report on an update."""
    fatal = is_fatal(SimpleNamespace(seriousness=payload.get("seriousness"), outcome=payload.get("outcome")))
    events = payload.get("events") if payload.get("multi_sae") else None
    if not payload.get("multi_sae"):
        payload["events"] = None             # "One SAE" format: the single fields are the SAE
    if isinstance(events, list) and events:
        evs = [e for e in events if isinstance(e, dict)]
        fatal = any(led_to_death(e) for e in evs)   # Death under an SAE's seriousness
        refusal = check_events(evs, fatal)
        if refusal:
            return refusal
        summarize(payload)
        old_ev = {e.get("row_id"): e for e in report_events(old)} if old is not None else {}
        if payload.get("report_type") == "Initial":      # causality: not asked on an Initial report
            for e in payload["events"]:
                prev = old_ev.get(e.get("row_id")) or {}
                for f in CAUSALITY_FIELDS:
                    e[f] = prev.get(f)
            summarize(payload)
        elif payload.get("report_type") == "Final":
            gaps = [f"SAE {i} ({_txt(e.get('term'))})" for i, e in enumerate(payload["events"], start=1)
                    if not (_txt(e.get("causality")) and _txt(e.get("sponsor_causality")))]
            if gaps:
                return ("A Final report needs Causality (item V) and Causality by Sponsor (item 20) for every SAE: "
                        + ", ".join(gaps) + ".")
        return None
    if fatal and payload.get("death_from_event") is False:
        return ("This report is marked as a death, but the death did not come from this SAE. Remove Death and "
                "Fatal here, and file a separate SAE report for the death.")
    if is_death_term(payload.get("diagnosis")):           # the death itself: no onset / end
        if _txt(payload.get("end_datetime")):
            return "This SAE is the death itself: it has its date of death only, no end date."
        payload["onset_datetime"] = payload.get("date_of_death") or payload.get("onset_datetime")
        payload["ongoing"] = False
    elif fatal and payload.get("death_from_event") is True:
        if _txt(payload.get("end_datetime")):
            return ("This SAE led to the death: leave its end date empty. It did not end; it is recorded as "
                    "ongoing at death.")
        payload["ongoing"] = True            # PI 2026-12-04: ongoing at death
    if not fatal:
        payload["death_from_event"] = None

    report_type = payload.get("report_type")
    if report_type == "Initial":
        for f in CAUSALITY_FIELDS:
            payload[f] = getattr(old, f, None)
    elif report_type == "Final":
        missing = [label for f, label in (("causality", "Causality (item V)"),
                                          ("sponsor_causality", "Causality by Sponsor (item 20)"))
                   if not (payload.get(f) or "").strip()]
        if missing:
            return f"A Final report needs {' and '.join(missing)}."
    return None
