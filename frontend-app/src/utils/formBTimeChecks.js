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

/** 28. Duration of PPV (sec) longer than 45. Total time for resuscitation
 *  (sec; user 2026-12-24, was MM:SS: an old MM:SS value is still read). */
export function ppvTotalNote(ppvSeconds, totalResus) {
  if (String(totalResus ?? "").trim() === NA) return "";
  const p = num(ppvSeconds);
  const t = num(totalResus) ?? mmssToSeconds(totalResus);
  if (p == null || t == null || p <= t) return "";
  return `28. Duration of PPV (${p} sec) is longer than 45. Total time for resuscitation `
    + `(${t} sec). Check both.`;
}

/** 36. Time to spontaneous respiratory efforts must be MORE than 28. Duration
 *  of PPV, never equal (user 2026-12-28, Delivery room time keeping SOP: PPV
 *  ends once the baby breathes). PI 2026-12-27: a warning, Save asks once,
 *  data query FORMB_TIME_CONFLICT; not a refusal. "NA" (resuscitation
 *  failure) = no check. */
export function ppvEffortsNote(ppvSeconds, effortsSeconds) {
  if (String(effortsSeconds ?? "").trim().toUpperCase() === NA) return "";
  const p = num(ppvSeconds);
  const r = num(effortsSeconds);
  if (p == null || r == null || p < r) return "";
  if (p === r) {
    return `36. Time to spontaneous respiratory efforts (${r} sec) is the same as 28. Duration of PPV `
      + `(${p} sec). It must be more than the duration of PPV. Check both.`;
  }
  return `28. Duration of PPV (${p} sec) is longer than 36. Time to spontaneous respiratory efforts `
    + `(${r} sec). 36 must be more than 28. Check both.`;
}

/** Seconds from birth to clamp, counted forward past midnight: over 12 hours
 *  means 34. Cord clamped at is before 11. Time of Birth (35 stays blank). */
export const clampBeforeBirth = (elapsed) => elapsed != null && elapsed > 43200;

/** "6 min", "6 min 15 sec" or "45 sec". */
const minSec = (sec) => {
  const m = Math.floor(sec / 60), r = sec % 60;
  if (m === 0) return `${r} sec`;
  return r === 0 ? `${m} min` : `${m} min ${r} sec`;
};

/** 33 (a) Deferred clamping but 35. Cord clamping time from birth under 30 sec
 *  (user 2026-12-18: warn, Save asks once, a data query follows). */
export const DEFERRED_MIN_SEC = 30;
export function deferredClampNote(method, cordClampSec) {
  const sec = num(cordClampSec);
  if (method !== "Deferred clamping" || sec == null || sec >= DEFERRED_MIN_SEC) return "";
  const when = sec === 0 ? "is the same as Time of Birth (11)" : `is only ${sec} sec after Time of Birth (11)`;
  return `Deferred clamping (33 a) means the cord is clamped at least ${DEFERRED_MIN_SEC} sec after birth, `
    + `but Cord clamped at (34) ${when}. Check the times or the method.`;
}

/** Message for 35. Cord clamping time from birth, or "" when 0-300 sec.
 *  elapsed: seconds from 11. Time of Birth to 34. Cord clamped at, counted
 *  forward past midnight; over 12 hours means the clamp time is before birth. */
export function cordClampMessage(elapsed) {
  // the cord is clamped at least 1 sec after birth (user 2026-12-28, time keeping SOP)
  if (elapsed === 0) {
    return "Cord clamped at (34) is the same as Time of Birth (11). The cord is clamped at least "
      + "1 sec after birth. Check both times.";
  }
  if (elapsed == null || (elapsed >= 0 && elapsed <= 300)) return "";
  if (clampBeforeBirth(elapsed)) {
    const gap = 86400 - elapsed;
    return `Cord clamped at (34) is ${minSec(gap)} earlier than Time of Birth (11). `
      + "The cord can only be clamped after birth, so one of these times is wrong. Check both.";
  }
  return `Must be 300 sec (5 min) or less. Cord clamped at (34) is ${elapsed} sec (${minSec(elapsed)}) `
    + "after Time of Birth (11). Check both times.";
}

/** 22. Initial steps "Not required" although 19, 20 or 21 shows the baby was
 *  not normal at birth (user 2026-12-26: warn, Save asks once, data query
 *  FORMB_INITIAL_STEPS_CONFLICT). Answers are "Yes" / "No"; initialSteps is
 *  "Yes" (Required), "No" (Not required) or "NotDone". */
export function initialStepsNote(poorResp, poorTone, hrBelow100, initialSteps) {
  if (initialSteps !== "No") return "";
  const abnormal = [
    poorResp === "Yes" && "19. Respiratory effort is Absent/poor",
    poorTone === "Yes" && "20. Muscle tone is Limp/poor",
    hrBelow100 === "Yes" && "21. HR < 100 is Yes",
  ].filter(Boolean);
  if (!abnormal.length) return "";
  return `22. Initial steps is Not required, but ${abnormal.join(", ")}. `
    + "A baby like this needs initial steps. Check the data.";
}

/* 22 (a): "Not done" reasons (PI 2026-12-27; "Not required" is for a vigorous
 * baby), and Other with a free-text reason (PI 2026-12-28: an unforeseen reason; like a
 * forego it makes the consent invalid). Same words:
 * backend initial_steps_not_done.py. */
export const ND_STILLBIRTH = "Declared stillbirth by obstetrician";
export const ND_FOREGO = "Decision to forego resuscitation";
export const ND_OTHER = "Other";
export const NOT_DONE_REASONS = [ND_STILLBIRTH, ND_FOREGO, ND_OTHER];
export const ND_FOREGO_NOTE =
  "A decision to forego resuscitation after consent makes the consent invalid. The consent stays on record "
  + "(it is not erased), but the mother is no longer counted as consented: the CONSORT shows her under "
  + "Excluded after screening. If a twin of hers was randomised, her consent stays valid for that baby.";
export const ND_OTHER_NOTE =
  "Initial steps not done for another reason makes the consent invalid, as a decision to forego resuscitation "
  + "does. The consent stays on record (it is not erased), but the mother is no longer counted as consented: the "
  + "CONSORT shows her under Excluded after screening. If a twin of hers was randomised, her consent stays valid "
  + "for that baby.";
export const ND_STILLBIRTH_NOTE =
  "Stillbirth: the baby is not randomised and is shown in the CONSORT as a stillbirth, not as a vigorous baby. "
  + "The mother stays consented. When every baby of hers is a declared stillbirth, Form A's pregnancy outcome "
  + "is set to Stillbirth.";
