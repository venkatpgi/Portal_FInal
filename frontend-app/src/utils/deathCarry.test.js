import { deathDay, formINotes, formKNote, helper4Note, hospitalCourseNote, saeNote, weekDate } from "./deathCarry";

jest.mock("../api/axios", () => ({ get: jest.fn() }));

// as GET /enrollment/{id}/death-facts (backend death_carry.facts_from)
const facts = (kw = {}) => ({
  dob: "2026-12-11", ga_days: 28 * 7, sheet1: "2026-12-11",
  form_h_outcome: null, form_h_date: null, died: false, death_date: null, death_time: null,
  helper4_death_day: null, helper4_death_date: null, helper4_yes_days: [], sae_deaths: [], ...kw,
});
const diedOnDms = (date = "2026-12-13", kw = {}) => facts({
  form_h_outcome: "Died", form_h_date: date, died: true, death_date: date, death_time: "03:10", ...kw,
});

test("Helper 4: Survived Yes on the day of death, No while discharged", () => {
  const f = diedOnDms();
  expect(deathDay(f)).toBe(3);
  expect(helper4Note(f, 3, true)).toMatch(/Survived the day: Yes.*13\/12\/2026 \(Day 3\)/);
  expect(helper4Note(f, 2, true)).toBe("");
  expect(helper4Note(f, 3, false)).toBe("");
  const out = facts({ form_h_outcome: "Discharged", form_h_date: "2026-12-20" });
  expect(helper4Note(out, 4, false)).toMatch(/outcome is Discharged \(20\/12\/2026\)/);
});

test("hospital course outcome against Helper 4 and the SAE report", () => {
  const f = facts({ helper4_death_day: 1, helper4_death_date: "2026-12-11", died: true, death_date: "2026-12-11",
    sae_deaths: [{ id: 7, date: "2026-12-11" }] });
  expect(hospitalCourseNote(f, "Discharged")).toMatch(/^The outcome is Discharged, but Helper 4 Day 1 .* \(#7\)/);
  expect(hospitalCourseNote(f, "Died")).toBe("");
  expect(hospitalCourseNote(facts(), "Discharged")).toBe("");
});

test("Form I: walkthrough case, died on the day of birth with 7 days blank", () => {
  const n = formINotes(diedOnDms("2026-12-11"), { mortality_7_days: "", mortality_28_days: "Yes", mortality_in_hospital: "Yes" });
  expect(n.map((x) => x.field)).toEqual(["mortality_7_days"]);
  expect(n[0].text).toMatch(/age 0 days/);
  expect(formINotes(diedOnDms("2027-01-30"), {}).map((x) => x.field)).toEqual(["mortality_in_hospital"]);
  expect(formINotes(facts({ form_h_outcome: "Back referred", form_h_date: "2026-12-20" }), {})).toEqual([]);
});

test("Form K: Death No for a week reached after the death", () => {
  const f = diedOnDms();
  expect(weekDate(f, 36)).toBe("2027-02-05");
  expect(formKNote(f, 36, "No")).toMatch(/before 36 weeks \(reached on 05\/02\/2027\)/);
  expect(formKNote(f, 36, "Yes")).toBe("");
  expect(formKNote(diedOnDms("2027-02-20"), 36, "No")).toBe("");
});

test("SAE report: death not in the daily sheet, or on another date", () => {
  expect(saeNote(facts(), null)).toMatch(/daily monitoring sheet has none/);
  expect(saeNote(diedOnDms(), "2026-12-13")).toBe("");
  expect(saeNote(diedOnDms(), "2026-12-14")).toMatch(/14\/12\/2026.*13\/12\/2026/);
});
