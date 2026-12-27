"""An exclusion criterion found after consent was taken (gap reported 2026-12-22;
rules of the PI 2026-12-27).

At screening no Form A exclusion criterion (A4) was present, the mother gave
consent, and later an exclusion is found (often after Form B is opened, e.g.
an anomaly known before birth but missed at screening). Rules:
  - only three criteria can be recorded after consent (AFTER_CONSENT_ALLOWED):
    major structural anomaly, fetal hydrops, decision to forego
    resuscitation. IUFD after consent is a stillbirth (Form A pregnancy
    outcome / Form B 22 Not done); "no time to approach for consent" cannot
    happen once consent is taken. The server refuses the other two;
  - a structural anomaly recorded once the baby is born (a Form B exists) is
    an exclusion only if it was known (suspected or confirmed) BEFORE birth:
    Form A asks, and stores anomaly_known_before_birth = "Yes". An anomaly
    first found after birth is not an exclusion: the baby stays in the
    trial and the anomaly goes in the outcome forms;
  - NO baby of hers randomised: the consent is INVALID (kept on record, never
    erased), the mother is counted under "Excluded after screening" on the
    line "exclusion found after consent was taken", not as consented, and
    Form B onwards is closed (what was entered stays);
  - a baby ALREADY RANDOMISED: the baby stays in the trial (intention to
    treat). The exclusion is recorded on Form A, every form stays open
    (follow-up, SAE reporting), the CONSORT shows the baby under Randomised
    on the line "found ineligible after randomisation", and a data query
    (EXCLUSION_AFTER_RANDOMISATION, second sign-off) asks the Global PI or
    the Project Scientist to confirm. How such babies are analysed is for
    the analysis plan / DSMB, not the portal;
  - the consent answers (A5) are locked while such an exclusion stands.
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
INELIGIBLE_LABEL = "Of these, found ineligible after randomisation"
# Form A exclusion_reasons parts that may be recorded after consent (PI 2026-12-27)
AFTER_CONSENT_ALLOWED = ("Structural anomaly", "Fetal hydrops", "Forego resuscitation")
NOT_AFTER_CONSENT = {
    "IUFD": ("Intrauterine fetal death cannot be recorded as an exclusion after consent: it is a stillbirth. "
             "Record it as the pregnancy outcome (Stillbirth) on Form A, or on Form B 22 Not done."),
    "Insufficient time": ("\"No time to approach for consent\" cannot be recorded after consent was taken."),
}
ANOMALY_AFTER_BIRTH_MESSAGE = (
    "A structural anomaly is an exclusion only if it was suspected or confirmed before birth. "
    "If it was first found after birth, the baby stays in the trial: record the anomaly in the outcome forms, "
    "not as an exclusion on Form A.")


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


def explanation(row, randomised: bool = False) -> str:
    """What changed and why, in words (popup, data query). `randomised`: a
    baby of hers was already randomised."""
    words = reasons(row)
    which = ", ".join(words) if words else "an exclusion criterion"
    when = _dmy(_get(row, "consent_datetime"))
    consent = f"Consent was taken on {when}" if when else "Consent was already taken"
    head = f"{consent}, and an exclusion criterion was then recorded on Form A: {which}. "
    if randomised:
        return (head + "The baby was already randomised, so the baby stays in the trial: every form stays open "
                "and follow-up and SAE reporting continue. The baby is shown as found ineligible after "
                "randomisation; the Global PI or the Project Scientist confirms it.")
    return (head + "The consent is invalid: it stays on record but is not counted as consent. The mother is "
            "excluded after consent: Form B and the forms after it are closed.")


def randomised_screenings(db, screening_ids=None) -> set:
    """Screening ids with at least one randomised baby (Form B randomised)."""
    from models import BirthResuscitation
    q = db.query(BirthResuscitation.screening_id).filter(BirthResuscitation.randomised.is_(True))
    if screening_ids is not None:
        ids = [i for i in screening_ids if i]
        if not ids:
            return set()
        q = q.filter(BirthResuscitation.screening_id.in_(ids))
    return {r[0] for r in q.distinct()}


def has_form_b(db, screening_id) -> bool:
    from models import BirthResuscitation
    return bool(screening_id) and db.query(BirthResuscitation.id).filter(
        BirthResuscitation.screening_id == screening_id).first() is not None


def _parts(v) -> set:
    return {p.strip() for p in str(v or "").split(",") if p.strip()}


def after_consent_error(entry, update: dict, form_b_exists: bool) -> str | None:
    """Refusal text when a save records, after consent, an exclusion that may
    not be recorded then (IUFD, no time), or a structural anomaly once the
    baby is born without saying it was known before birth; None otherwise.
    Only exclusions newly added by this save are checked."""
    consent = update["consent_given"] if "consent_given" in update else _get(entry, "consent_given")
    if (_get(entry, "consent_given") or "") != "Yes" or consent != "Yes" or "exclusion_reasons" not in update:
        return None
    added = _parts(update.get("exclusion_reasons")) - _parts(_get(entry, "exclusion_reasons"))
    for part, msg in NOT_AFTER_CONSENT.items():
        if part in added:
            return msg
    if "Structural anomaly" in added and form_b_exists:
        known = update.get("anomaly_known_before_birth", _get(entry, "anomaly_known_before_birth"))
        if known != "Yes":
            return ANOMALY_AFTER_BIRTH_MESSAGE
    return None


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
                          "taken. The consent stays on record as it was and cannot be changed.")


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
