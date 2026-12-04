// Date rules for the safety forms: AE list, SAE list, Form Y (PI 2026-12-04).
// Same rules as backend/safety_dates.py, which refuses the save:
//  - a real date, not before the date of birth, not in the future (India);
//  - event dates (AE start / end, SAE start, Form Y onset) not after the end
//    of stay (death, discharge, back-referral, LAMA); paperwork dates
//    (notifications, report, signatures) may be later;
//  - not before the date the event started.
// Loading the limits: utils/useDateLimits.js

export const showYmd = (ymd) => (ymd ? String(ymd).slice(0, 10).split("-").reverse().join("/") : "");
const ymd = (v) => (v ? String(v).slice(0, 10) : "");

/**
 * Problem with one date, or "".
 * kind: "event" (end of stay applies) or "paper".
 * start / startLabel: the date it cannot be before ("start date", "onset date").
 */
export function dateProblem(value, lim, { kind = "event", start = "", startLabel = "start date" } = {}) {
  if (!value) return "";
  if (!/^20\d\d-\d\d-\d\d/.test(String(value))) return "Date not valid";
  const d = ymd(value);
  if (lim?.dob && d < lim.dob) return `Before birth (${showYmd(lim.dob)})`;
  if (start && /^20\d\d-\d\d-\d\d/.test(String(start)) && d < ymd(start)) return `Before the ${startLabel}`;
  if (kind === "event" && lim?.end && d > lim.end) {
    return `After ${showYmd(lim.end)} (${lim.died ? "death" : "left hospital"})`;
  }
  if (lim?.today && d > lim.today) return "In the future";
  return "";
}

/** Calendar limits for a date box: {minDate, maxDate} as YYYY-MM-DD ("" = none). */
export function dateBounds(lim, { kind = "event", start = "" } = {}) {
  const s = /^20\d\d-\d\d-\d\d/.test(String(start || "")) ? ymd(start) : "";
  const minDate = [lim?.dob || "", s].sort().pop() || "";
  const ends = [lim?.today || "", kind === "event" ? lim?.end || "" : ""].filter(Boolean).sort();
  return { minDate, maxDate: ends[0] || "" };
}
