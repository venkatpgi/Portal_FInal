import { hiddenFormIFields, withoutHiddenFormIAnswers } from "./formIVisibleAnswers";

test("death details are dropped when the death answer is No", () => {
  const out = withoutHiddenFormIAnswers(
    { death36: false, death36_cause: "Sepsis", death36_date: "2026-12-07", death36_time: "10:00", death36_age_days: 3 },
    { death36: "No" },
  );
  expect(out).toMatchObject({ death36: false, death36_cause: null, death36_date: null, death36_time: null, death36_age_days: null });
});

test("details stay while their answer shows them", () => {
  const fd = { death40: "Yes", nec44_stage: "Yes", rop36: "Yes", encounter40_method: "Telephonic", encounter40_other: "Others" };
  const hidden = hiddenFormIFields(fd);
  ["death40_cause", "nec44_date", "nec44_surgery", "rop36_date", "encounter40_other", "encounter40_other_text"]
    .forEach((k) => expect(hidden.has(k)).toBe(false));
});

test("encounter other text only under Telephonic + Others", () => {
  expect(hiddenFormIFields({ encounter36_method: "Direct", encounter36_other: "Others" }).has("encounter36_other_text")).toBe(true);
  expect(hiddenFormIFields({ encounter36_method: "Telephonic", encounter36_other: "Attendant" }).has("encounter36_other_text")).toBe(true);
  expect(hiddenFormIFields({ encounter36_method: "Telephonic", encounter36_other: "Attendant" }).has("encounter36_other")).toBe(false);
});

test("BPD dates follow their grade; 44 wk ROP follows rop44_assessed", () => {
  const h = hiddenFormIFields({ bpd36_jensen_grade: "", bpd36_nichd_grade: "Room air → No BPD", rop44_assessed: "No" });
  expect(h.has("bpd36_jensen_date")).toBe(true);
  expect(h.has("bpd36_nichd_date")).toBe(false);
  expect(h.has("rop44_date")).toBe(true);
});

test("fields not in the payload are not added", () => {
  expect(withoutHiddenFormIAnswers({ a: 1 }, {})).toEqual({ a: 1 });
});
