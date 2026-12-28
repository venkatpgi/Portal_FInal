import {
  CONSENT_FIELDS,
  exclusionAfterConsentMessage,
  exclusionAfterConsentPrompt,
  exclusionsInWords,
  formHasExclusionAfterConsent,
  isExclusionAfterConsent,
  savedExclusionsInWords,
  LOCK_MESSAGE,
  exclusionAfterConsentLocks,
} from "./exclusionAfterConsent";

const consented = { consent_given: "Yes", consent_datetime: "2026-12-03T10:15", fetal_hydrops: "No", iufd: "No" };

describe("exclusion found after consent", () => {
  test("popup when an exclusion is changed to Yes after consent", () => {
    const p = exclusionAfterConsentPrompt("fetal_hydrops", "Yes", consented);
    expect(p.name).toBe("fetal_hydrops");
    expect(p.previous).toBe("No");
    expect(p.title).toBe("Exclusion criterion recorded after consent");
    expect(p.kind).toBe("confirm");
    expect(p.message).toBe(
      "Consent was taken on 03/12/2026, and an exclusion criterion was then recorded on Form A: fetal hydrops. "
      + "The consent is invalid: it stays on record but is not counted as consent. The mother is excluded after "
      + "consent: Form B and the forms after it are closed.");
  });

  test("no popup without consent, for No, for other fields, or when already Yes", () => {
    expect(exclusionAfterConsentPrompt("fetal_hydrops", "Yes", { consent_given: "" })).toBeNull();
    expect(exclusionAfterConsentPrompt("fetal_hydrops", "Yes", { consent_given: "No" })).toBeNull();
    expect(exclusionAfterConsentPrompt("fetal_hydrops", "No", consented)).toBeNull();
    expect(exclusionAfterConsentPrompt("consent_given", "Yes", consented)).toBeNull();
    expect(exclusionAfterConsentPrompt("fetal_hydrops", "Yes", { ...consented, fetal_hydrops: "Yes" })).toBeNull();
  });

  test("all exclusions in words, no abbreviations", () => {
    const fd = { exclusion_anomaly: "Yes", iufd: "Yes", fetal_hydrops: "No" };
    expect(exclusionsInWords(fd)).toEqual([
      "major structural anomaly suspected or confirmed before birth", "intrauterine fetal death"]);
    expect(savedExclusionsInWords({ exclusion_reasons: "Structural anomaly, IUFD" })).toEqual([
      "major structural anomaly suspected or confirmed before birth", "intrauterine fetal death"]);
  });

  test("saved record and form flags", () => {
    expect(isExclusionAfterConsent({ exclusion_present: true, consent_given: "Yes" })).toBe(true);
    expect(isExclusionAfterConsent({ exclusion_present: true, consent_given: null })).toBe(false);
    expect(isExclusionAfterConsent({ exclusion_present: false, consent_given: "Yes" })).toBe(false);
    expect(formHasExclusionAfterConsent({ ...consented, iufd: "Yes" })).toBe(true);
    expect(formHasExclusionAfterConsent(consented)).toBe(false);
  });

  test("message without a consent date, and the lock message says the consent is invalid", () => {
    expect(exclusionAfterConsentMessage([], "")).toMatch(/^Consent was already taken, and an exclusion criterion was then recorded on Form A: an exclusion criterion\./);
    expect(LOCK_MESSAGE).toMatch(/consent is invalid/);
    expect(exclusionAfterConsentMessage(["fetal hydrops"], "")).not.toMatch(/audit trail|data query/);
  });

  test("the consent fields that are locked", () => {
    expect(CONSENT_FIELDS).toEqual(expect.arrayContaining([
      "consent_given", "consent_taken_by", "relationship_to_participant", "consent_signature_image"]));
  });

  test("PI 2026-12-27: IUFD and no time cannot be recorded after consent", () => {
    expect(exclusionAfterConsentPrompt("iufd", "Yes", consented).kind).toBe("blocked");
    expect(exclusionAfterConsentPrompt("insufficient_time", "Yes", consented).kind).toBe("blocked");
  });

  test("PI 2026-12-27: anomaly once the baby is born asks whether it was known before birth", () => {
    expect(exclusionAfterConsentPrompt("exclusion_anomaly", "Yes", consented, { has_form_b: true }).kind).toBe("ask_known");
    expect(exclusionAfterConsentPrompt("exclusion_anomaly", "Yes", consented, { has_form_b: false }).kind).toBe("confirm");
    expect(exclusionAfterConsentPrompt("exclusion_anomaly", "Yes",
      { ...consented, anomaly_known_before_birth: "Yes" }, { has_form_b: true }).kind).toBe("confirm");
  });

  test("PI 2026-12-27: a randomised baby stays in the trial, nothing locks", () => {
    const p = exclusionAfterConsentPrompt("fetal_hydrops", "Yes", consented, { has_form_b: true, randomised_any: true });
    expect(p.message).toMatch(/already randomised, so the baby stays in the trial/);
    expect(exclusionAfterConsentLocks({ exclusion_present: true, consent_given: "Yes", randomised_any: true })).toBe(false);
    expect(exclusionAfterConsentLocks({ exclusion_present: true, consent_given: "Yes", randomised_any: false })).toBe(true);
  });
});
