/** Default Helper 3 window start clock times (fill-if-blank only). */

export function normalizeHhmm(value) {
  const s = String(value ?? "").trim();
  const m = s.match(/^(\d{1,2}):(\d{2})/);
  if (!m) return "";
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (!Number.isFinite(h) || !Number.isFinite(min) || h < 0 || h > 23 || min < 0 || min > 59) return "";
  return `${String(h).padStart(2, "0")}:${String(min).padStart(2, "0")}`;
}

export function addHoursToHhmm(hhmm, hours) {
  const base = normalizeHhmm(hhmm);
  if (!base) return "";
  const [h, m] = base.split(":").map(Number);
  const total = (h * 60 + m + hours * 60) % (24 * 60);
  return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
}

/** Each Helper day: 1–12 h starts at Form B TOB clock; 13–24 h at TOB+12 h
 *  (matches DOL "Day N from <date> <TOB>"). Fallback midnight/noon if no TOB. */
export function defaultFio2WindowStartTimes(nicuDay, birthTimeHhmm) {
  const tob = normalizeHhmm(birthTimeHhmm);
  if (tob) {
    return { start1: tob, start2: addHoursToHhmm(tob, 12) };
  }
  return { start1: "00:00", start2: "12:00" };
}

export function applyFio2StartTimesIfBlank(day, nicuDay, birthTimeHhmm) {
  if (!day) return day;
  const def = defaultFio2WindowStartTimes(nicuDay, birthTimeHhmm);
  return {
    ...day,
    start1: day.start1 ? day.start1 : def.start1,
    start2: day.start2 ? day.start2 : def.start2,
  };
}