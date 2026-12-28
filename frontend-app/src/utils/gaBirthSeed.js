// "Add birth details" on the Gestation Log (PI 2026-12-10): a row whose birth is
// not in the Log of All Births opens the birth-log form prefilled from the row
// (site, mother's name, CR number, gestation today). The saved birth carries
// the row's id (ga_check_id) so the row then shows "Birth logged: entry #N"
// (backend ga_log_status.py). Twins add one birth per baby.

export const GA_BIRTH_SEED_KEY = "ga_birth_seed";

const DAY_MS = 24 * 60 * 60 * 1000;

function isoDayNumber(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS : null;
}

function localDayNumber(d) {
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / DAY_MS;
}

/** Gestation today in days: the backend's figure when it gave one, else the
 *  GA at the check plus the days since. null when unknown. */
export function gaNowDays(entry, today = new Date()) {
  if (!entry) return null;
  if (entry.current_ga_days != null) return entry.current_ga_days;
  if (entry.gestation_weeks == null) return null;
  const check = isoDayNumber(entry.check_date);
  if (check == null) return null;
  const ga0 = Number(entry.gestation_weeks) * 7 + Number(entry.gestation_days || 0);
  return ga0 + Math.max(0, localDayNumber(today) - check);
}

/** Babies of this pregnancy: as logged, or as corrected on Form A. */
function babies(entry) {
  return Math.max(1, Number(entry?.number_of_fetuses) || 1, Number(entry?.form_a_babies) || 1);
}

/** Births already added from this row. */
export function linkedBirthCount(entry) {
  return (entry?.birth_log_ids || []).length;
}

/** The Log of All Births entry shown as "Birth logged: entry #N", or null. */
export function loggedBirthId(entry) {
  if (!entry) return null;
  if (entry.delivered_birth_log_id != null) return entry.delivered_birth_log_id;
  const ids = entry.birth_log_ids || [];
  return ids.length ? ids[0] : null;
}

/** Every Log of All Births entry of her delivery, first born first: one per
 *  baby for twins and more (linked from the row, or logged with her CR). */
export function loggedBirthIds(entry) {
  if (!entry) return [];
  const ids = [...(entry.delivered_birth_log_ids || [])];
  for (const id of [entry.delivered_birth_log_id, ...(entry.birth_log_ids || [])]) {
    if (id != null && !ids.includes(id)) ids.push(id);
  }
  return ids;
}

/** Offer "Add birth details": not IUFD, and fewer births logged than babies
 *  (none for one baby; twins get one per baby). */
export function canAddBirthDetails(entry) {
  if (!entry || entry.found_iufd) return false;
  return loggedBirthIds(entry).length < babies(entry);
}

/** What the birth-log form is prefilled with (all editable there). */
export function birthSeedFromGaEntry(entry, today = new Date()) {
  const now = gaNowDays(entry, today);
  const count = babies(entry);
  return {
    ga_check_id: entry.id,
    site_name: entry.site_name || "",
    mother_name: entry.mother_name || "",
    mother_uid: entry.mother_uid || "",
    gestation_weeks: now == null ? "" : Math.floor(now / 7),
    gestation_days: now == null ? "" : now % 7,
    multiple_birth_count: count,
    birth_order: Math.min(count, loggedBirthIds(entry).length + 1),
    // a stillbirth recorded on her Form A / Form B (server: stillbirth_recorded)
    birth_outcome: entry.stillbirth_recorded ? "Stillbirth" : "Live birth",
  };
}

/** Read and remove a seed saved by the Gestation Log. */
export function takeGaBirthSeed(storage = window.localStorage) {
  try {
    const raw = storage.getItem(GA_BIRTH_SEED_KEY);
    storage.removeItem(GA_BIRTH_SEED_KEY);
    const seed = raw ? JSON.parse(raw) : null;
    return seed && Number.isInteger(seed.ga_check_id) ? seed : null;
  } catch {
    return null;
  }
}

export function saveGaBirthSeed(seed, storage = window.localStorage) {
  try {
    storage.setItem(GA_BIRTH_SEED_KEY, JSON.stringify(seed));
    return true;
  } catch {
    return false;
  }
}
