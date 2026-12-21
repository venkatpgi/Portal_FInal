"""Monthly TSC report email (PI 2026-12-12), on the 1st of each month.

    cd /home/ubuntu/portal/backend && venv/bin/python tsc_monthly_email.py [--dry-run] [--only EMAIL] [--force]
    cron (08:30 IST on the 1st):  0 3 1 * *  ...tsc_monthly_email.py

Sends the latest complete reporting period (tsc_report.periods: the first is
14/10/2026 to 30/11/2026, then each calendar month) as a PDF attachment, the
same PDF as Reports > Ready reports > Monthly TSC report, all sites.

Who gets it (user 2026-12-14; PI 2026-12-21): every active portal login with
an email and the role Global PI (superadmin), Site PI or Project Scientist;
the TSC chair (TSC_CHAIR_EMAIL) and, as a copy for information, the DSMB chair
(DSMB_CHAIR_EMAIL), both set in the server's backend .env (not portal users).
Each address gets its own copy.

Each successful send to the full list keeps a copy of the PDF (models.TSCReportCopy),
listed on the Ready reports page, so the TSC can open the exact report it was sent.

One send per period: the send is written to the audit log (action EMAIL,
table tsc_monthly_email, with the period); a later run for the same period
skips unless --force. A --only test is EMAIL_TEST and does not count. Mail
goes out only where SES_SENDER_EMAIL is set (the trial server).

--dry-run  build the report, print recipients, send nothing, write the PDF
           to /tmp/tsc_report_<from>_<to>.pdf (or the folder given by --out)
--only     send only to this address
--period   YYYY-MM-DD:YYYY-MM-DD instead of the latest complete period
"""
from __future__ import annotations

import argparse
import logging
import os
import sys
import tempfile
from datetime import date, datetime, timezone
from html import escape

logging.basicConfig(level=logging.WARNING)

ROLES = {"superadmin", "site_pi", "project_scientist"}
AUDIT_TABLE = "tsc_monthly_email"
PORTAL_URL = "https://portaltrial.in/reports"


def recipients(users) -> list[str]:
    """Emails of active users in ROLES."""
    out = set()
    for u in users:
        email = (getattr(u, "email", None) or "").strip()
        if email and getattr(u, "is_active", False) and (getattr(u, "role", None) or "").lower() in ROLES:
            out.add(email)
    return sorted(out)


def chairs() -> tuple[list[str], list[str]]:
    """(TSC chair, DSMB chair) addresses from the environment; comma-separated."""
    get = lambda k: [a.strip() for a in (os.environ.get(k) or "").split(",") if "@" in a]  # noqa: E731
    return get("TSC_CHAIR_EMAIL"), get("DSMB_CHAIR_EMAIL")


def all_recipients(users) -> list[str]:
    tsc, dsmb = chairs()
    return sorted(set(recipients(users)) | set(tsc) | set(dsmb))


def already_sent(audit_rows, start: date, end: date) -> bool:
    """audit_rows: new_values of earlier EMAIL rows of this table; a failed
    send does not count, so the next run tries again."""
    want = {"from": start.isoformat(), "to": end.isoformat()}
    return any(isinstance(v, dict) and v.get("period") == want and v.get("ok") for v in audit_rows)


def parse_period(text: str) -> tuple[date, date]:
    a, b = (x.strip() for x in text.split(":", 1))
    start, end = date.fromisoformat(a), date.fromisoformat(b)
    if end < start:
        raise ValueError("period ends before it starts")
    return start, end


def email_html(rep: dict) -> str:
    import tsc_report
    flow = next((s for s in rep["sections"] if s["title"].startswith("1. Recruitment flow")), {"rows": []})
    want = ("Mothers approached", "Screened for eligibility", "Consented mothers", "Randomised (babies)")
    picked = [(r[0], r[1]) for r in flow["rows"] if str(r[0]).startswith(want)]
    sae = next((s for s in rep["sections"] if s["title"].startswith("3. Serious")), {"rows": []})
    picked += [(r[0], r[1]) for r in sae["rows"][:1]]
    rows = "".join(f"<tr><td style='padding:4px 10px;border:1px solid #cbd5e1'>{escape(str(a))}</td>"
                   f"<td style='padding:4px 10px;border:1px solid #cbd5e1'>{escape(str(b))}</td></tr>"
                   for a, b in picked)
    p = rep["period"]
    period = f"{tsc_report.fmt(date.fromisoformat(p['from']))} to {tsc_report.fmt(date.fromisoformat(p['to']))}"
    return f"""<html><body style="font-family:Arial,sans-serif;color:#0f172a">
<p>Dear all,</p>
<p>Please find attached the PORTAL trial monthly Trial Steering Committee (TSC) report for {escape(period)}.</p>
<p><b>At a glance</b> (cumulative from the trial start, as at the period end)</p>
<table style="border-collapse:collapse;font-size:13px">{rows}</table>
<p>The full report (recruitment flow, follow-up to the outcome end points, SAEs total and by site, recruitment
graph with forecast; annex: sites, data completeness, outcomes and adverse events) is in the PDF, and can be generated for any period at <a href="{PORTAL_URL}">{PORTAL_URL}</a> (Ready reports, Monthly
TSC report). Counts are pooled across study arms; no names.</p>
<p style="color:#64748b;font-size:12px">Sent automatically on the 1st of each month to the TSC chair, the Global PI,
the site PIs and the Project Scientist, with a copy to the DSMB chair for information. Do not reply; this mailbox
is not read.</p>
</body></html>"""


def build(db, start: date, end: date) -> dict:
    import main
    import ready_reports
    from models import User
    sites = list(main.CANONICAL_SITE_ID_MAP)
    # the outcome matrix reads with a user's rights; the Global PI sees every site
    pi = db.query(User).filter(User.role == "superadmin", User.is_active.is_(True)).order_by(User.id).first()
    return ready_reports.build("tsc_monthly", db, sites, start, end,
                               outcome_rows_for=lambda as_of: main._outcome_matrix_rows(db, sites, pi, as_of))


def main_(argv=None) -> int:
    import features
    if not features.enabled("tsc_report"):
        print("Monthly TSC report is switched off on this server (FEATURES_OFF); nothing sent.")
        return 0
    ap = argparse.ArgumentParser()
    ap.add_argument("--dry-run", action="store_true")
    ap.add_argument("--only")
    ap.add_argument("--force", action="store_true")
    ap.add_argument("--period")
    ap.add_argument("--out", default=tempfile.gettempdir())
    args = ap.parse_args(argv)

    import ready_reports
    import tsc_report
    from audit_service import record_audit
    from clinical_time import clinical_today
    from db import SessionLocal
    from email_service import send_email_with_attachment
    from models import AuditLog, TSCReportCopy, User

    if args.period:
        start, end = parse_period(args.period)
    else:
        done = tsc_report.periods(clinical_today())
        if not done:
            print("tsc monthly email: no complete period yet, nothing sent")
            return 0
        start, end = done[0]

    db = SessionLocal()
    try:
        live = not args.dry_run and not args.only
        if live and not args.force:
            earlier = [r.new_values for r in db.query(AuditLog).filter(AuditLog.table_name == AUDIT_TABLE,
                                                                       AuditLog.action == "EMAIL")]
            if already_sent(earlier, start, end):
                print(f"tsc monthly email: {start} to {end} already sent, skipped")
                return 0
        to = all_recipients(db.query(User).all())
        if args.only:
            to = [args.only]
        rep = build(db, start, end)
        pdf = ready_reports.to_pdf(rep)
        name = f"PORTAL_TSC_report_{start:%d-%m-%Y}_to_{end:%d-%m-%Y}.pdf"
        subject = f"PORTAL trial: monthly TSC report, {tsc_report.fmt(start)} to {tsc_report.fmt(end)}"
        if args.dry_run:
            path = os.path.join(args.out, name)
            with open(path, "wb") as fh:
                fh.write(pdf)
            print(f"[dry run] {len(to)} recipient(s); {subject} -> {path}")
            db.rollback()
            return 0
        ok = send_email_with_attachment(to, subject, email_html(rep), name, pdf)
        print(f"{'sent' if ok else 'FAILED'} to {len(to)}; {subject}")
        db.rollback()   # building the report only reads
        if ok and live:
            db.add(TSCReportCopy(period_from=start, period_to=end, pdf=pdf, sent_at=datetime.now(timezone.utc),
                                 recipients=len(to)))
        record_audit(db, user_id=None, username="system", action="EMAIL_TEST" if args.only else "EMAIL",
                     table_name=AUDIT_TABLE,
                     new_values={"period": {"from": start.isoformat(), "to": end.isoformat()},
                                 "recipients": len(to), "ok": ok})
        db.commit()
        return 0 if ok else 1
    finally:
        db.close()


if __name__ == "__main__":
    sys.exit(main_())
