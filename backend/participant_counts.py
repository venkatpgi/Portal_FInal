"""Participant counts shared by View Entries and the Dashboard (PI 2026-10-24).

The two pages used to count separately (View Entries in the browser from the
screenings list, the Dashboard in SQL) and showed different tiles: View
Entries had no randomised count and the Dashboard had no delivered count, and
neither showed Not Eligible. Both now take their tiles from counts() below.

Who is counted: every non-deleted Form A at one of the sites in scope
(DRAFT / blank-site autosave shells are left out). Screening tiles use
compute_screening_status, as the screenings list does. Delivery and
randomisation tiles come straight from Form B (birth_resuscitation), so a
baby is counted whatever the mother's Form A says; "Randomised" is the same
br.randomised = TRUE count the Dashboard has always called Enrolled.
Twins / triplets (babies.py): Form A tiles count the mother once, Form B
tiles (delivered onwards) count each baby.
No arm is shown anywhere: allocation is not in this database (blinded).
"""
from collections import defaultdict
from types import SimpleNamespace

from babies import baby_no

from models import BirthResuscitation, Screening
from patient_stage import followup_stage, patient_stage
from screening_status import compute_screening_status

# Stages that mean "consented, still pregnant, delivery expected here".
AWAITING_STAGES = frozenset({"awaiting_delivery", "readmitted_awaiting", "discharged_undelivered"})

COUNT_KEYS = (
    # Screening (Form A)
    "screened", "eligible", "not_eligible", "screen_failures", "pending", "consented",
    "consent_refused", "drafts",
    # Delivery and randomisation (Form B)
    "awaiting_delivery", "delivered", "needed_ppv", "randomised", "not_randomised", "no_ppv",
    "randomised_in_error",
)


def is_form_a_draft(row):
    """Save-for-Later / autosave Form A: never clicked Save.

    Historical rows from before is_complete was sent have is_complete NULL
    and stay out of this tile. New drafts always write is_complete.
    A recorded consent choice (Yes / No / Not approached) is a finished Form A,
    not a draft — even if explicitly_saved was not sent on older mobile saves.
    """
    if getattr(row, "explicitly_saved", None) is True:
        return False
    consent = getattr(row, "consent_given", None)
    if consent in ("No", "Yes", "Not approached"):
        return False
    return getattr(row, "is_complete", None) is not None


def scoped_screenings(db, sites):
    """Non-deleted Form A rows at the given sites."""
    if not sites:
        return []
    return (db.query(Screening)
            .filter(Screening.is_deleted.isnot(True))
            .filter(Screening.site_name.in_(list(sites)))
            .all())


def stage_items(db, rows):
    """[(screening row, status, stage key, Form B row or None)] for Form A rows."""
    """One item per baby: a twin mother gives two items, the second with
    b.first = False (so her Form A tiles are counted once)."""
    sids = [r.screening_id for r in rows if r.screening_id]
    form_b = defaultdict(list)
    if sids:
        for b in (db.query(BirthResuscitation.id, BirthResuscitation.screening_id, BirthResuscitation.enrollment_id,
                           BirthResuscitation.required_resuscitation, BirthResuscitation.randomised,
                           BirthResuscitation.baby_number, BirthResuscitation.blender_activated)
                  .filter(BirthResuscitation.screening_id.in_(sids)).all()):
            form_b[b.screening_id].append(b)
    out = []
    for r in rows:
        babies = sorted(form_b.get(r.screening_id, []), key=lambda x: (baby_no(x), x.id)) or [None]
        status = compute_screening_status(r)
        for i, row in enumerate(babies):
            b = None if row is None else SimpleNamespace(
                screening_id=row.screening_id, enrollment_id=row.enrollment_id,
                required_resuscitation=row.required_resuscitation,
                randomised=row.randomised, baby_number=baby_no(row), first=i == 0,
                blender_activated=row.blender_activated)
            key = patient_stage(status, r.consent_given, r.gestation_weeks, r.gestation_days,
                                b is not None, b.required_resuscitation if b else None,
                                b.randomised if b else None, b.blender_activated if b else None)
            if key == "awaiting_delivery":
                key = followup_stage(r.pregnancy_episodes, r.pregnancy_outcome, r.consent_withdrawn) or key
            out.append((r, status, key, b))
    return out


def tile_keys(status, consent_given, stage, b):
    """Which COUNT_KEYS tiles one Form A (+ one of its Form B) is counted in.
    A later twin (b.first False) only adds its own Form B tiles."""
    if b is not None and getattr(b, "first", True) is False:
        return _form_b_keys(b)
    keys = ["screened", {
        "Eligible": "eligible",
        "Not Eligible": "not_eligible",
        "Screen Failure": "screen_failures",
    }.get(status, "pending")]
    if consent_given == "Yes":
        keys.append("consented")
    elif consent_given == "No":
        keys.append("consent_refused")   # PI 2026-11-06; inside Not eligible

    if stage in AWAITING_STAGES:
        keys.append("awaiting_delivery")
    if b is None:
        return keys
    return keys + _form_b_keys(b)


def _form_b_keys(b):
    keys = ["delivered"]
    if b.randomised is True:
        keys.append("randomised")
    if b.required_resuscitation is True or b.randomised is True:
        keys.append("needed_ppv")
        if b.randomised is False:
            keys.append("not_randomised")
    elif b.required_resuscitation is False:
        # Randomised in error (randomised_in_error.py): its own tile, never "randomised"
        keys.append("randomised_in_error" if getattr(b, "blender_activated", None) is True else "no_ppv")
    return keys


def members(items):
    """{tile key: [screening_id, ...]} -- the records behind each count."""
    m = {k: [] for k in COUNT_KEYS}
    for r, status, stage, b in items:
        for k in tile_keys(status, r.consent_given, stage, b):
            m[k].append(r.screening_id)
        # Drafts = unfinished screenings only (PI 2026-11-04): a Form A whose
        # baby already has a Form B is past screening, even if Form A was
        # never finally saved (its own tick / data queries cover that).
        if b is None and is_form_a_draft(r):
            m["drafts"].append(r.screening_id)
    return m


def baby_members(items):
    """{Form B tile key: [{screening_id, enrollment_id, baby_number}, ...]} --
    one entry per baby, so a twin mother's list shows both babies (members()
    lists her screening id once per baby, which a list of Form A rows shows once)."""
    out = defaultdict(list)
    for r, _status, _stage, b in items:
        if b is None:
            continue
        for k in _form_b_keys(b):
            out[k].append({"screening_id": r.screening_id, "enrollment_id": b.enrollment_id,
                           "baby_number": b.baby_number})
    return dict(out)


def counts(items):
    return {k: len(v) for k, v in members(items).items()}


def counts_by_site(items):
    by_site = defaultdict(list)
    for it in items:
        by_site[it[0].site_name].append(it)
    return {site: counts(its) for site, its in by_site.items()}
