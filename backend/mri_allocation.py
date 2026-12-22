"""MRI subset allocation at 34 weeks PMA (PI 2026-12-22; protocol amendment draft v1.4).

Every randomised baby (not randomised in error) who is alive on the day they reach
34+0 weeks PMA is allocated to the MRI subset (YES) or not (NO):

  * stratified by site; permuted blocks of 4 or 8 (size drawn at random), one in
    four selected in every block;
  * a block is drawn (secrets.SystemRandom) only when the site's previous block is
    used up, so no future allocation exists in advance; blocks are never shown by
    any API, report or export;
  * the arm is not known to the portal and is not used;
  * babies reaching 34 weeks on the same day go in order of birth date, then ID.
    Babies already past 34 weeks when this started (PI: the 11 alive on 22/12/2026)
    are allocated in the order they reached 34 weeks;
  * a death on or before the 34-week date: not allocated (did not survive to 34 wk).
    A baby at home with no death reported is allocated (PI 2026-12-22).

An allocation is final: Form L item 1 ("Selected for MRI subset") is set from it
and cannot be changed by a save (main.py Form K endpoints). Each allocation is in
the audit trail (action MRI_ALLOCATION). A YES is emailed to the site's Site PI and
Site Scientists (IDs only) between 08:00 and 20:00 IST to book the MRI at 40+0 to
44+0 weeks PMA. Runs inside data_checks.run_checks (after saves and hourly).
"""
from __future__ import annotations

import logging
import os
import secrets
from datetime import date, datetime, timedelta
from html import escape

logger = logging.getLogger(__name__)

TRIGGER_WEEKS = 34
MRI_FROM_WEEKS, MRI_TO_WEEKS = 40, 44
BLOCK_SIZES = (4, 8)
SELECTED_PER_FOUR = 1
METHOD = "site-stratified permuted blocks of 4 or 8, 1 in 4 selected (PI 2026-12-22)"
EMAIL_HOURS_IST = (8, 20)
PORTAL_URL = "https://portaltrial.in/form-k/"

_rng = secrets.SystemRandom()


def fmt(d: date | None) -> str:
    return d.strftime("%d/%m/%Y") if d else ""


def pma_text(days: int | None) -> str:
    return f"{days // 7}+{days % 7}" if days is not None else ""


def reach_date(dob: date | None, ga_days: int | None, weeks: int = TRIGGER_WEEKS) -> date | None:
    if dob is None or ga_days is None:
        return None
    return dob + timedelta(days=weeks * 7 - ga_days)


def new_block(rng=None) -> str:
    """'0010' or '01000010': size 4 or 8, one in four selected, positions random."""
    rng = rng or _rng
    size = rng.choice(BLOCK_SIZES)
    k = size * SELECTED_PER_FOUR // 4
    picks = set(rng.sample(range(size), k))
    return "".join("1" if i in picks else "0" for i in range(size))


def status_for(baby: dict, alloc, today: date) -> dict:
    """What the Follow-up list and Form L show for one baby."""
    from randomised_in_error import is_in_error

    due = reach_date(baby.get("dob"), baby.get("ga_days"))
    mri_from = reach_date(baby.get("dob"), baby.get("ga_days"), MRI_FROM_WEEKS)
    mri_to = reach_date(baby.get("dob"), baby.get("ga_days"), MRI_TO_WEEKS)
    base = {"due": due.isoformat() if due else None, "due_text": fmt(due),
            "mri_from": mri_from.isoformat() if mri_from else None, "mri_to": mri_to.isoformat() if mri_to else None,
            "mri_window_text": f"{fmt(mri_from)} to {fmt(mri_to)}" if mri_from else ""}
    if alloc is not None:
        return {**base, "status": "allocated", "selected": bool(alloc.selected),
                "allocated_on": alloc.allocated_at.date().isoformat(),
                "allocated_text": fmt(alloc.allocated_at.date()),
                "pma_at_allocation": pma_text(alloc.pma_days_at_allocation)}
    if is_in_error(baby.get("form_b")):
        return {**base, "status": "not_applicable", "reason": "randomised in error"}
    if str(baby.get("enrollment_id") or "").upper().startswith("NR-"):
        return {**base, "status": "not_applicable", "reason": "not randomised"}
    if due is None:
        return {**base, "status": "waiting", "reason": "gestation at birth not known yet"}
    dd = baby.get("death_date")
    if baby.get("died") and (dd is None or dd <= due):
        return {**base, "status": "not_applicable", "reason": f"died before 34 weeks PMA ({fmt(dd)})" if dd
                else "died before 34 weeks PMA"}
    return {**base, "status": "pending"}


def due_now(babies: list[dict], allocated: set, today: date) -> list[dict]:
    """Babies to allocate now, in the order they reached 34 weeks."""
    out = []
    for b in babies:
        if b["enrollment_id"] in allocated:
            continue
        st = status_for(b, None, today)
        if st["status"] != "pending":
            continue
        due = date.fromisoformat(st["due"])
        if due <= today:
            out.append((due, b["dob"], b["enrollment_id"], b))
    return [x[3] for x in sorted(out, key=lambda x: x[:3])]


def _form_l_set(db, eid: str, selected: bool) -> None:
    from models import MRIBrainAssessment
    row = db.query(MRIBrainAssessment).filter(MRIBrainAssessment.enrollment_id == eid).first()
    if row is None:
        db.add(MRIBrainAssessment(enrollment_id=eid, selected_for_mri=selected))
    else:
        row.selected_for_mri = selected


def allocate(db, today: date | None = None, now: datetime | None = None, rng=None) -> list:
    """Allocate every baby due. Caller commits. Returns the new MRIAllocation rows."""
    from audit_service import record_audit
    from followup_due import babies
    from models import MRIAllocation, MRIAllocationBlock

    now = now or datetime.utcnow()
    today = today or (now + timedelta(hours=5, minutes=30)).date()
    kids = babies(db, None)
    if not kids:
        return []
    done = {a.enrollment_id for a in db.query(MRIAllocation.enrollment_id)}
    out = []
    for b in due_now(kids, done, today):
        site = b["site"]
        blk = (db.query(MRIAllocationBlock).filter(MRIAllocationBlock.site_name == site)
               .order_by(MRIAllocationBlock.id.desc()).first())
        if blk is None or blk.used >= blk.size:
            pattern = new_block(rng)
            blk = MRIAllocationBlock(site_name=site, size=len(pattern), pattern=pattern, used=0, created_at=now)
            db.add(blk)
            db.flush()
        selected = blk.pattern[blk.used] == "1"
        blk.used += 1
        due = reach_date(b["dob"], b["ga_days"])
        pma = b["ga_days"] + (today - b["dob"]).days
        a = MRIAllocation(enrollment_id=b["enrollment_id"], site_name=site, selected=selected, reached_34_on=due,
                          allocated_at=now, pma_days_at_allocation=pma, block_id=blk.id, method=METHOD)
        db.add(a)
        _form_l_set(db, b["enrollment_id"], selected)
        record_audit(db, user_id=None, username="system", action="MRI_ALLOCATION", table_name="mri_allocations",
                     enrollment_id=b["enrollment_id"],
                     new_values={"selected_for_mri": selected, "reached_34_weeks_on": due.isoformat(),
                                 "pma_at_allocation": pma_text(pma), "method": METHOD})
        out.append(a)
    if out:
        db.flush()
        logger.info("MRI allocation: %d baby(ies) allocated", len(out))
    return out


def _email(site_display: str, items: list[dict]) -> tuple[str, str]:
    n = len(items)
    subject = f"PORTAL: MRI subset: {n} bab{'y' if n == 1 else 'ies'} selected — {site_display}"
    td = 'style="padding:6px 8px;border-bottom:1px solid #eef2f7;"'
    th = 'style="text-align:left;padding:6px 8px;border-bottom:2px solid #e2e8f0;font-size:12px;color:#475569;"'
    rows = "".join(
        f'<tr><td {td}><strong>{escape(r["eid"])}</strong></td><td {td}>{escape(r["allocated"])}</td>'
        f'<td {td}>{escape(r["window"])}</td><td {td}><a href="{PORTAL_URL}{escape(r["eid"])}">Form L</a></td></tr>'
        for r in items)
    html = f"""<!doctype html><html><body style="font-family:Arial,Helvetica,sans-serif;color:#0f172a;">
<h2 style="font-size:18px;color:#00132c;">MRI subset: please book the MRI brain</h2>
<p style="font-size:13px;">Site: {escape(site_display)}. The portal allocated the baby(ies) below to the MRI subset
at 34 weeks PMA (random, by site). Please book the MRI brain between 40+0 and 44+0 weeks PMA and enter it on
Form L.</p>
<table style="border-collapse:collapse;font-size:13px;"><tr><th {th}>Baby</th><th {th}>Allocated</th>
<th {th}>MRI window (40+0 to 44+0 wk PMA)</th><th {th}></th></tr>{rows}</table>
<p style="font-size:11px;color:#64748b;">Babies not selected are shown only on the Follow-up list. IDs only.
Do not reply; this mailbox is not read.</p>
</body></html>"""
    return subject, html


def send_emails(db, now: datetime | None = None) -> int:
    """Email each YES once to the site's Site PI and Site Scientists. Caller commits."""
    if not (os.environ.get("SES_SENDER_EMAIL") or "").strip():
        return 0
    now = now or datetime.utcnow()
    ist = now + timedelta(hours=5, minutes=30)
    if not (EMAIL_HOURS_IST[0] <= ist.hour < EMAIL_HOURS_IST[1]):
        return 0
    from audit_service import record_audit
    from daily_query_email import _site_display, recipients
    from email_service import send_email
    from followup_due import babies
    from models import MRIAllocation

    todo = (db.query(MRIAllocation).filter(MRIAllocation.selected.is_(True), MRIAllocation.emailed_at.is_(None))
            .order_by(MRIAllocation.site_name, MRIAllocation.reached_34_on).all())
    if not todo:
        return 0
    kids = {b["enrollment_id"]: b for b in babies(db, None, eids=[a.enrollment_id for a in todo])}
    plan = recipients(db)
    by_site: dict[str, list] = {}
    for a in todo:
        by_site.setdefault(a.site_name, []).append(a)
    sent = 0
    for site, allocs in by_site.items():
        to = plan.get(site, [])
        if not to:
            logger.warning("MRI allocation email: no Site PI / Scientist email for %s", site)
            continue
        items = []
        for a in allocs:
            b = kids.get(a.enrollment_id) or {}
            f, t = (reach_date(b.get("dob"), b.get("ga_days"), MRI_FROM_WEEKS),
                    reach_date(b.get("dob"), b.get("ga_days"), MRI_TO_WEEKS))
            items.append({"eid": a.enrollment_id, "allocated": fmt(a.allocated_at.date()),
                          "window": f"{fmt(f)} to {fmt(t)}" if f else ""})
        subject, html = _email(_site_display(site), items)
        if send_email(to, subject, html):
            for a in allocs:
                a.emailed_at = now
                record_audit(db, user_id=None, username="system", action="EMAIL", table_name="mri_allocations",
                             enrollment_id=a.enrollment_id, new_values={"recipients": len(to)})
            sent += 1
    return sent


def allocation_for(db, eid: str):
    from models import MRIAllocation
    return db.query(MRIAllocation).filter(MRIAllocation.enrollment_id == eid).first()


if __name__ == "__main__":   # run once by hand: python mri_allocation.py [--dry-run]
    import sys

    from db import SessionLocal
    from followup_due import babies as _babies
    from models import MRIAllocation

    s = SessionLocal()
    try:
        if "--dry-run" in sys.argv:
            done = {a.enrollment_id for a in s.query(MRIAllocation.enrollment_id)}
            today = (datetime.utcnow() + timedelta(hours=5, minutes=30)).date()
            for b in due_now(_babies(s, None), done, today):
                print("would allocate", b["site"], b["enrollment_id"], "reached 34 wk",
                      fmt(reach_date(b["dob"], b["ga_days"])))
        else:
            new = allocate(s)
            s.commit()
            print(f"allocated {len(new)}")
    finally:
        s.close()
