"""Live status of a Gestation (Inclusion Criteria) Screening Log entry
(PI / trial nurses 2026-10-14). Computed every time the log is read, never
stored: the stored `eligible` stays "eligible at the time of the check",
which is what the CONSORT boxes count.

Delivered = a birth of the SAME mother's CR number at the same site (Log of
All Births, or Form B of a Form A with that CR) on/after the check date whose
GA at birth fits the GA at the check plus the days since (within 14 days).
The CR is the only way to match; name and dates are checks, never a match on
their own (same-name matches were mostly wrong in live data). A mother keeps
her CR across pregnancies, so a birth before the check or with an impossible
GA is not her delivery: shown as "cr_check" for the nurse to look at.

Not delivered -> current GA = GA at check + days since, and:
  overdue      current GA >= 42w0d (no birth found: a missing/mistyped birth entry)
  crossed_32   eligible at the check, now >= 32w0d
  now_eligible logged (Reliable) before 25w0d, now 25w0d-31w6d

A birth added from the log row ("Add birth details", PI 2026-12-10) carries
the row's id (ga_check_id) and counts as her delivery whatever its CR or GA.
`delivered_birth_log_id` names the Log of All Births entry of the delivery
(linked, else the fitting same-CR one), so the row can show "Birth logged".
`delivered_birth_log_ids` lists every entry of that delivery: twins and more
have one per baby (2026-12-22), linked from the row or logged with her CR
within a day of the delivery.

Entries checked before the trial start date (PI 2026-10-17): a "CR match --
check" or "Delivery not logged?" is shown as "pre_trial" instead. Those women
delivered before the trial began and are outside its flow, so they raise no
data query. "Now eligible" and the "Eligible, no Form A" gap still apply: a
woman logged before the start can still enter the trial.
"""
from __future__ import annotations

import re
from datetime import date, datetime
from difflib import SequenceMatcher
from typing import Iterable, Optional

import exclusion_after_consent as eac
import initial_steps_not_done as isnd

CONSENT_INVALID = "Invalid"   # form_a_consent: consent given, then an exclusion found

GA_MIN_DAYS = 25 * 7
GA_MAX_DAYS = 31 * 7 + 6
OVERDUE_DAYS = 42 * 7
PLAUSIBLE_DAYS = 14
# A birth logged up to this many days BEFORE the check date still counts when
# its GA fits (e.g. a check entered the day after the birth). An earlier
# pregnancy of the same mother can never fit, so the GA check protects it.
BIRTH_BEFORE_CHECK_DAYS = 28
LOG_SOURCE = "Log of All Births"
# Babies of one delivery (twins and more) are born the same day, or either
# side of midnight.
SAME_DELIVERY_DAYS = 1


def norm_cr(value) -> str:
    return re.sub(r"[\s\-]+", "", str(value or "").strip().upper())


def _tokens(name) -> set:
    return {t for t in re.split(r"[^a-z]+", str(name or "").lower()) if len(t) > 2}


def names_differ(a, b) -> bool:
    """True only when both names are known and no word of one resembles a
    word of the other (allows spelling variants: pooonam / Poonam)."""
    ta, tb = _tokens(a), _tokens(b)
    if not ta or not tb:
        return False
    for x in ta:
        for y in tb:
            if x == y or x in y or y in x or SequenceMatcher(None, x, y).ratio() >= 0.75:
                return False
    return True


def _as_date(value) -> Optional[date]:
    if value is None:
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    try:
        return date.fromisoformat(str(value)[:10])
    except ValueError:
        return None


def _ga_days(weeks, days) -> Optional[int]:
    if weeks is None:
        return None
    return int(weeks) * 7 + int(days or 0)


def _delivery_log_ids(births: list, cr: str, dob: Optional[date], linked: list, row_id=None) -> list:
    """Log of All Births entries of one delivery: those linked from the row,
    and those with her CR born within SAME_DELIVERY_DAYS of the delivery
    (not one added from another log row)."""
    picked = [b for b in linked if b.get("id") is not None]
    if cr and dob:
        for b in births:
            bdob = _as_date(b.get("date_of_birth"))
            other_row = b.get("ga_check_id") is not None and b.get("ga_check_id") != row_id
            if (b.get("source") == LOG_SOURCE and b.get("id") is not None and bdob and not other_row
                    and norm_cr(b.get("mother_uid")) == cr
                    and abs((bdob - dob).days) <= SAME_DELIVERY_DAYS):
                picked.append(b)
    seen, out = set(), []
    for b in sorted(picked, key=lambda b: (_as_date(b.get("date_of_birth")) or date.max, b.get("id"))):
        if b["id"] not in seen:
            seen.add(b["id"])
            out.append(b["id"])
    return out


def live_status(entry: dict, births: Iterable[dict], today: date,
                trial_start: Optional[date] = None) -> dict:
    """Status of one entry; see the module docstring. `trial_start` turns a
    pre-trial cr_check / overdue into "pre_trial" (the reason stays in
    live_note)."""
    out = _live_status(entry, births, today)
    check = _as_date(entry.get("check_date"))
    if (trial_start and check and check < trial_start
            and out["live_status"] in ("cr_check", "overdue")):
        if out["live_status"] == "overdue":
            out["live_note"] = "No birth found for this CR by 42 weeks"
        out["live_status"] = "pre_trial"
    return out


def _live_status(entry: dict, births: Iterable[dict], today: date) -> dict:
    """entry: check_date, gestation_weeks/days, eligible, found_iufd, ga_source,
    mother_uid, mother_name, has_form_a. births (same site): mother_uid,
    mother_name, date_of_birth, gestation_weeks/days, source."""
    check = _as_date(entry.get("check_date"))
    ga0 = _ga_days(entry.get("gestation_weeks"), entry.get("gestation_days"))
    cr = norm_cr(entry.get("mother_uid"))
    out = {"live_status": None, "current_ga_days": None, "delivered_on": None,
           "delivered_ga_days": None, "delivered_source": None, "delivered_birth_log_id": None,
           "delivered_birth_log_ids": [], "live_note": None, "delivered_stillbirth": None}
    if entry.get("found_iufd"):
        return out

    # A birth added from this row is her delivery (staff linked it themselves).
    births = list(births)
    linked = [b for b in births if entry.get("id") is not None and b.get("ga_check_id") == entry.get("id")]
    if linked:
        b = min(linked, key=lambda b: (_as_date(b.get("date_of_birth")) or date.max, b.get("id") or 0))
        dob = _as_date(b.get("date_of_birth"))
        out.update(live_status="delivered", delivered_on=dob.isoformat() if dob else None,
                   delivered_ga_days=_ga_days(b.get("gestation_weeks"), b.get("gestation_days")),
                   delivered_source=b.get("source"), delivered_birth_log_id=b.get("id"),
                   delivered_stillbirth=bool(b.get("stillbirth")),
                   delivered_birth_log_ids=_delivery_log_ids(births, cr, dob, linked, entry.get("id")))
        return out

    # Delivery: same mother's CR, born on/after the check, GA fits.
    if cr and check:
        fits, misfits = [], []
        for b in births:
            if norm_cr(b.get("mother_uid")) != cr:
                continue
            dob = _as_date(b.get("date_of_birth"))
            bga = _ga_days(b.get("gestation_weeks"), b.get("gestation_days"))
            reasons = []
            gap = (dob - check).days if dob else None
            fits_ga = (None if ga0 is None or bga is None
                       else abs(ga0 + gap - bga) <= PLAUSIBLE_DAYS)
            if dob is None:
                reasons.append("no date of birth")
            elif gap < 0 and not (fits_ga and -gap <= BIRTH_BEFORE_CHECK_DAYS):
                reasons.append("born before the check date")
            elif fits_ga is False:
                reasons.append("GA at birth does not fit")
            if names_differ(entry.get("mother_name"), b.get("mother_name")):
                reasons.append("name differs")
            (misfits if reasons else fits).append((dob, bga, b.get("source"), reasons, b))
        if fits:
            dob, bga, src, _, _b = min(fits, key=lambda x: x[0])
            out["delivered_stillbirth"] = bool(_b.get("stillbirth"))
            logged = [f[4].get("id") for f in sorted(fits, key=lambda x: x[0])
                      if f[2] == LOG_SOURCE and f[4].get("id") is not None]
            out.update(live_status="delivered", delivered_on=dob.isoformat(),
                       delivered_ga_days=bga, delivered_source=src,
                       delivered_birth_log_id=logged[0] if logged else None,
                       delivered_birth_log_ids=_delivery_log_ids(births, cr, dob, [], entry.get("id")))
            return out
        # A birth before the check is most likely an earlier pregnancy of the
        # same mother -- not a problem with this entry. Flag only the rest.
        current = [m for m in misfits if m[0] is not None
                   and (m[0] - check).days >= -BIRTH_BEFORE_CHECK_DAYS
                   and m[3] != ["born before the check date"]]
        if current:
            dob, _, src, reasons, _b = current[0]
            out.update(live_status="cr_check",
                       live_note=f"Same CR in {src} (born {dob.isoformat()}): {', '.join(reasons)}")
            return out

    if ga0 is None or check is None:
        return out
    now = ga0 + (today - check).days
    out["current_ga_days"] = now
    if now >= OVERDUE_DAYS:
        out["live_status"] = "overdue"
    elif entry.get("eligible") is True and now > GA_MAX_DAYS:
        out["live_status"] = "crossed_32"
    elif (entry.get("eligible") is False and entry.get("ga_source") == "Reliable"
          and ga0 < GA_MIN_DAYS and GA_MIN_DAYS <= now <= GA_MAX_DAYS and not entry.get("has_form_a")):
        out["live_status"] = "now_eligible"
    return out


def still_eligible_gap(entry: dict, status: dict) -> bool:
    """'Eligible, no Form A yet': eligible at the check, no Form A, and still
    pregnant within the window (or newly in it)."""
    if entry.get("has_form_a"):
        return False
    if status["live_status"] == "now_eligible":
        return True
    return entry.get("eligible") is True and status["live_status"] is None


def attach_live_status(db, records, today):
    """Live 'Delivered / Crossed 32 wk / Now eligible / Overdue' status for
    Gestation Log entries (ga_log_status.py). Computed per read, not stored;
    must run before PII masking. Births come from the Log of All Births and
    from Form B of any Form A carrying the same mother's CR."""
    from models import BirthLogEntry, BirthResuscitation, ParticipantPII, Screening
    from trial_dates import trial_start

    by_site = {}
    for r in records:
        by_site.setdefault(r.site_name, []).append(r)
    for site, rows in by_site.items():
        births = [
            {"id": b.id, "ga_check_id": b.ga_check_id,
             "mother_uid": b.mother_uid, "mother_name": b.mother_name, "date_of_birth": b.date_of_birth,
             "gestation_weeks": b.gestation_weeks, "gestation_days": b.gestation_days,
             "source": LOG_SOURCE, "stillbirth": b.birth_outcome == "Stillbirth"}
            for b in db.query(BirthLogEntry).filter(BirthLogEntry.site_name == site).all()
        ]
        added_from = {}
        for b in births:
            if b["ga_check_id"] is not None:
                added_from.setdefault(b["ga_check_id"], []).append(b["id"])
        consent_rows = db.query(Screening.screening_id, Screening.consent_given,
                                Screening.exclusion_present).filter(
            Screening.site_name == site, Screening.is_deleted.isnot(True)).all()
        consent_by_sid = {sid: c for sid, c, _ in consent_rows}
        # An exclusion found after consent with no baby randomised makes the
        # consent invalid (exclusion_after_consent.py): "Invalid", never "Yes".
        after = [sid for sid, c, ex in consent_rows
                 if eac.found_after_consent({"consent_given": c, "exclusion_present": ex})]
        if after:
            randomised = eac.randomised_screenings(db, after)
            for sid in after:
                if sid not in randomised:
                    consent_by_sid[sid] = CONSENT_INVALID
        # A decision to forego resuscitation on Form B, no baby randomised,
        # also makes the consent invalid (initial_steps_not_done.py, PI 2026-12-27).
        # A declared stillbirth does not: the mother stays consented.
        for sid in isnd.forego_mothers(db) & set(consent_by_sid):
            consent_by_sid[sid] = CONSENT_INVALID
        live_sids = set(consent_by_sid)
        pii = {p.screening_id: p for p in db.query(ParticipantPII).filter(
            ParticipantPII.site_name == site).all() if p.screening_id in live_sids}
        form_a_crs = {norm_cr(p.maternal_uid) for p in pii.values() if norm_cr(p.maternal_uid)}
        # Her Form A consent, shown when she is logged again on a readmission
        # (refused: not approached again; PI 2026-10-20)
        consent_by_cr = {norm_cr(p.maternal_uid): consent_by_sid.get(sid)
                         for sid, p in pii.items() if norm_cr(p.maternal_uid)}
        # Mothers whose pregnancy ended in a stillbirth: Form A pregnancy
        # outcome, or every Form B a declared stillbirth (22 Not done).
        stillborn_sids = set()
        # Form A pregnancy follow-up "Stillbirth" ends the pregnancy too (PI 2026-12-01)
        for sid, outcome, odate in db.query(Screening.screening_id, Screening.pregnancy_outcome,
                                            Screening.pregnancy_outcome_date).filter(
                Screening.site_name == site, Screening.is_deleted.isnot(True),
                Screening.pregnancy_outcome == "Stillbirth").all():
            p = pii.get(sid)
            if p:
                stillborn_sids.add(sid)
            if p and odate:
                births.append({"mother_uid": p.maternal_uid,
                               "mother_name": " ".join(x for x in [p.mother_first_name, p.mother_surname] if x),
                               "date_of_birth": odate, "gestation_weeks": None, "gestation_days": None,
                               "source": "Form A (stillbirth)", "stillbirth": True})
        if pii:
            form_bs = db.query(BirthResuscitation).filter(
                BirthResuscitation.screening_id.in_(list(pii))).all()
            by_mother = {}
            for fb in form_bs:
                by_mother.setdefault(fb.screening_id, []).append(fb)
            stillborn_sids |= {sid for sid, fbs in by_mother.items()
                               if all(isnd.is_stillbirth_form_b(fb) for fb in fbs)}
            for fb in form_bs:
                if fb.date_of_birth is None:
                    continue
                p = pii[fb.screening_id]
                births.append({"mother_uid": p.maternal_uid,
                               "mother_name": " ".join(x for x in [p.mother_first_name, p.mother_surname] if x),
                               "date_of_birth": fb.date_of_birth, "gestation_weeks": fb.gestation_weeks,
                               "gestation_days": fb.gestation_days, "source": "Form B",
                               "stillbirth": isnd.is_stillbirth_form_b(fb)})
        stillborn_crs = {norm_cr(pii[sid].maternal_uid) for sid in stillborn_sids
                         if sid in pii and norm_cr(pii[sid].maternal_uid)}
        for r in rows:
            entry = {"id": r.id, "check_date": r.check_date, "gestation_weeks": r.gestation_weeks,
                     "gestation_days": r.gestation_days, "eligible": r.eligible,
                     "found_iufd": r.found_iufd, "ga_source": r.ga_source,
                     "mother_uid": r.mother_uid, "mother_name": r.mother_name,
                     # a link to a deleted Form A no longer counts
                     "has_form_a": bool(r.continued_to_screening and r.screening_id in live_sids)
                                   or (norm_cr(r.mother_uid) in form_a_crs if norm_cr(r.mother_uid) else False)}
            st = live_status(entry, births, today, trial_start())
            for k, v in st.items():
                setattr(r, k, v)
            r.has_form_a = entry["has_form_a"]
            r.birth_log_ids = sorted(added_from.get(r.id, []))
            r.form_a_consent = consent_by_cr.get(norm_cr(r.mother_uid)) if norm_cr(r.mother_uid) else None
            # stillbirth recorded on her Form A / Form B: "Add birth details" prefills Stillbirth
            r.stillbirth_recorded = bool(norm_cr(r.mother_uid) and norm_cr(r.mother_uid) in stillborn_crs)
            r.in_gap = still_eligible_gap(entry, st)
