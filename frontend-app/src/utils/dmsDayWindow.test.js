import {
  describeDmsSheetWindowBanner,
  dmsExpectedSlots,
  dmsSlotCalendarDate,
  entryInDmsWindow,
} from "./dmsDayWindow";

test("dmsExpectedSlots start at 08:00", () => {
  expect(dmsExpectedSlots(2)[0]).toBe("08:00");
  expect(dmsExpectedSlots(2)).toContain("00:00");
});

test("overnight entry counts toward anchor window", () => {
  const anchor = "2026-01-10";
  const next = "2026-01-11";
  const e = { date: next, time: "03:00", glucose: 1 };
  expect(entryInDmsWindow(anchor, e, next)).toBe(true);
  expect(entryInDmsWindow(anchor, e, anchor)).toBe(true);
});

test("post-midnight slots use next calendar date", () => {
  expect(dmsSlotCalendarDate("2026-01-10", "02:00")).toBe("2026-01-11");
  expect(dmsSlotCalendarDate("2026-01-10", "10:00")).toBe("2026-01-10");
});

test("sheet window banner uses 08:00 endpoints", () => {
  const banner = describeDmsSheetWindowBanner("2026-01-10");
  expect(banner?.primary).toMatch(/10 Jan 2026 08:00/);
  expect(banner?.primary).toMatch(/11 Jan 2026 08:00/);
  expect(banner?.primary).toContain("(IST)");
  expect(banner?.secondary).toContain("default open sheet = yesterday");
});