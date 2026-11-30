// Sheet days (PI 2026-11-30): the DMS and Helpers follow the NICU paper flow
// sheet, 08:00 to 08:00, named by the date the sheet starts. The first sheet
// is the one the baby is born into: born at or after 08:00 -> the date of
// birth; born before 08:00 -> the night sheet dated the day before (option B).
// Helper day N = first sheet date + (N - 1). Age (day of life, PMA) still
// counts from the date and time of birth.
// Same rule as backend/sheet_day.py: keep the two in step.

export const SHEET_START_HOUR = 8;

export function birthHour(tob) {
  if (tob == null || tob === "") return null;
  const m = String(tob).trim().match(/^(\d{1,2}):\d{2}/);
  if (!m) return null;
  const h = Number(m[1]);
  return h >= 0 && h <= 23 ? h : null;
}

/** YYYY-MM-DD of the first sheet, or the date of birth when the time is unknown. */
export function firstSheetDate(dobYmd, tob) {
  if (!dobYmd) return dobYmd || "";
  const dob = String(dobYmd).slice(0, 10);
  const h = birthHour(tob);
  if (h == null || h >= SHEET_START_HOUR) return dob;
  const [y, mo, d] = dob.split("-").map(Number);
  const prev = new Date(y, mo - 1, d - 1);
  const pad = (n) => String(n).padStart(2, "0");
  return `${prev.getFullYear()}-${pad(prev.getMonth() + 1)}-${pad(prev.getDate())}`;
}

/** "29 Nov" for a sheet date. */
export function sheetLabel(ymd) {
  if (!ymd) return "";
  const [y, mo, d] = String(ymd).slice(0, 10).split("-").map(Number);
  const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  return y ? `${d} ${months.at(mo - 1)}` : "";
}
