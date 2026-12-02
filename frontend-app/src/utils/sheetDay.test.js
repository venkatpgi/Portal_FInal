import { firstSheetDate, sheetLabel } from "./sheetDay";
import { dmsWindowStart, entryInDmsWindow } from "./dmsDayWindow";

test("first sheet: born before 08:00 -> night sheet the day before", () => {
  expect(firstSheetDate("2026-11-30", "03:00")).toBe("2026-11-29");
  expect(firstSheetDate("2026-12-01", "07:55")).toBe("2026-11-30");
  expect(firstSheetDate("2026-03-01", "02:00")).toBe("2026-02-28");
});

test("first sheet: born at or after 08:00, or time unknown -> date of birth", () => {
  expect(firstSheetDate("2026-11-30", "08:00")).toBe("2026-11-30");
  expect(firstSheetDate("2026-11-30", "20:00")).toBe("2026-11-30");
  expect(firstSheetDate("2026-11-30", "")).toBe("2026-11-30");
});

test("sheet label", () => {
  expect(sheetLabel("2026-11-29")).toBe("29 Nov");
});

test("DMS window: the first sheet starts at birth, even on the night sheet", () => {
  const s = dmsWindowStart("2026-11-29", "2026-11-30", "03:00");
  expect(s.getHours()).toBe(3);
  expect(s.getDate()).toBe(30);
  const early = { date: "2026-11-30", time: "05:00" };
  expect(entryInDmsWindow("2026-11-29", early, "2026-11-30", "2026-11-30", "03:00")).toBe(true);
  expect(entryInDmsWindow("2026-11-30", early, "2026-11-30", "2026-11-30", "03:00")).toBe(false);
});
