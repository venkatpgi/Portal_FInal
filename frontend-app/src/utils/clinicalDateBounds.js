/** Calendar-day and birth-clock bounds shared by Forms B/D/E and DMS. */

import {
  combineDateAndTime,
  parseDateOnly,
  parseWallClockDateTime,
  toDateOnlyValue,
} from "./datetime";

/** Form B randomisation: date of birth or the next calendar day only. */
export const RANDOMISATION_MAX_DAYS_AFTER_DOB = 1;

function startOfLocalDay(d) {
  return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}

export function todayStart(now = new Date()) {
  return startOfLocalDay(now);
}

export function isCalendarDateAfterToday(ymd, now = new Date()) {
  const d = parseDateOnly(ymd);
  if (!d) return false;
  return startOfLocalDay(d).getTime() > todayStart(now).getTime();
}

export function isCalendarDateBefore(ymd, minYmd) {
  const d = parseDateOnly(ymd);
  const m = parseDateOnly(minYmd);
  if (!d || !m) return false;
  return startOfLocalDay(d).getTime() < startOfLocalDay(m).getTime();
}

export function isCalendarDateAfter(ymd, maxYmd) {
  const d = parseDateOnly(ymd);
  const m = parseDateOnly(maxYmd);
  if (!d || !m) return false;
  return startOfLocalDay(d).getTime() > startOfLocalDay(m).getTime();
}

export function addCalendarDaysYmd(ymd, days) {
  const d = parseDateOnly(ymd);
  if (!d) return null;
  return toDateOnlyValue(
    new Date(d.getFullYear(), d.getMonth(), d.getDate() + Number(days)),
  );
}

/** Latest selectable randomisation date: min(DOB + 1 day, today). */
export function randomisationDateMaxYmd(dobYmd, now = new Date()) {
  const dob = parseDateOnly(dobYmd);
  if (!dob) return null;
  const next = new Date(
    dob.getFullYear(),
    dob.getMonth(),
    dob.getDate() + RANDOMISATION_MAX_DAYS_AFTER_DOB,
  );
  const today = todayStart(now);
  const cap = next.getTime() < today.getTime() ? next : today;
  if (cap.getTime() < dob.getTime()) return toDateOnlyValue(dob);
  return toDateOnlyValue(cap);
}

export function calendarDateError(ymd, { minYmd, maxYmd, now = new Date() } = {}) {
  if (!ymd) return null;
  if (isCalendarDateAfterToday(ymd, now)) return "Future date not allowed";
  if (minYmd && isCalendarDateBefore(ymd, minYmd)) {
    return "Cannot be before date of birth";
  }
  if (maxYmd && isCalendarDateAfter(ymd, maxYmd)) {
    return "Outside the allowed date range";
  }
  return null;
}

/** Date of administration / completion: any calendar day from DOB through today. */
export function dobOnwardMinDate(dobYmd) {
  return parseDateOnly(dobYmd) || undefined;
}

export function dobOnwardMaxDate(now = new Date()) {
  return todayStart(now);
}

export function randomisationDateError(ymd, dobYmd, now = new Date()) {
  if (!ymd) return null;
  if (!dobYmd) return "Select date of birth first";
  const maxYmd = randomisationDateMaxYmd(dobYmd, now);
  const err = calendarDateError(ymd, { minYmd: dobYmd, maxYmd, now });
  if (!err) return null;
  if (err === "Future date not allowed" || err === "Cannot be before date of birth") {
    return err;
  }
  return "Must be date of birth or the next day";
}

/** Latest HH:MM:SS allowed for a birth on [dobYmd]. Past days: 23:59:59. Today: now. */
export function maxBirthClockHms(dobYmd, now = new Date()) {
  const dob = parseDateOnly(dobYmd);
  if (!dob) return { hour: 23, minute: 59, second: 59 };
  const dobDay = startOfLocalDay(dob).getTime();
  const today = todayStart(now).getTime();
  if (dobDay < today) return { hour: 23, minute: 59, second: 59 };
  if (dobDay > today) return { hour: 0, minute: 0, second: 0 };
  return { hour: now.getHours(), minute: now.getMinutes(), second: now.getSeconds() };
}

export function birthDateTime(dobYmd, timeHms) {
  const d = parseDateOnly(dobYmd);
  if (!d || !timeHms) return null;
  const m = String(timeHms).trim().match(/^(\d{1,2}):(\d{2})(?::(\d{2}))?/);
  if (!m) return null;
  d.setHours(Number(m[1]), Number(m[2]), Number(m[3] || 0), 0);
  return d;
}

export function isBirthDateTimeInFuture(dobYmd, timeHms, now = new Date()) {
  const dt = birthDateTime(dobYmd, timeHms);
  if (!dt) return false;
  return dt.getTime() > now.getTime();
}

/** Birth vs Form A screening using wall-clock digits (ignore Z / offsets). */
export function isBirthBeforeScreening(dobYmd, timeHms, screeningRaw) {
  const birth = birthDateTime(dobYmd, timeHms);
  const screening = parseWallClockDateTime(screeningRaw);
  if (!birth || !screening) return false;
  return birth.getTime() < screening.getTime();
}

function padClock(n) {
  return String(n).padStart(2, "0");
}

/**
 * Time-of-birth picker commits hour, then minute, then second. Rejecting
 * 05:00 when screening is 05:50 makes every hour before 06 unreachable,
 * so 05:53 can never be composed. On the screening calendar day, lift an
 * earlier clock up to the screening time instead of dropping the click.
 */
export function clampBirthHmsToScreening(hour, minute, second, dobYmd, screeningRaw) {
  const h = Number(hour) || 0;
  const m = Number(minute) || 0;
  const s = Number(second) || 0;
  const clock = `${padClock(h)}:${padClock(m)}:${padClock(s)}`;
  if (!isBirthBeforeScreening(dobYmd, clock, screeningRaw)) {
    return { hour: h, minute: m, second: s, clamped: false, blocked: false };
  }
  const screening = parseWallClockDateTime(screeningRaw);
  const dob = parseDateOnly(dobYmd);
  if (!screening || !dob) {
    return { hour: h, minute: m, second: s, clamped: false, blocked: false };
  }
  const sameDay =
    dob.getFullYear() === screening.getFullYear() &&
    dob.getMonth() === screening.getMonth() &&
    dob.getDate() === screening.getDate();
  if (!sameDay) {
    return { hour: h, minute: m, second: s, clamped: false, blocked: true };
  }
  return {
    hour: screening.getHours(),
    minute: screening.getMinutes(),
    second: screening.getSeconds(),
    clamped: true,
    blocked: false,
  };
}

export function isDateTimeBeforeBirth(dateYmd, timeHm, birth) {
  const dt = combineDateAndTime(dateYmd, timeHm);
  if (!dt || !birth) return false;
  return dt.getTime() < birth.getTime();
}


/**
 * One click on the Time of Birth picker (PI 2026-12-08). The clock was
 * refusing to move: a time before Form A's screening time snapped back to
 * the screening time (21:56), and a later hour that ran past "now" was
 * dropped. Now the picked time is kept as it is, except that a time past
 * now is brought back to now; a time before screening stays, with
 * `beforeScreening` set so the form can say so (Save still refuses it).
 */
export function birthClockPick(hour, minute, second, dobYmd, screeningRaw, now = new Date()) {
  let h = Number(hour) || 0;
  let m = Number(minute) || 0;
  let s = Number(second) || 0;
  let clock = `${padClock(h)}:${padClock(m)}:${padClock(s)}`;
  let cappedToNow = false;
  if (dobYmd && isBirthDateTimeInFuture(dobYmd, clock, now)) {
    const cap = maxBirthClockHms(dobYmd, now);
    h = cap.hour; m = cap.minute; s = cap.second;
    clock = `${padClock(h)}:${padClock(m)}:${padClock(s)}`;
    cappedToNow = true;
  }
  const beforeScreening = !!(dobYmd && screeningRaw && isBirthBeforeScreening(dobYmd, clock, screeningRaw));
  return { hour: h, minute: m, second: s, cappedToNow, beforeScreening };
}

/** "dd/mm/yyyy HH:MM" of Form A's screening date and time, for messages. */
export function screeningClockLabel(screeningRaw) {
  const d = parseWallClockDateTime(screeningRaw);
  if (!d) return "";
  return `${padClock(d.getDate())}/${padClock(d.getMonth() + 1)}/${d.getFullYear()} ${padClock(d.getHours())}:${padClock(d.getMinutes())}`;
}
