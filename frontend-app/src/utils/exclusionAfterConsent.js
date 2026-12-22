// An exclusion criterion found after consent was taken (gap reported 2026-12-22).
// No exclusion at screening, consent Yes, then an A4 exclusion answered Yes on
// Form A: the consent is no longer valid (its record is kept for the audit trail), the baby is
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

/** What changed and why. `words` = the exclusions, `consentAt` = consent date and time. */
export function exclusionAfterConsentMessage(words, consentAt) {
  const which = words && words.length ? words.join(", ") : "an exclusion criterion";
  const when = consentAt ? formatDateToDDMMYYYY(consentAt) : "";
  const consent = when ? `Consent was taken on ${when}` : "Consent was already taken";
  return `${consent}, and an exclusion criterion is now recorded on Form A: ${which}. `
    + "The consent is no longer valid. The baby is now excluded after consent: "
    + "the forms after Form A are locked.";
}

/**
 * The popup to show when an A4 question is changed to Yes while consent is Yes,
 * or null. `name`/`value` = the change, `formData` = the form before it.
 */
export function exclusionAfterConsentPrompt(name, value, formData) {
  if (!(name in EXCLUSION_FIELDS) || value !== "Yes") return null;
  if (formData?.consent_given !== "Yes" || formData?.[name] === "Yes") return null;
  const words = exclusionsInWords({ ...formData, [name]: value });
  return {
    name,
    previous: formData?.[name] ?? "",
    title: "Exclusion criterion recorded after consent",
    message: exclusionAfterConsentMessage(words, formData?.consent_datetime),
  };
}

export const LOCK_MESSAGE =
  "Other forms locked: an exclusion criterion was recorded after consent was taken. The consent is no longer valid.";
