import { compareDischargeWeight as c } from "./dischargeWeightCheck";

test("not died: within 5% of a recent DMS weight is fine, beyond is flagged", () => {
  expect(c("Discharged", 1518, "2026-12-15", 1.518, "2026-12-14")).toBeNull();
  expect(c("Back referred", 1574, "2026-11-04", 1.617, "2026-11-04")).toBeNull();   // -2.7%
  const f = c("Discharged", 1600, "2026-12-15", 1.5, "2026-12-14");                    // +6.7%
  expect(f.level).toBe("flag");
  expect(f.message).toContain("6.7% above the last DMS weight (1500 g on 14/12/2026)");
  expect(c("Back referred", 1400, "2026-12-15", 1.5, "2026-12-14").level).toBe("flag"); // -6.7%
});

test("died: under birth weight accepted; only beyond 20% flagged", () => {
  expect(c("Died", 650, "2026-12-15", 0.7, "2026-12-15")).toBeNull();                 // -7%
  expect(c("Died", 65, "2026-12-15", 0.7, "2026-12-15").level).toBe("flag");
  expect(c("Died", 650, "2026-12-15", 0.7, "2026-12-01")).toBeNull();                 // old: silent
  expect(c("Died", 650, "2026-12-15", null, null)).toBeNull();
});

test("DMS weight more than 3 days old or missing: note only", () => {
  expect(c("Discharged", 2000, "2026-12-15", 1.5, "2026-12-11").level).toBe("note");
  expect(c("Discharged", 2000, "2026-12-15", 1.5, "2026-12-12")).not.toBeNull();       // 3 days: compared
  expect(c("Discharged", 2000, "2026-12-15", 1.5, "2026-12-12").level).toBe("flag");
  expect(c("Discharged", 2000, "2026-12-15", null, null).level).toBe("note");
  expect(c("Discharged", "", "2026-12-15", 1.5, "2026-12-14")).toBeNull();
});
