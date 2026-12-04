import { mmlDefaultSheetDate, nicuDayNumberFromDay1 } from "./datetime";

// The DMS and helpers open the current day (PI 2026-12-04): a sheet runs
// 08:00 -> 07:59 next morning.
test("DMS opens 04/12 until 05/12 07:59, then 05/12", () => {
  expect(mmlDefaultSheetDate(new Date(2026, 11, 4, 16, 30))).toBe("2026-12-04");
  expect(mmlDefaultSheetDate(new Date(2026, 11, 5, 7, 59))).toBe("2026-12-04");
  expect(mmlDefaultSheetDate(new Date(2026, 11, 5, 8, 0))).toBe("2026-12-05");
  expect(mmlDefaultSheetDate(new Date(2026, 11, 6, 7, 59))).toBe("2026-12-05");
});

test("helper day follows the same 08:00 change", () => {
  expect(nicuDayNumberFromDay1("2026-12-01", new Date(2026, 11, 5, 7, 59))).toBe(4);
  expect(nicuDayNumberFromDay1("2026-12-01", new Date(2026, 11, 5, 8, 0))).toBe(5);
});
