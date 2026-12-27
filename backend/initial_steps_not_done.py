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

The 22 (a) "Other" reason of the first version (Harsh #174) is gone.
"""
from __future__ import annotations

from datetime import date

STILLBIRTH = "Declared stillbirth by obstetrician"
FOREGO = "Decision to forego resuscitation"
REASONS = (STILLBIRTH, FOREGO)

CONSENT_INVALID_NOTE = ("Consent invalid: a decision to forego resuscitation was recorded on Form B "
                        "(22. Initial steps Not done). The consent is kept on record but no longer counts "
                        "as consent; the mother is counted under Excluded after screening.")

# The Form B 22 check (Not required for a baby not normal at birth) is
# prospective (PI 2026-12-27): only Form B first saved on or after this day.
INITIAL_STEPS_QUERY_FROM = date(2026, 12, 27)


def forego_sql(s: str = "s", births: str = "birth_resuscitation") -> str:
    """SQL condition: mother `s` (screenings row, with consent_asof when
    births is an as-of subquery, else consent_given) has a Form B with a
    decision to forego resuscitation and no randomised baby."""
    consent = f"{s}.consent_asof" if births != "birth_resuscitation" else f"{s}.consent_given"
    return (f"COALESCE(({consent} = 'Yes' "
            f"AND EXISTS (SELECT 1 FROM {births} nd WHERE nd.screening_id = {s}.screening_id "
            f"AND nd.initial_steps_not_done IS TRUE AND nd.initial_steps_not_done_reason = '{FOREGO}') "
            f"AND NOT EXISTS (SELECT 1 FROM birth_resuscitation nr WHERE nr.screening_id = {s}.screening_id "
            f"AND nr.randomised IS TRUE)), FALSE)")


def forego_mothers(db, end: date | None = None) -> set:
    """Screening ids whose consent is invalid because of a decision to forego
    resuscitation recorded on Form B (babies born by `end`)."""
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
