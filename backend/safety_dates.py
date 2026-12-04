"""Date rules for the safety forms: AE list, SAE list, Form Y (PI 2026-12-04).

Every date must be a real date and lie between the baby's date of birth and
today (India). Start / onset dates also cannot be after the end of stay
(death, discharge, back-referral or LAMA: stay_end.py). End dates may be
after discharge (an AE can outlast the stay) but not after a death in
hospital (PI 2026-12-04). Notification and signature dates may be later
(paperwork). An end date cannot be before its
start date, and a notification, report or death date cannot be before the
event started. Grade 5 (death) needs a baby who died.

Prospective, like the earlier AE date rule (PI 2026-11-07): only a new row,
or a date this save changed, is checked, so rows saved before do not block a
save. The web pages show the same rules (utils/safetyDates.js) and limit
their calendars.
"""
from __future__ import annotations

from datetime import date
from typing import Optional

BAD = object()   # a date that is not a real 20xx date ("2-10-30")


def to_day(v):
    """'YYYY-MM-DD' or 'YYYY-MM-DDTHH:MM' -> date; None when blank; BAD when
    not a real date from 2000 on."""
    s = str(v or "").strip()
    if not s:
        return None
    try:
        d = date.fromisoformat(s[:10])
    except ValueError:
        return BAD
    return d if d.year >= 2000 else BAD


def fmt(d: date) -> str:
    return d.strftime("%d/%m/%Y")


def limits(db, enrollment_id: str) -> dict:
    """{dob, end, died, today} for one baby."""
    from clinical_time import clinical_today
    from models import BirthResuscitation
    from stay_end import stay_end

    br = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == enrollment_id).first()
    end = stay_end(db, enrollment_id)
    return {
        "dob": br.date_of_birth if br and br.date_of_birth else None,
        "end": end["date"] if end else None,
        "died": bool(end and end["died"]),
        "today": clinical_today(),
    }


def problems(values: dict, rules: list, lim: dict, changed: Optional[set] = None) -> list[str]:
    """values: {field: raw}; rules: [(field, label, kind, start_field)] where
    kind is "event" (DOB..end of stay..today), "end" (DOB..death in
    hospital..today) or "paper" (DOB..today) and
    start_field names the date it cannot be before (or None). changed: fields
    to check (None = all). Returns plain-English problems."""
    out = []
    dob, end, today = lim.get("dob"), lim.get("end"), lim.get("today")
    gone = "died" if lim.get("died") else "left the hospital"
    days = {f: to_day(values.get(f)) for f, *_ in rules}
    labels = {f: label for f, label, *_ in rules}
    for field, label, kind, start_field in rules:
        if changed is not None and field not in changed:
            continue
        d = days[field]
        if d is None:
            continue
        if d is BAD:
            out.append(f"{label} is not a real date (use dd/mm/yyyy)")
            continue
        if dob and d < dob:
            out.append(f"{label} {fmt(d)} is before the date of birth {fmt(dob)}")
        elif start_field and isinstance(days.get(start_field), date) and d < days[start_field]:
            out.append(f"{label} {fmt(d)} is before the {labels[start_field].lower()} {fmt(days[start_field])}")
        elif (kind == "event" or (kind == "end" and lim.get("died"))) and end and d > end:
            out.append(f"{label} {fmt(d)} is after {fmt(end)}, when the baby {gone}")
        elif today and d > today:
            out.append(f"{label} {fmt(d)} is in the future")
    return out


def changed_fields(new: dict, old: Optional[dict], fields) -> set:
    if not old:
        return set(fields)
    return {f for f in fields if str(new.get(f) or "")[:16] != str(old.get(f) or "")[:16]}


def refuse(msgs: list[str]) -> None:
    if msgs:
        from fastapi import HTTPException
        raise HTTPException(status_code=422, detail=" ".join(msgs))


# ---- AE list ---------------------------------------------------------------
AE_RULES = [("start_date", "Start date", "event", None),
            ("end_date", "End date", "end", "start_date")]


def ae_problems(rows, before, lim) -> list[str]:
    old = {e.get("row_id"): e for e in before or [] if isinstance(e, dict) and e.get("row_id")}
    out = []
    for i, e in enumerate(rows or [], start=1):
        if not isinstance(e, dict):
            continue
        prev = old.get(e.get("row_id"))
        ch = changed_fields(e, prev, ("start_date", "end_date"))
        msgs = problems(e, AE_RULES, lim, ch)
        if ch and to_day(e.get("end_date")) and not to_day(e.get("start_date")):
            msgs.append("an end date needs a start date")
        grade_new = prev is None or str(prev.get("grade") or "") != str(e.get("grade") or "")
        if grade_new and str(e.get("grade") or "").strip() == "5" and not lim.get("died"):
            msgs.append("grade 5 means death, but this baby has no death recorded (Form H or Helper 5)")
        # PI 2026-12-04: an AE that led to the death did not end, and an
        # ongoing AE has no end date
        if ch or grade_new or (prev or {}).get("ongoing") != e.get("ongoing"):
            if to_day(e.get("end_date")) and str(e.get("description") or "").strip().lower().startswith("death"):
                msgs.append("death has no end date: leave it empty")
            elif to_day(e.get("end_date")) and str(e.get("grade") or "").strip() == "5":
                msgs.append("grade 5 (death): leave the end date empty, the event is ongoing at death")
            elif to_day(e.get("end_date")) and str(e.get("ongoing") or "").strip():
                msgs.append("it is ticked ongoing: remove the end date or untick ongoing")
        out += [f"Adverse event row {i}: {m}." for m in msgs]
    return out


# ---- SAE list --------------------------------------------------------------
SAE_LIST_RULES = [
    ("start_date", "Start date", "event", None),
    ("end_date", "End date", "end", "start_date"),
    ("notification_24h", "24-h notification date", "paper", "start_date"),
    ("notify_initial", "Initial notification date", "paper", "start_date"),
    ("notify_10d", "14-day notification date", "paper", "start_date"),
    ("notify_resolution", "Resolution notification date", "paper", "start_date"),
]


def sae_list_problems(rows, before, lim) -> list[str]:
    old = {r.get("row_id"): r for r in before or [] if isinstance(r, dict) and r.get("row_id")}
    fields = [f for f, *_ in SAE_LIST_RULES]
    out = []
    for i, r in enumerate(rows or [], start=1):
        if not isinstance(r, dict):
            continue
        prev = old.get(r.get("row_id"))
        ch = changed_fields(r, prev, fields)
        msgs = problems(r, SAE_LIST_RULES, lim, ch)
        if (ch or (prev or {}).get("ongoing") != r.get("ongoing")) and to_day(r.get("end_date")) \
                and str(r.get("ongoing") or "").strip():
            msgs.append("it is ongoing: remove the end date or untick ongoing")
        out += [f"SAE row {i}: {m}." for m in msgs]
    return out


# ---- Form Y ----------------------------------------------------------------
FORM_Y_RULES = [
    ("onset_datetime", "Onset date", "event", None),
    ("end_datetime", "End date", "end", "onset_datetime"),
    ("report_date", "Report date", "paper", "onset_datetime"),
    ("date_of_death", "Date of death", "paper", "onset_datetime"),
    ("reporter_date", "Reporter's date", "paper", "onset_datetime"),
    ("investigator_date", "Investigator's date", "paper", "onset_datetime"),
]


FORM_Y_EVENT_RULES = [("onset_datetime", "Onset date", "event", None),
                      ("end_datetime", "End date", "end", "onset_datetime")]


def form_y_problems(payload: dict, record, lim) -> list[str]:
    events = payload.get("events") if payload.get("multi_sae") and isinstance(payload.get("events"), list) else []
    # "Several SAEs": onset / end are each SAE's own (checked below); the
    # report's are only the summary of them
    rules = [r for r in FORM_Y_RULES if not (events and r[0] in ("onset_datetime", "end_datetime"))]
    fields = [f for f, *_ in rules]
    old = {f: getattr(record, f, None) for f in fields} if record is not None else None
    out = [f"Form Y: {m}." for m in problems(payload, rules, lim, changed_fields(payload, old, fields))]
    # several SAEs in one report (PI 2026-12-04): each SAE's own onset / end
    if events:
        old_ev = {e.get("row_id"): e for e in (getattr(record, "events", None) or []) if isinstance(e, dict)}
        efields = [f for f, *_ in FORM_Y_EVENT_RULES]
        for i, e in enumerate(events, start=1):
            if not isinstance(e, dict):
                continue
            ch = changed_fields(e, old_ev.get(e.get("row_id")), efields)
            out += [f"Form Y SAE {i} ({e.get('term') or 'SAE'}): {m}."
                    for m in problems(e, FORM_Y_EVENT_RULES, lim, ch)]
    return out
