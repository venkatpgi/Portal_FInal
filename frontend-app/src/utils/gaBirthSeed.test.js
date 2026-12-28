import {
  birthSeedFromGaEntry, canAddBirthDetails, gaNowDays, loggedBirthId, loggedBirthIds, saveGaBirthSeed, takeGaBirthSeed,
} from "./gaBirthSeed";

const row = (kw = {}) => ({
  id: 12, site_name: "PGIMER", mother_name: "Asha Devi", mother_uid: "202600001111",
  check_date: "2026-12-01", gestation_weeks: 29, gestation_days: 6, number_of_fetuses: 1,
  found_iufd: false, delivered_birth_log_id: null, birth_log_ids: [], ...kw,
});
const TODAY = new Date(2026, 11, 10);

test("gestation today: backend figure first, else check GA plus days since", () => {
  expect(gaNowDays(row({ current_ga_days: 220 }), TODAY)).toBe(220);
  expect(gaNowDays(row(), TODAY)).toBe(29 * 7 + 6 + 9);
  expect(gaNowDays(row({ gestation_weeks: null }), TODAY)).toBeNull();
});

test("offered until a birth is logged", () => {
  expect(canAddBirthDetails(row())).toBe(true);
  expect(canAddBirthDetails(row({ delivered_birth_log_id: 50 }))).toBe(false);
  expect(canAddBirthDetails(row({ birth_log_ids: [50], delivered_birth_log_id: 50 }))).toBe(false);
  expect(canAddBirthDetails(row({ found_iufd: true }))).toBe(false);
});

test("delivered through Form B only still offers the birth log", () => {
  expect(canAddBirthDetails(row({ live_status: "delivered", delivered_source: "Form B" }))).toBe(true);
});

test("twins: offered again until each baby is added", () => {
  const twins = row({ number_of_fetuses: 2, birth_log_ids: [50], delivered_birth_log_id: 50 });
  expect(canAddBirthDetails(twins)).toBe(true);
  expect(birthSeedFromGaEntry(twins, TODAY)).toMatchObject({ multiple_birth_count: 2, birth_order: 2 });
  expect(canAddBirthDetails({ ...twins, birth_log_ids: [50, 51] })).toBe(false);
});

test("twins: both birth log entries belong to the row", () => {
  const twins = row({ number_of_fetuses: 2, delivered_birth_log_id: 50, delivered_birth_log_ids: [50, 51], birth_log_ids: [50] });
  expect(loggedBirthIds(twins)).toEqual([50, 51]);
  expect(canAddBirthDetails(twins)).toBe(false);
  // one twin found by her CR only: the other can still be added
  const one = row({ number_of_fetuses: 2, delivered_birth_log_id: 61, delivered_birth_log_ids: [61] });
  expect(canAddBirthDetails(one)).toBe(true);
  expect(birthSeedFromGaEntry(one, TODAY)).toMatchObject({ birth_order: 2 });
  // twins corrected on Form A
  expect(canAddBirthDetails(row({ form_a_babies: 2, delivered_birth_log_ids: [61], delivered_birth_log_id: 61 }))).toBe(true);
  expect(loggedBirthIds(row())).toEqual([]);
});

test("logged birth id", () => {
  expect(loggedBirthId(row())).toBeNull();
  expect(loggedBirthId(row({ birth_log_ids: [51] }))).toBe(51);
  expect(loggedBirthId(row({ delivered_birth_log_id: 50, birth_log_ids: [51] }))).toBe(50);
});

test("seed prefills site, name, CR and gestation today", () => {
  expect(birthSeedFromGaEntry(row(), TODAY)).toEqual({
    ga_check_id: 12, site_name: "PGIMER", mother_name: "Asha Devi", mother_uid: "202600001111",
    gestation_weeks: 31, gestation_days: 1, multiple_birth_count: 1, birth_order: 1,
    birth_outcome: "Live birth",
  });
  expect(birthSeedFromGaEntry(row({ stillbirth_recorded: true }), TODAY).birth_outcome).toBe("Stillbirth");
  expect(birthSeedFromGaEntry(row({ gestation_weeks: null }), TODAY)).toMatchObject({
    gestation_weeks: "", gestation_days: "",
  });
});

test("seed is read once", () => {
  const store = new Map();
  const storage = {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, v),
    removeItem: (k) => store.delete(k),
  };
  expect(saveGaBirthSeed({ ga_check_id: 12 }, storage)).toBe(true);
  expect(takeGaBirthSeed(storage)).toEqual({ ga_check_id: 12 });
  expect(takeGaBirthSeed(storage)).toBeNull();
  storage.setItem("ga_birth_seed", "{bad");
  expect(takeGaBirthSeed(storage)).toBeNull();
});
