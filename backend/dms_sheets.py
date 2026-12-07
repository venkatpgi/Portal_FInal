"""Which DMS sheets can be opened, and for what (PI 2026-11-03, 2026-12-01).

New readings go on the current sheet (today's from 08:00, yesterday's
before 08:00) and on the OPEN_PAST_SHEETS sheets before it (PI 2026-12-01:
staff fill missed readings late, as on the Helpers). Older sheets, from the
first sheet to the end of stay, open for corrections only: saved readings can
be edited or removed, nothing added. Any sheet, recent or older,
closes once any of that day's Helper 2 / 4 / 5 days is locked (Submit),
because the DMS has then been signed off into the CRF; an active Override &
Unlock on the locked Helper day reopens it. Day N = date of birth + N - 1,
as in stay_end.py. Corrections are kept in the audit log (audit_trail.py).
"""
from __future__ import annotations

import json
from datetime import date, datetime, timedelta

from fastapi import HTTPException

CUTOFF_HOUR = 8          # = MML_DROPDOWN_CUTOFF_HOUR in datetime.js
HELPERS = ("Helper 2", "Helper 3", "Helper 4")
META = ("id", "date", "time", "slot_time")   # as hasEntryData in MinimalMonitoringLog.jsx


OPEN_PAST_SHEETS = 5     # sheets before the current one that still take new readings (PI 2026-12-01)


def current_dates(now: datetime) -> list[date]:
    """The current sheet(s), open whatever else applies (as before 2026-12-01):
    today, and yesterday until 08:00."""
    today = now.date()
    return [today - timedelta(days=1), today] if now.hour < CUTOFF_HOUR else [today]


def open_dates(now: datetime) -> list[date]:
    """Sheets that take new readings: the current sheet and the 5 before it.
    Today's calendar date stays in the list before 08:00 because readings
    after midnight on the current sheet are stored on the next date's record."""
    today = now.date()
    current = today - timedelta(days=1) if now.hour < CUTOFF_HOUR else today
    dates = [current - timedelta(days=k) for k in range(OPEN_PAST_SHEETS, -1, -1)]
    if today not in dates:
        dates.append(today)
    return dates


def sheet_mode(on: date, now: datetime, dob: date | None, end: date | None, locked_by: list[str]) -> dict:
    """{mode: open | correction | closed, reason}. locked_by: Helpers whose day for `on` is locked.
    The current sheet is always open (PI 2026-11-03). One of the 5 sheets
    before it is open unless it is closed (before the first sheet, after the
    end of stay, Helper day locked) -- PI 2026-12-01."""
    if on in current_dates(now):
        return {"mode": "open", "reason": None}
    if on > now.date():
        return {"mode": "closed", "reason": "This date is in the future."}
    if dob and on < dob:
        return {"mode": "closed", "reason": "This date is before the baby's first sheet (birth)."}
    if end and on > end:
        return {"mode": "closed", "reason": "This date is after the end of stay."}
    if locked_by:
        return {"mode": "closed",
                "reason": f"{', '.join(locked_by)} for this day {'is' if len(locked_by) == 1 else 'are'} locked. "
                          "Ask the Global PI to unlock the Helper day to correct it."}
    if on in open_dates(now):
        return {"mode": "open", "reason": None}
    return {"mode": "correction", "reason": None}


def _locked(row, now_utc: datetime) -> bool:
    if not row or row.submission_status != "submitted":
        return False
    return not (row.override_unlocked_until and row.override_unlocked_until > now_utc)


def locked_helpers(db, enrollment_id: str, dob: date | None) -> dict[date, list[str]]:
    """{calendar date: [Helper names locked that day]}."""
    from models import InfectGIHemaDayLog, MetabRenalVascEyeDayLog, RespCVNeuroDayLog
    if not dob:
        return {}
    now_utc = datetime.utcnow()
    out: dict[date, list[str]] = {}
    for name, model in zip(HELPERS, (RespCVNeuroDayLog, InfectGIHemaDayLog, MetabRenalVascEyeDayLog)):
        for row in db.query(model).filter(model.enrollment_id == enrollment_id,
                                          model.submission_status == "submitted"):
            if row.nicu_day and _locked(row, now_utc):
                out.setdefault(dob + timedelta(days=row.nicu_day - 1), []).append(name)
    return out


def _context(db, enrollment_id: str):
    from models import BirthResuscitation
    from stay_end import stay_end
    from sheet_day import first_sheet_for
    br = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == enrollment_id).first()
    # "dob" in this module = the FIRST SHEET date (PI 2026-11-30): the date of
    # birth, or the night sheet before it for a birth before 08:00.
    dob = first_sheet_for(br)
    end = stay_end(db, enrollment_id)
    return dob, (end["date"] if end else None)


def sheet_dates(db, enrollment_id: str, now: datetime) -> list[dict]:
    """Every sheet from the date of birth (or the open dates without one) to the
    end of stay or today, newest first, closed ones included with the reason."""
    dob, end = _context(db, enrollment_id)
    locks = locked_helpers(db, enrollment_id, dob)
    # The newest sheet is the CURRENT one: before 08:00 today's sheet has not
    # started, so it is not listed (PI 2026-12-02: night readings typed on the
    # "today" sheet vanished from view -- they belong to yesterday's sheet).
    # Saves to today's record before 08:00 are still accepted (check_sheet).
    current = now.date() - timedelta(days=1) if now.hour < CUTOFF_HOUR else now.date()
    last = min(current, end) if end else current
    first = dob or open_dates(now)[0]
    out, d = [], last
    while d >= first:
        m = sheet_mode(d, now, dob, end, locks.get(d, []))
        out.append({"date": d.isoformat(), "mode": m["mode"], "reason": m["reason"]})
        d -= timedelta(days=1)
    return out


def check_sheet(db, enrollment_id: str, on_date: str, now: datetime) -> str:
    """Mode for a save to this sheet; raises 400/403 when the sheet is closed."""
    try:
        on = datetime.strptime(on_date, "%Y-%m-%d").date()
    except (TypeError, ValueError):
        raise HTTPException(status_code=400, detail="on_date must be YYYY-MM-DD")
    if on in current_dates(now):
        return "open"
    dob, end = _context(db, enrollment_id)
    m = sheet_mode(on, now, dob, end, locked_helpers(db, enrollment_id, dob).get(on, []))
    if m["mode"] == "closed":
        raise HTTPException(status_code=403 if "locked" in m["reason"] else 400, detail=m["reason"])
    return m["mode"]


def _parse(raw) -> dict:
    if isinstance(raw, dict):
        return raw
    try:
        out = json.loads(raw or "{}")
    except (TypeError, ValueError):
        return {}
    return out if isinstance(out, dict) else {}


def _has_value(entry) -> bool:
    return isinstance(entry, dict) and any(
        k not in META and v not in (None, "", [], False) for k, v in entry.items())


def combine_stored(*raws) -> dict:
    """One sheet's saved readings from several records. A sheet runs 08:00 to
    07:59, so its after-midnight readings may sit on the next date's record;
    the web sends them back with the sheet's save (PI 2026-12-06: a correction
    on an earlier sheet was refused as a "new reading" and stayed unsaved)."""
    out: dict = {}
    for raw in raws:
        for block, rows in _parse(raw).items():
            if isinstance(rows, list):
                out.setdefault(block, []).extend(rows)
    return out


def new_readings(stored_raw, incoming_raw) -> list[str]:
    """Readings in a save that the sheet does not already hold, as 'block time'."""
    stored = _parse(stored_raw)
    ids = {str(e.get("id")) for rows in stored.values() if isinstance(rows, list)
           for e in rows if isinstance(e, dict) and e.get("id")}
    same = {json.dumps(e, sort_keys=True) for rows in stored.values() if isinstance(rows, list)
            for e in rows if isinstance(e, dict)}
    out = []
    for block, rows in _parse(incoming_raw).items():
        for e in rows if isinstance(rows, list) else []:
            if not _has_value(e):
                continue
            if e.get("id") and str(e["id"]) in ids:
                continue
            if not e.get("id") and json.dumps(e, sort_keys=True) in same:
                continue
            out.append(f"{block} {e.get('time') or e.get('time_range') or ''}".strip())
    return out

FUTURE_GRACE_MIN = 5     # clock drift between a tablet and the server


def future_readings(record_date: str, incoming_raw, stored_raw, now: datetime) -> list[str]:
    """Times of readings in a save that have not happened yet (PI 2026-12-06:
    "Same as previous hour" had filled hours still to come). A clock time
    belongs to the sheet's NICU day: 08:00-23:59 on record_date, 00:00-07:59
    the next morning. A reading already saved unchanged is left alone, so old
    data never blocks a save."""
    try:
        day = datetime.strptime(str(record_date), "%Y-%m-%d").date()
    except (TypeError, ValueError):
        return []
    same = {json.dumps(e, sort_keys=True) for rows in _parse(stored_raw).values()
            if isinstance(rows, list) for e in rows if isinstance(e, dict)}
    limit = now + timedelta(minutes=FUTURE_GRACE_MIN)
    out = []
    for rows in _parse(incoming_raw).values():
        for e in rows if isinstance(rows, list) else []:
            if not _has_value(e) or json.dumps(e, sort_keys=True) in same:
                continue
            hm = str(e.get("time") or e.get("slot_time") or e.get("time_range") or "")[:5]
            try:
                t = datetime.strptime(hm, "%H:%M").time()
            except ValueError:
                continue
            try:    # the reading's own date when it has one: older records kept
                on = datetime.strptime(str(e.get("date"))[:10], "%Y-%m-%d").date()
            except ValueError:   # after-midnight readings under their calendar date
                on = day if t.hour >= CUTOFF_HOUR else day + timedelta(days=1)
            if datetime.combine(on, t) > limit:
                out.append(hm)
    return sorted(set(out))


def misplaced_readings(record_date: str, incoming_raw, stored_raw, dob: date | None,
                       tob=None) -> list[str]:
    """Readings in a save that cannot belong to this sheet (audit 2026-12-07):
    no time or a time that is not HH:MM, a date other than the sheet's day or
    the next morning (a reading dated another day slipped past the
    corrections-only rule for older sheets), or a time before birth. A reading
    already saved unchanged is left alone. Returns messages."""
    try:
        day = datetime.strptime(str(record_date), "%Y-%m-%d").date()
    except (TypeError, ValueError):
        return []
    same = {json.dumps(e, sort_keys=True) for rows in _parse(stored_raw).values()
            if isinstance(rows, list) for e in rows if isinstance(e, dict)}
    born = datetime.combine(dob, tob) if dob and tob else None
    out = []
    for rows in _parse(incoming_raw).values():
        for e in rows if isinstance(rows, list) else []:
            if not _has_value(e) or json.dumps(e, sort_keys=True) in same:
                continue
            raw_t = str(e.get("time") or e.get("slot_time") or e.get("time_range") or "")
            try:
                t = datetime.strptime(raw_t[:5], "%H:%M").time()
            except ValueError:
                out.append(f"A reading has no valid time ({raw_t or 'blank'}); enter it as HH:MM.")
                continue
            raw_d = str(e.get("date") or "")[:10]
            if raw_d:
                try:
                    on = datetime.strptime(raw_d, "%Y-%m-%d").date()
                except ValueError:
                    out.append(f"The reading at {raw_t[:5]} has an invalid date ({raw_d}).")
                    continue
                if on not in (day, day + timedelta(days=1)):
                    out.append(f"The reading at {raw_t[:5]} is dated {on:%d/%m/%Y}, which is not on this "
                               f"sheet ({day:%d/%m/%Y} 08:00 to the next morning 07:59).")
                    continue
            else:
                on = day if t.hour >= CUTOFF_HOUR else day + timedelta(days=1)
            if born and datetime.combine(on, t) < born:
                out.append(f"The reading at {raw_t[:5]} is before birth ({born:%d/%m/%Y %H:%M}).")
    return sorted(set(out))
