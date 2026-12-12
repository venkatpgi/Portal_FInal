// Form B time cross-checks (gap list 2026-12-11, B5; user 2026-12-12: warn
// under the fields, Save asks once, a data query follows; never refused).
// Same rules: backend formb_time_checks.py (data query FORMB_TIME_CONFLICT)
// and the app's lib/utils/form_b_time_checks.dart.

import "../styles/deathCarry.css";   // .cross-check-warn (red box)

const NA = "NA";

/** "MM:SS" (or "M:SS") -> seconds, else null. */
export function mmssToSeconds(v) {
  const m = String(v ?? "").trim().match(/^(\d{1,3}):([0-5]\d)$/);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

const num = (v) => {
  const s = String(v ?? "").trim();
  return /^\d+$/.test(s) ? Number(s) : null;
};
const mmss = (sec) => `${String(Math.floor(sec / 60)).padStart(2, "0")}:${String(sec % 60).padStart(2, "0")}`;

/** 37. SpO2 at 5 min above 80% but 38. Time to SpO2 > 80% later than 5:00. */
export function spo2TimeNote(spo2At5, timeToSpo280) {
  const s = num(spo2At5);
  const t = mmssToSeconds(timeToSpo280);
  if (s == null || t == null || s <= 80 || t <= 300) return "";
  return `37. SpO₂ at 5 min is ${s}%, so it was above 80% by 05:00, but 38. Time to SpO₂ > 80% is ${mmss(t)}. `
    + "Check both.";
}

/** 28. Duration of PPV (sec) longer than 45. Total time for resuscitation (MM:SS). */
export function ppvTotalNote(ppvSeconds, totalResus) {
  if (String(totalResus ?? "").trim() === NA) return "";
  const p = num(ppvSeconds);
  const t = mmssToSeconds(totalResus);
  if (p == null || t == null || p <= t) return "";
  return `28. Duration of PPV (${p} sec) is longer than 45. Total time for resuscitation `
    + `(${mmss(t)} = ${t} sec). Check both.`;
}

/** Seconds from birth to clamp, counted forward past midnight: over 12 hours
 *  means 34. Cord clamped at is before 11. Time of Birth (35 stays blank). */
export const clampBeforeBirth = (elapsed) => elapsed != null && elapsed > 43200;

/** Message for 35. Cord clamping time from birth, or "" when 0-300 sec.
 *  elapsed: seconds from 11. Time of Birth to 34. Cord clamped at, counted
 *  forward past midnight; over 12 hours means the clamp time is before birth. */
export function cordClampMessage(elapsed) {
  if (elapsed == null || (elapsed >= 0 && elapsed <= 300)) return "";
  if (clampBeforeBirth(elapsed)) {
    return `34. Cord clamped at is ${86400 - elapsed} sec before 11. Time of Birth: the cord is clamped after birth. `
      + "Check both times.";
  }
  return `Must be ≤ 300 sec: 34. Cord clamped at is ${elapsed} sec after 11. Time of Birth. Check both times.`;
}
