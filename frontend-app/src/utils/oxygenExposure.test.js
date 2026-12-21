import { oxygenExposureParts, oxygenExposure, oxygenExposureDisplay } from "./oxygenExposure";

const w = (day, block, ...rows) => ({ day, block, entries: rows.map(([fio2, dur]) => ({ fio2, dur })) });

test("% × hours over every logged day, same as the server", () => {
  const week = [];
  for (let d = 1; d <= 7; d += 1) ["0-12h", "12-24h"].forEach((b) => week.push(w(d, b, ["40", "12"])));
  expect(oxygenExposure(week)).toBe(6720);
  expect(oxygenExposure([...week, w(30, "0-12h", ["30", "6"])])).toBe(6900);
  expect(oxygenExposure([w(1, "0-12h", ["40", "6"], ["30", "6"]), w(1, "12-24h", ["21", "12"])])).toBe(672);
  expect(oxygenExposure([{ day: 1, block: "0-12h", fio2: 50, dur: 2 }])).toBe(100);
});

test("nothing logged is null", () => {
  expect(oxygenExposure(null)).toBeNull();
  expect(oxygenExposure([w(1, "0-12h", ["", ""]), w(2, "0-12h", ["40", "0"])])).toBeNull();
});

test("display: sheets, then an old typed value, then blank", () => {
  const a = oxygenExposureDisplay({ oxygen_exposure: 600, days: [1] }, 99);
  expect(a.value).toBe(600);
  expect(a.note).toMatch(/Oxygen Related Outcomes.*1 day logged/);
  expect(oxygenExposureDisplay({ oxygen_exposure: null, days: [] }, 1234)).toMatchObject({ value: 1234 });
  expect(oxygenExposureDisplay({ oxygen_exposure: null, days: [] }, 1234).note).toMatch(/by hand/);
  expect(oxygenExposureDisplay(null, "")).toMatchObject({ value: "" });
});

test("Q49 both ways: hours logged and above room air (PI 2026-12-21)", () => {
  const w = (day, rows) => ({ day, block: "0-12h", entries: rows.map(([fio2, dur]) => ({ fio2, dur })) });
  const p = oxygenExposureParts([w(1, [["40", "6"], ["30", "6"]]), w(1, [["21", "12"]])]);
  expect(p).toEqual({ total: 672, hours: 24, above_air: 168 });
  expect(p.above_air).toBe(p.total - 21 * p.hours);
  expect(oxygenExposureParts([])).toBeNull();
  expect(oxygenExposureParts([w(1, [["20", "2"]])]).above_air).toBe(0);
});
