// An exclusion criterion found after consent was taken (gap reported 2026-12-22).
// No exclusion at screening, consent Yes, then an A4 exclusion answered Yes on
// Form A (rules PI 2026-12-27, see backend exclusion_after_consent.py): no baby randomised -> the consent
// is invalid (its record is kept), the baby is
// excluded and Form B onwards stays locked, a data query asks the site to
// confirm (EXCLUSION_AFTER_CONSENT), and the CONSORT counts the mother under
// "Excluded after screening". Same rules and words: backend
// exclusion_after_consent.py and the app's lib/utils/exclusion_after_consent.dart.

import { formatDateToDDMMYYYY } from "./datetime";

/** Form A A4 question -> the exclusion in words (no abbreviations). */
export const EXCLUSION_FIELDS = {
  exclusion_anomaly: "major structural anomaly suspected or confirmed before birth",
  fetal_hydrops: "fetal hydrops",
  decision_forego_resus: "decision to forego resuscitation",
  insufficient_time: "no time to approach for consent",
  iufd: "intrauterine fetal death",
};

/** Stored exclusion_reasons parts -> the same words. */
const REASON_WORDS = {
  "Structural anomaly": EXCLUSION_FIELDS.exclusion_anomaly,
  "Fetal hydrops": EXCLUSION_FIELDS.fetal_hydrops,
  "Forego resuscitation": EXCLUSION_FIELDS.decision_forego_resus,
  "Insufficient time": EXCLUSION_FIELDS.insufficient_time,
  IUFD: EXCLUSION_FIELDS.iufd,
};

export const LOCK_REASON = "exclusion_after_consent";

/** Form A A5 consent fields, locked while an exclusion is Yes after consent. */
export const CONSENT_FIELDS = [
  "consent_given", "consent_taken_by", "consent_datetime", "consent_form_version", "consent_language",
  "relationship_to_participant", "relationship_other", "video_pis_shown",
  "reason_for_consent_refusal_list", "reason_for_consent_refusal_other",
  "reason_not_approached_list", "reason_not_approached_other",
  "consent_signature_image", "consent_signature_captured_at",
];

/** Words of the exclusions answered Yes on the form. */
export function exclusionsInWords(formData) {
  return Object.keys(EXCLUSION_FIELDS)
    .filter((k) => formData?.[k] === "Yes")
    .map((k) => EXCLUSION_FIELDS[k]);
}

/** Words of a saved record's exclusion_reasons. */
export function savedExclusionsInWords(record) {
  return String(record?.exclusion_reasons || "")
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean)
    .map((p) => REASON_WORDS[p] || p.charAt(0).toLowerCase() + p.slice(1));
}

/** A saved Form A record with an exclusion and consent Yes. */
export function isExclusionAfterConsent(record) {
  return !!record?.exclusion_present && record?.consent_given === "Yes";
}

/** The form (being edited) with consent Yes and an exclusion answered Yes. */
export function formHasExclusionAfterConsent(formData) {
  return formData?.consent_given === "Yes" && exclusionsInWords(formData).length > 0;
}

/** Exclusions that cannot be recorded after consent (PI 2026-12-27). */
export const NOT_AFTER_CONSENT = {
  iufd: "Intrauterine fetal death cannot be recorded as an exclusion after consent: it is a stillbirth. "
    + "Record it as the pregnancy outcome (Stillbirth) on Form A, or on Form B 22 Not done.",
  insufficient_time: "\"No time to approach for consent\" cannot be recorded after consent was taken.",
};

export const ANOMALY_AFTER_BIRTH_MESSAGE =
  "A structural anomaly is an exclusion only if it was suspected or confirmed before birth. "
  + "If it was first found after birth, the baby stays in the trial: record the anomaly in the outcome forms, "
  + "not as an exclusion on Form A.";

/** What changed and why. `words` = the exclusions, `consentAt` = consent date and time,
 *  `randomised` = a baby of hers was already randomised. Same words: backend explanation(). */
export function exclusionAfterConsentMessage(words, consentAt, randomised = false) {
  const which = words && words.length ? words.join(", ") : "an exclusion criterion";
  const when = consentAt ? formatDateToDDMMYYYY(consentAt) : "";
  const consent = when ? `Consent was taken on ${when}` : "Consent was already taken";
  const head = `${consent}, and an exclusion criterion was then recorded on Form A: ${which}. `;
  if (randomised) {
    return head + "The baby was already randomised, so the baby stays in the trial: every form stays open "
      + "and follow-up and SAE reporting continue. The baby is shown as found ineligible after "
      + "randomisation; the Global PI or the Project Scientist confirms it.";
  }
  return head + "The consent is invalid: it stays on record but is not counted as consent. The mother is "
    + "excluded after consent: Form B and the forms after it are closed.";
}

/** Forms after Form A close for an exclusion after consent only when no baby was randomised. */
export function exclusionAfterConsentLocks(record) {
  return isExclusionAfterConsent(record) && !record?.randomised_any;
}

/**
 * The popup to show when an A4 question is changed to Yes while consent is Yes,
 * or null. `name`/`value` = the change, `formData` = the form before it,
 * `facts` = { has_form_b, randomised_any } from the server.
 *  kind "blocked": the change is not allowed (IUFD, no time) and is not made;
 *  kind "ask_known": structural anomaly once the baby is born: known before birth?
 *  kind "confirm": say what this changes.
 */
export function exclusionAfterConsentPrompt(name, value, formData, facts = {}) {
  if (!(name in EXCLUSION_FIELDS) || value !== "Yes") return null;
  if (formData?.consent_given !== "Yes" || formData?.[name] === "Yes") return null;
  if (NOT_AFTER_CONSENT[name]) {
    return { kind: "blocked", name, title: "Not an exclusion after consent", message: NOT_AFTER_CONSENT[name] };
  }
  const words = exclusionsInWords({ ...formData, [name]: value });
  const message = exclusionAfterConsentMessage(words, formData?.consent_datetime, !!facts.randomised_any);
  const ask = name === "exclusion_anomaly" && !!facts.has_form_b && formData?.anomaly_known_before_birth !== "Yes";
  return {
    kind: ask ? "ask_known" : "confirm",
    name,
    previous: formData?.[name] ?? "",
    title: "Exclusion criterion recorded after consent",
    message,
  };
}

export const LOCK_MESSAGE =
  "Other forms locked: an exclusion criterion was recorded after consent was taken. The consent is invalid (kept on record).";
