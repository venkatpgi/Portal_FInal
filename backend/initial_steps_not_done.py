"""Form B 22. Initial steps "Not done" (PI 2026-12-27).

"Not required" is for a vigorous baby. "Not done" is reserved for two
scenarios, given in 22 (a):
  - Declared stillbirth by obstetrician: the mother stays consented; the baby
    is not randomised and the CONSORT shows it as a stillbirth, never as a
    vigorous baby who needed no PPV;
  - Decision to forego resuscitation: like the Form A exclusion of the same
    name, but decided after Form A. The consent becomes INVALID: it is kept
    on record (never erased), but the mother is no longer counted as
    consented in the CONSORT or the TSC report. She is counted under
    "Excluded after screening", on the line "exclusion found after consent
    was taken". If a twin of hers was randomised, her consent stays valid
    (that baby stays in the trial) and the forego baby is shown under
    "Form B saved, not randomised".

"Other" (specify in free text) is back (PI 2026-12-28): a chance to write
down an unforeseen reason that is neither a stillbirth nor a forego. Like a
forego, it makes the consent INVALID (no baby randomised), but it is shown
on its own CONSORT line, never counted as a forego or a stillbirth. With a
randomised twin the consent stays valid and the baby is shown under
"Form B saved, not randomised".
"""
from __future__ import annotations

from datetime import date

STILLBIRTH = "Declared stillbirth by obstetrician"
FOREGO = "Decision to forego resuscitation"
OTHER = "Other"
REASONS = (STILLBIRTH, FOREGO, OTHER)

# 22 (a) reasons that make the consent invalid when no baby is randomised
# (PI 2026-12-27 forego; PI 2026-12-28 Other). A stillbirth keeps it.
INVALIDATING = (FOREGO, OTHER)

CONSENT_INVALID_NOTE = ("Consent invalid: initial steps were not done (Form B 22, 22 (a) decision to forego "
                        "resuscitation or Other reason). The consent is kept on record but no longer counts "
                        "as consent; the mother is counted under Excluded after screening.")

# The Form B 22 check (Not required for a baby not normal at birth) is
# prospective (PI 2026-12-27): only Form B first saved on or after this day.
INITIAL_STEPS_QUERY_FROM = date(2026, 12, 27)


def forego_sql(s: str = "s", births: str = "birth_resuscitation", reasons=INVALIDATING) -> str:
    """SQL condition: mother `s` (screenings row, with consent_asof when
    births is an as-of subquery, else consent_given) has a Form B with
    initial steps Not done for one of `reasons` (default: every reason that
    makes the consent invalid, forego and Other) and no randomised baby."""
    consent = f"{s}.consent_asof" if births != "birth_resuscitation" else f"{s}.consent_given"
    listed = ", ".join(f"'{r}'" for r in reasons)
    return (f"COALESCE(({consent} = 'Yes' "
            f"AND EXISTS (SELECT 1 FROM {births} nd WHERE nd.screening_id = {s}.screening_id "
            f"AND nd.initial_steps_not_done IS TRUE AND nd.initial_steps_not_done_reason IN ({listed})) "
            f"AND NOT EXISTS (SELECT 1 FROM birth_resuscitation nr WHERE nr.screening_id = {s}.screening_id "
            f"AND nr.randomised IS TRUE)), FALSE)")


def forego_mothers(db, end: date | None = None) -> set:
    """Screening ids whose consent is invalid because Form B records initial
    steps Not done for forego or Other, no baby randomised (born by `end`)."""
    from sqlalchemy import text
    births = ("(SELECT * FROM birth_resuscitation WHERE date_of_birth IS NULL OR date_of_birth <= :end)"
              if end else "birth_resuscitation")
    sql = (f"SELECT s.screening_id FROM screenings s WHERE s.is_deleted IS NOT TRUE AND "
           + forego_sql("s").replace("FROM birth_resuscitation nd", f"FROM {births} nd"))
    params = {"end": end.isoformat()} if end else {}
    return {r[0] for r in db.execute(text(sql), params)}


def consent_invalid_note(db, screening_id: str | None) -> str | None:
    """Form A: the note shown with the consent when it is invalid."""
    if not screening_id:
        return None
    return CONSENT_INVALID_NOTE if screening_id in forego_mothers(db) else None


# ---- Two stillbirth routes that agree (PI 2026-12-27) ----------------------
# 1. Recognised before the delivery team opens Form B: Form A pregnancy
#    outcome "Stillbirth", no Form B (PI 2026-12-01).
# 2. Recognised at birth with Form B open: Form B 22 Not done, Declared
#    stillbirth by obstetrician. Form A's pregnancy outcome is then filled in
#    as Stillbirth (every baby of hers stillborn), and Form A accepts
#    "Stillbirth" with such a Form B.
# Both count on one CONSORT line "Stillbirth" (consented, not randomised);
# the data query STILLBIRTH_FORMS_DISAGREE follows any disagreement. A baby
# resuscitated with the blender was randomised: a randomised baby who died,
# never a stillbirth here.

def is_stillbirth_form_b(row) -> bool:
    get = (lambda k: row.get(k)) if isinstance(row, dict) else (lambda k: getattr(row, k, None))
    return get("initial_steps_not_done") is True and get("initial_steps_not_done_reason") == STILLBIRTH


def form_b_rows(db, screening_id) -> list:
    from models import BirthResuscitation
    if not screening_id:
        return []
    return db.query(BirthResuscitation).filter(BirthResuscitation.screening_id == screening_id).all()


def all_babies_stillborn(db, screening_id) -> bool:
    """She has a Form B and every Form B of hers records a declared stillbirth."""
    rows = form_b_rows(db, screening_id)
    return bool(rows) and all(is_stillbirth_form_b(r) for r in rows)


def stillbirth_outcome_update(screening, rows) -> dict | None:
    """Form A fields to set once every baby is a declared stillbirth on Form B:
    {"pregnancy_outcome": "Stillbirth", "pregnancy_outcome_date": dob}, or
    None. Only an empty outcome or "Delivered here" is changed (anything
    else is left for the data query)."""
    if not rows or not all(is_stillbirth_form_b(r) for r in rows):
        return None
    if (getattr(screening, "pregnancy_outcome", None) or "") not in ("", "Delivered here"):
        return None
    dobs = [r.date_of_birth for r in rows if getattr(r, "date_of_birth", None)]
    return {"pregnancy_outcome": "Stillbirth", "pregnancy_outcome_date": min(dobs) if dobs else None}
