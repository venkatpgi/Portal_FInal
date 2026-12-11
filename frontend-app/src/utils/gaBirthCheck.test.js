import { expectedFromLog, gaMismatch } from "./gaBirthCheck";

const entry = (kw = {}) => ({
  id: 1252, site_name: "PGIMER", mother_uid: "2026 0368 0070", check_date: "2026-12-07",
  gestation_weeks: 38, gestation_days: 6, found_iufd: false, ...kw,
});
const birth = (kw = {}) => ({
  site: "PGIMER", motherUid: "202603680070", dateOfBirth: "2026-12-08", weeks: "38", days: "5", ...kw,
});

test("the reported case is flagged with the same message as the server", () => {
  const m = gaMismatch([entry()], birth());
  expect(m.expectedDays).toBe(39 * 7);
  expect(m.message).toBe(
    "Gestation at birth 38w 5d is lower than at gestation log entry #1252: 38w 6d on 07/12/2026. "
      + "A baby cannot be younger at birth than at the check (1 day later: 39w 0d)."
  );
});

test("only lower than the check is flagged (PI 2026-12-10)", () => {
  expect(gaMismatch([entry()], birth({ weeks: "38", days: "6" }))).toBeNull();
  expect(gaMismatch([entry()], birth({ weeks: "39", days: "0" }))).toBeNull();
  expect(gaMismatch([entry()], birth({ weeks: "39", days: "1" }))).toBeNull();
  expect(gaMismatch([entry()], birth({ weeks: "38", days: "5" }))).not.toBeNull();
});

test("nothing to compare", () => {
  expect(gaMismatch([entry()], birth({ weeks: "" }))).toBeNull();
  expect(gaMismatch([entry()], birth({ dateOfBirth: "" }))).toBeNull();
  expect(gaMismatch([entry()], birth({ motherUid: "" }))).toBeNull();
  expect(gaMismatch([entry()], birth({ site: "AIIMS" }))).toBeNull();
  expect(gaMismatch([entry({ found_iufd: true })], birth())).toBeNull();
  expect(gaMismatch([entry({ check_date: "2026-12-09" })], birth())).toBeNull();
  expect(gaMismatch([entry({ check_date: "2025-06-01" })], birth())).toBeNull();
});

test("latest check, or the linked entry", () => {
  const rows = [entry({ id: 1, check_date: "2026-11-01", gestation_weeks: 34, gestation_days: 0 }), entry()];
  expect(expectedFromLog(rows, birth()).entry).toBe(1252);
  const linked = [entry({ id: 7, mother_uid: "202699999999", gestation_weeks: 30, gestation_days: 0 }), entry()];
  expect(expectedFromLog(linked, birth({ gaCheckId: 7 })).expectedDays).toBe(30 * 7 + 1);
});

test("checked on the day of birth is not flagged (PI 2026-12-11)", () => {
  expect(gaMismatch([entry()], birth({ dateOfBirth: "2026-12-07", weeks: "38", days: "5" }))).toBeNull();
  expect(gaMismatch([entry()], birth({ dateOfBirth: "2026-12-07", weeks: "37", days: "6" }))).toBeNull();
});
