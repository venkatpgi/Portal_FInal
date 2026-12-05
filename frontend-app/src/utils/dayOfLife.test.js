import { birthMoment, dayOfLife } from "./dayOfLife";

test("DOL 1 when steroid dose within 24h of birth", () => {
  const birth = birthMoment("2026-11-30", "03:00");
  const dose = new Date("2026-11-30T04:00:00");
  expect(dayOfLife(birth, dose)).toBe(1);
});

test("DOL 2 on the second calendar period after birth", () => {
  const birth = birthMoment("2026-11-30", "03:00");
  const dose = new Date("2026-12-01T10:00:00");
  expect(dayOfLife(birth, dose)).toBe(2);
});