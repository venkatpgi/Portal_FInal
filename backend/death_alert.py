"""After a randomised baby's death (PI 2026-10-31).

Every death is an SAE. Staff write the report; the portal prepares it and
presses for it: Form Y, the AE form and the SAE list open pre-filled (drafts, nothing saved),
a banner shows the 24-hour deadline, and an email goes to the Site PI, Site
Scientists, Project Scientist and Global PI, with a reminder 12 hours later if
there is still no report. A death counts from Form H, Helper 5 or Form I,
wherever it was entered first.

The email goes from data_checks.run_checks, so it leaves about a minute after
the save, and the hourly run sends the reminder. Training has no
SES_SENDER_EMAIL and sends nothing. IDs only.

Correction (PI 2026-12-04, after a mistaken Helper 5 "Survived the day: No"
on 01-A-005): when a death that was alerted is no longer recorded, the same
recipients get one "Correction" email naming who changed the entry and when
(audit action RETRACTED). The alert and its reminder count per episode: a
death entered again after a correction is alerted again.
"""
from __future__ import annotations

import logging
import os
from datetime import date, datetime, timedelta
from html import escape

from sae_rules import event_title, is_fatal, on_list, report_events
from stay_end import stay_end

logger = logging.getLogger(__name__)

ALERT_TABLE = "death_alert"
REPORT_HOURS = 24
REMINDER_HOURS = 12
FORM_I_DEATHS = (("mortality_7_days", "mortality_7d"), ("mortality_28_days", "mortality_28d"), ("death36", "death36"),
                 ("death40", "death40"), ("death44", "death44"), ("mortality_in_hospital", "mortality_hospital"),
                 ("mortality_after_discharge", "mortality_after_discharge"))
PORTAL_URL = "https://portaltrial.in/form-y-sae/"


def form_i_death(so) -> tuple[bool, date | None, str | None]:
    """(died, date, time) from a Form I row."""
    for answer, prefix in FORM_I_DEATHS:
        if getattr(so, answer, None) is True:
            when = getattr(so, f"{prefix}_date", None)
            if when:
                return True, when, getattr(so, f"{prefix}_time", None)
    died = so is not None and any(getattr(so, a, None) is True for a, _ in FORM_I_DEATHS)
    return died, None, None


def report_due(when: date | None, at: str | None) -> datetime | None:
    if not when:
        return None
    clock = (at or "23:59")[:5]
    return datetime.fromisoformat(f"{when.isoformat()}T{clock}") + timedelta(hours=REPORT_HOURS)


def grade_5_on_form(events) -> bool:
    for e in events or []:
        if isinstance(e, dict) and (str(e.get("grade") or "").strip() == "5"
                                    or "death" in str(e.get("description") or "").lower()):
            return True
    return False


def has_death_report(reports) -> bool:
    return any((r.diagnosis or "").strip() and is_fatal(r) for r in reports)


def status(db, enrollment_id: str) -> dict:
    """{died, date, time, due, needs_report, needs_ae}. Only randomised babies."""
    from models import AdverseEvents, BirthResuscitation, SAEList, SAEReport, StudyOutcomes
    br = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == enrollment_id).first()
    none = {"died": False, "date": None, "time": None, "due": None, "needs_report": False, "needs_ae": False,
            "needs_list": False, "list_term": None}
    if not br or br.randomised is not True:
        return none
    end = stay_end(db, enrollment_id)
    so = (db.query(StudyOutcomes).filter(StudyOutcomes.enrollment_id == enrollment_id)
          .order_by(StudyOutcomes.id.desc()).first())
    died, when, at = form_i_death(so)
    if end and end["died"]:
        died, when, at = True, end["date"], end["time"] or at
    if not died:
        return none
    ae = db.query(AdverseEvents).filter(AdverseEvents.enrollment_id == enrollment_id).first()
    reports = db.query(SAEReport).filter(SAEReport.enrollment_id == enrollment_id,
                                         SAEReport.withdrawn_at.is_(None)).all()
    listing = db.query(SAEList).filter(SAEList.enrollment_id == enrollment_id).first()
    fatal = [r for r in reports if (r.diagnosis or "").strip() and is_fatal(r)]
    # the SAE that led to the death (a report may list several SAEs, PI 2026-12-04)
    led = [e for e in report_events(fatal[-1]) if e.get("led_to_death")] if fatal else []
    term = event_title((led[0] if led else {}).get("term") or fatal[-1].diagnosis, True) if fatal else "Death"
    due = report_due(when, at)
    return {"died": True, "date": when.isoformat() if when else None, "time": at,
            "due": due.isoformat(timespec="minutes") if due else None,
            "needs_report": not has_death_report(reports),
            "needs_ae": not grade_5_on_form(ae.events if ae else None),
            "needs_list": not on_list(listing.rows if listing else None, {"sae": term}), "list_term": term}


def _email(eid: str, site: str, s: dict, reminder: bool) -> tuple[str, str]:
    when = " ".join(x for x in (s["date"], s["time"]) if x) or "date not recorded"
    due = s["due"].replace("T", " ") if s["due"] else "24 hours after the death"
    title = "Reminder: SAE report still not filed" if reminder else "Death recorded: SAE report due"
    subject = f"PORTAL: {title} — {site} — {eid}"
    html = f"""<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
<h2 style="font-size:18px;color:#b91c1c;">{escape(title)}</h2>
<p>Site: {escape(site)}<br>Enrolment ID: <strong>{escape(eid)}</strong><br>Death recorded: {escape(when)}<br>
SAE report due by: <strong>{escape(due)} IST</strong></p>
<p><a href="{PORTAL_URL}{escape(eid)}">Open Form Y in the portal</a></p>
<p style="font-size:11px;color:#64748b;">IDs only. Do not reply; this mailbox is not read.</p>
</body></html>"""
    return subject, html


def _correction_email(eid: str, site: str, who: str | None, when: datetime | None) -> tuple[str, str]:
    title = "Correction: death entry removed"
    by = escape(who) if who else "a staff member"
    at = f" at {escape((when + timedelta(hours=5, minutes=30)).strftime('%d/%m/%Y %H:%M'))} IST" if when else ""
    subject = f"PORTAL: {title} — {site} — {eid}"
    html = f"""<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
<h2 style="font-size:18px;color:#0f766e;">{escape(title)}</h2>
<p>Site: {escape(site)}<br>Enrolment ID: <strong>{escape(eid)}</strong></p>
<p>The death recorded for this baby, about which you were emailed, is no longer recorded in the portal:
the entry was changed by {by}{at}. No SAE report is due for it.</p>
<p style="font-size:11px;color:#64748b;">IDs only. Do not reply; this mailbox is not read.</p>
</body></html>"""
    return subject, html


def _episode_rows(db, eid):
    """This episode's EMAIL audit rows: those after the last RETRACTED one."""
    from models import AuditLog
    rows = (db.query(AuditLog).filter(AuditLog.table_name == ALERT_TABLE, AuditLog.enrollment_id == eid,
                                      AuditLog.action.in_(("EMAIL", "RETRACTED")))
            .order_by(AuditLog.created_at, AuditLog.id).all())
    out = []
    for r in rows:
        out = [] if r.action == "RETRACTED" else out + [r]
    return out


def _death_in(values) -> bool:
    """Does an audit snapshot record a death (Helper 5, Form H or Form I)?"""
    v = values if isinstance(values, dict) else {}
    falsy = (False, "false", "False")
    return (v.get("survived_the_day") in falsy or v.get("outcome") == "Died"
            or any(v.get(a) in (True, "true", "True") for a, _ in FORM_I_DEATHS))


def _who_removed(db, eid, since: datetime):
    """(username, time) of the change that took the death off a form after
    the alert; else of the last change to those forms; else (None, None)."""
    from models import AuditLog
    rows = (db.query(AuditLog).filter(
        AuditLog.enrollment_id == eid, AuditLog.created_at >= since,
        AuditLog.table_name.in_(("metab_renal_vasc_eye_day_logs", "neonatal_morbidities", "study_outcomes")))
        .order_by(AuditLog.created_at.desc()).all())
    for r in rows:
        if _death_in(r.old_values) and not _death_in(r.new_values):
            return r.username, r.created_at
    return (rows[0].username, rows[0].created_at) if rows else (None, None)


def send_corrections(db, plan, send_email, record_audit) -> int:
    """One correction per alerted episode whose death is no longer recorded."""
    from sqlalchemy import text
    from daily_query_email import ALL_SITES, _site_display
    alerted = db.execute(text("""
        SELECT DISTINCT a.enrollment_id, s.site_name FROM audit_log a
        JOIN birth_resuscitation b ON b.enrollment_id = a.enrollment_id
        JOIN screenings s ON s.screening_id = b.screening_id
        WHERE a.table_name = :t AND a.action = 'EMAIL'
    """), {"t": ALERT_TABLE}).all()
    sent = 0
    for eid, site in alerted:
        episode = _episode_rows(db, eid)
        if not episode or status(db, eid)["died"]:
            continue
        who, when = _who_removed(db, eid, episode[0].created_at)
        to = sorted(set(plan.get(site, []) + plan.get(ALL_SITES, [])))
        subject, html = _correction_email(eid, _site_display(site), who, when)
        if send_email(to, subject, html):
            record_audit(db, user_id=None, username="system", action="RETRACTED", table_name=ALERT_TABLE,
                         enrollment_id=eid, new_values={"recipients": len(to), "changed_by": who})
            sent += 1
    return sent


def send_alerts(db, now: datetime | None = None) -> int:
    """First alert and the 12-hour reminder, once each per episode, and a
    correction when an alerted death is removed. Caller commits."""
    if not (os.environ.get("SES_SENDER_EMAIL") or "").strip():
        return 0
    from sqlalchemy import text

    from audit_service import record_audit
    from daily_query_email import ALL_SITES, _site_display, recipients
    from email_service import send_email
    from models import AuditLog
    now = now or datetime.utcnow()
    plan = recipients(db)
    sent = send_corrections(db, plan, send_email, record_audit)
    candidates = db.execute(text("""
        SELECT b.enrollment_id, s.site_name FROM birth_resuscitation b
        JOIN screenings s ON s.screening_id = b.screening_id
        WHERE b.randomised IS TRUE AND s.is_deleted IS NOT TRUE AND (
          b.enrollment_id IN (SELECT enrollment_id FROM neonatal_morbidities WHERE outcome = 'Died')
          OR b.enrollment_id IN (SELECT enrollment_id FROM metab_renal_vasc_eye_day_logs WHERE survived_the_day IS FALSE)
          OR b.enrollment_id IN (SELECT enrollment_id FROM study_outcomes WHERE death36 IS TRUE OR death40 IS TRUE
              OR death44 IS TRUE OR mortality_7_days IS TRUE OR mortality_28_days IS TRUE
              OR mortality_in_hospital IS TRUE OR mortality_after_discharge IS TRUE))
    """)).all()
    if not candidates:
        return sent
    for eid, site in candidates:
        s = status(db, eid)
        if not s["needs_report"]:
            continue
        rows = _episode_rows(db, eid)
        if len(rows) >= 2 or (rows and now - rows[0].created_at < timedelta(hours=REMINDER_HOURS)):
            continue
        reminder = bool(rows)
        to = sorted(set(plan.get(site, []) + plan.get(ALL_SITES, [])))
        subject, html = _email(eid, _site_display(site), s, reminder)
        if send_email(to, subject, html):
            record_audit(db, user_id=None, username="system", action="EMAIL", table_name=ALERT_TABLE,
                         enrollment_id=eid, new_values={"reminder": reminder, "recipients": len(to)})
            sent += 1
    return sent
