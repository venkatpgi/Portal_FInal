import {
  describeDmsSheetWindowBanner,
  dmsExpectedSlots,
  dmsSlotCalendarDate,
  entryInDmsWindow,
  flowsheetSlotIsBeforeBirth,
  formatDmsSlotRange,
  formatDmsSlotStart,
} from "./dmsDayWindow";

test("dmsExpectedSlots start at 08:00 and end at 07:00 for 1h cadence", () => {
  expect(dmsExpectedSlots(2)[0]).toBe("08:00");
  expect(dmsExpectedSlots(2)).toContain("00:00");
  const hourly = dmsExpectedSlots(1);
  expect(hourly[0]).toBe("08:00");
  expect(hourly[hourly.length - 1]).toBe("07:00");
});

test("formatDmsSlotRange shows hour block (respiratory)", () => {
  expect(formatDmsSlotRange("08:00", 1)).toMatch(/8:00 AM.*9:00 AM/);
  expect(formatDmsSlotRange("07:00", 1)).toMatch(/7:00 AM.*8:00 AM/);
});

test("formatDmsSlotStart shows slot start only", () => {
  expect(formatDmsSlotStart("08:00")).toBe("08:00 am");
  expect(formatDmsSlotStart("12:00")).toBe("12:00 pm");
  expect(formatDmsSlotStart("07:00")).toBe("07:00 am");
});

test("1h slot order is 08:00 through 07:00 within NICU day", () => {
  const slots = dmsExpectedSlots(1);
  expect(slots[0]).toBe("08:00");
  expect(slots[slots.length - 1]).toBe("07:00");
  expect(slots.indexOf("00:00")).toBeGreaterThan(slots.indexOf("23:00"));
});

test("overnight entry before anchor 08:00 counts on anchor day", () => {
  const anchor = "2026-01-10";
  const e = { date: anchor, time: "03:00", glucose: 1 };
  expect(entryInDmsWindow(anchor, e, anchor)).toBe(true);
});

test("post-midnight slots use next calendar date", () => {
  expect(dmsSlotCalendarDate("2026-01-10", "02:00")).toBe("2026-01-11");
  expect(dmsSlotCalendarDate("2026-01-10", "10:00")).toBe("2026-01-10");
});

test("pre-08:00 on calendar day 2 belongs to helper day 2 anchor", () => {
  const dob = "2026-01-10";
  const day2 = "2026-01-11";
  const e = { date: day2, slot_time: "07:00", ph: 6.5 };
  expect(entryInDmsWindow(dob, e, dob, dob, "07:00")).toBe(false);
  expect(entryInDmsWindow(day2, e, dob, dob, "07:00")).toBe(true);
});

test("birth day pH windows TOB→08 DOB; day2 ends 08:00 on 2 Jan", () => {
  const dob = "2026-01-01";
  const day2 = "2026-01-02";
  const day3 = "2026-01-03";
  const early = { date: dob, time: "07:15", ph: 7.0 };
  const late = { date: dob, time: "08:15", ph: 7.1 };
  const day3Only = { date: day2, time: "08:30", ph: 7.2 };
  expect(entryInDmsWindow(dob, early, dob, dob, "07:00")).toBe(true);
  expect(entryInDmsWindow(day2, early, dob, dob, "07:00")).toBe(false);
  expect(entryInDmsWindow(dob, late, dob, dob, "07:00")).toBe(false);
  expect(entryInDmsWindow(day2, late, dob, dob, "07:00")).toBe(true);
  expect(entryInDmsWindow(day2, day3Only, dob, dob, "07:00")).toBe(false);
  expect(entryInDmsWindow(day3, day3Only, dob, dob, "07:00")).toBe(true);
});

test("birth-date pre-08:00 scheduled slots before TOB are before birth", () => {
  const dob = "2026-01-01";
  const min = "07:00";
  expect(flowsheetSlotIsBeforeBirth(dob, "00:00", min, dob, "07:00")).toBe(true);
  expect(flowsheetSlotIsBeforeBirth(dob, "06:00", min, dob, "07:00")).toBe(true);
  expect(flowsheetSlotIsBeforeBirth(dob, "08:00", min, dob, "07:00")).toBe(false);
  expect(flowsheetSlotIsBeforeBirth(dob, "06:00", min, dob, "07:00")).toBe(true);
  expect(flowsheetSlotIsBeforeBirth(dob, "06:00", min, dob, "2026-01-01T07:00:00")).toBe(true);
  expect(flowsheetSlotIsBeforeBirth(dob, "06:00", min, null, null)).toBe(true);
});

test("sheet window banner uses 08:00 start and 07:00 inclusive end", () => {
  const banner = describeDmsSheetWindowBanner("2026-01-10");
  expect(banner?.primary).toMatch(/9 Jan 2026 08:00/);
  expect(banner?.primary).toMatch(/10 Jan 2026 07:00/);
  expect(banner?.primary).toContain("(IST");
  expect(banner?.secondary).toContain("8:00 AM–7:00 AM");
});