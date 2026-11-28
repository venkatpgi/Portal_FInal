import { calcPMA, describePmaForSpan } from "./pma";

test("calcPMA adds DOL to GA", () => {
  expect(calcPMA(28, 0, 1)).toEqual({ weeks: 28, days: 0, label: "28+0 wks" });
  expect(calcPMA(28, 0, 8).label).toBe("29+0 wks");
});

test("describePmaForSpan mirrors DOL switches", () => {
  const span = { startDay: 2, born: null, switches: [{ day: 3, at: new Date() }] };
  expect(describePmaForSpan(span, 28, 0)).toBe("29+0 wks → 29+1 wks");
});