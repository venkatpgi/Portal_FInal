"""An exclusion criterion found after consent was taken (gap reported 2026-12-22).

At screening no Form A exclusion criterion (A4) was present, the mother gave
consent, and later an exclusion is entered on Form A (for example fetal hydrops
seen on a later scan). Rules:
  - the consent becomes invalid (user 2026-12-22): it is no longer valid
    consent, but consent_given, the consent date and the signatures are kept
    as saved for the audit trail;
  - the baby is excluded as for any A4 exclusion (screening_status
    "Screen Failure"): Form B onwards stays locked, as for a baby excluded at
    screening;
  - the CONSORT counts the mother under "Excluded after screening" with her
    own line, "exclusion found after consent was taken", and no longer under
    "Consented, not randomised yet";
  - a data query (data_checks EXCLUSION_AFTER_CONSENT) asks the site to
    confirm the exclusion, once Form A has been saved with Save;
  - the web and the app show a popup before such a save, saying what changed.

Facts are worked out from the row as it stands (exclusion_present and
consent_given "Yes"): Form A hides the consent questions once an exclusion is
answered Yes, so a record with both was consented before the exclusion.
"""
from __future__ import annotations

from datetime import date, datetime

# exclusion_reasons parts (ScreeningForm.jsx / screening_form.dart) -> words
REASON_WORDS = {
    "Structural anomaly": "major structural anomaly suspected or confirmed before birth",
    "Fetal hydrops": "fetal hydrops",
    "Forego resuscitation": "decision to forego resuscitation",
    "Insufficient time": "no time to approach for consent",
    "IUFD": "intrauterine fetal death",
}
CONSORT_LABEL = "Exclusion found after consent was taken"


def _get(row, key):
    if row is None:
        return None
    return row.get(key) if isinstance(row, dict) else getattr(row, key, None)


def reasons(row) -> list[str]:
    """The exclusion criteria recorded on Form A, in words."""
    parts = [p.strip() for p in str(_get(row, "exclusion_reasons") or "").split(",") if p.strip()]
    return [REASON_WORDS.get(p, p[:1].lower() + p[1:]) for p in parts]


def found_after_consent(row) -> bool:
    """Exclusion present on a Form A whose consent is Yes."""
    return bool(_get(row, "exclusion_present")) and (_get(row, "consent_given") or "") == "Yes"


def _dmy(v) -> str | None:
    if isinstance(v, datetime):
        v = v.date()
    if isinstance(v, date):
        return v.strftime("%d/%m/%Y")
    s = str(v or "").strip()[:10]
    try:
        return date.fromisoformat(s).strftime("%d/%m/%Y")
    except ValueError:
        return None


def explanation(row) -> str:
    """What changed and why, in words (popup, data query)."""
    words = reasons(row)
    which = ", ".join(words) if words else "an exclusion criterion"
    when = _dmy(_get(row, "consent_datetime"))
    consent = f"Consent was taken on {when}" if when else "Consent was already taken"
    return (f"{consent}, and an exclusion criterion was then recorded on Form A: {which}. "
            "The consent is no longer valid. The baby is now excluded after consent: "
            "the forms after Form A are locked.")


# Form A A5 answers that may not change while an exclusion is Yes after consent
# (user 2026-12-22: the consent is locked, visibly, so no one edits it later).
# Signature images are left out: they are mirrored into other columns on save.
CONSENT_FIELDS = (
    "consent_given", "consent_taken_by", "consent_datetime", "consent_form_version", "consent_language",
    "relationship_to_participant", "relationship_other", "video_pis_shown",
    "reason_for_consent_refusal", "reason_for_consent_refusal_other",
    "reason_not_approached", "reason_not_approached_other",
)
CONSENT_LOCKED_MESSAGE = ("The consent is locked: an exclusion criterion was recorded on Form A after consent was "
                          "taken, so the consent is no longer valid and cannot be changed.")


def _norm(v):
    if isinstance(v, datetime):
        return v.isoformat(sep=" ")[:16]
    if v is None:
        return None
    s = str(v).strip()
    if not s:
        return None
    if len(s) >= 16 and s[4] == "-" and s[10] in "T ":
        return s[:10] + " " + s[11:16]
    return s


def consent_lock_error(entry, update: dict) -> str | None:
    """Refusal text when a save changes the consent of a Form A whose consent
    was Yes and whose exclusion is (or becomes) Yes; None otherwise. Setting
    the exclusion back to No in the same save lifts the lock."""
    if (_get(entry, "consent_given") or "") != "Yes":
        return None
    excl = update["exclusion_present"] if "exclusion_present" in update else _get(entry, "exclusion_present")
    if not excl:
        return None
    for f in CONSENT_FIELDS:
        if f in update and _norm(update[f]) != _norm(_get(entry, f)):
            return CONSENT_LOCKED_MESSAGE
    return None
