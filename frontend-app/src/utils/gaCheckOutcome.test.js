import { gaCheckFormAOutcome, gaCheckFormAShortLabel } from "./gaCheckOutcome";

test("exclusion found after consent shows consent invalid, not consented", () => {
  const e = { form_a_consent: "Invalid", screening_id: "01-0021", has_form_a: true };
  expect(gaCheckFormAOutcome(e)).toEqual({ label: "Consent invalid — 01-0021", tone: "refused" });
  expect(gaCheckFormAShortLabel(e)).toBe("Consent invalid");
  expect(gaCheckFormAOutcome({ form_a_consent: "Yes", has_form_a: true }).label).toBe("Form A consented");
});
