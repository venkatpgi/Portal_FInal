/** DMS sheet window: 08:00 on anchor YYYY-MM-DD → 08:00 next calendar day. */
import { firstSheetDate } from "./sheetDay";
import {
  formatTimeAmPm,
  NICU_DAY_GRACE_HOUR,
  normalizeClockTimeHm,
  parseDateOnly,
  toDateOnlyValue,
} from "./datetime";

export const DMS_DAY_START_HOUR = NICU_DAY_GRACE_HOUR;

/** Scheduled flowsheets (feeds, vitals, glucose, weight): 08:00 → 07:00 next morning. */
export const DMS_FLOWSHEET_DAY_LABEL = "8:00 AM–7:00 AM";

/** Respiratory support hourly sheet stays on the full 08:00→08:00 display (FiO₂ / modes). */
export const DMS_RESP_FLOWSHEET_DAY_LABEL = "8:00 AM–8:00 AM";

const HM_RE = /^(\d{1,2}):(\d{2})/;

export function parseHm(hm) {
  if (hm == null || hm === "") return null;
  const m = String(hm).trim().match(HM_RE);
  if (!m) return null;
  const h = Number(m[1]);
  const mi = Number(m[2]);
  if (!Number.isFinite(h) || h < 0 || h > 23 || mi < 0 || mi > 59) return null;
  return { h, mi, minutes: h * 60 + mi };
}

export function combineDateAndHm(ymd, hm) {
  const d = parseDateOnly(ymd);
  const t = parseHm(hm);
  if (!d || !t) return null;
  d.setHours(t.h, t.mi, 0, 0);
  return d;
}

export function addDaysYmd(ymd, delta) {
  const d = parseDateOnly(ymd);
  if (!d) return null;
  d.setDate(d.getDate() + delta);
  return toDateOnlyValue(d);
}

const eightOnYmd = (ymd) =>
  combineDateAndHm(ymd, `${String(DMS_DAY_START_HOUR).padStart(2, "0")}:00`);

// PI 2026-11-30: a sheet runs 08:00 on its date -> 08:00 the next day, named
// by the date it starts (like the paper flow sheet). The FIRST sheet starts at
// birth; for a birth before 08:00 it is the night sheet dated the day before
// (option B, utils/sheetDay.js).
export function dmsWindowStart(anchorYmd, dobYmd, tobHm) {
  if (!anchorYmd) return null;
  const anchor = toDateOnlyValue(parseDateOnly(anchorYmd)) || String(anchorYmd).slice(0, 10);
  const tobHmNorm = normalizeClockTimeHm(tobHm);
  if (dobYmd && tobHmNorm && anchor === firstSheetDate(dobYmd, tobHmNorm)) {
    const dob = toDateOnlyValue(parseDateOnly(dobYmd)) || String(dobYmd).slice(0, 10);
    const bt = combineDateAndHm(dob, tobHmNorm);
    if (bt) return bt;
  }
  return eightOnYmd(anchorYmd);
}

// eslint-disable-next-line no-unused-vars
export function dmsWindowEnd(anchorYmd, dobYmd = null, tobHm = null) {
  if (!anchorYmd) return null;
  const nxt = addDaysYmd(anchorYmd, 1);
  return nxt ? eightOnYmd(nxt) : null;
}

/** Inclusive end of the nursing day for banners (07:00 on the morning after anchor). */
export function dmsWindowEndInclusive(anchorYmd, dobYmd = null, tobHm = null) {
  const end = dmsWindowEnd(anchorYmd, dobYmd, tobHm);
  if (!end) return null;
  const d = new Date(end.getTime());
  d.setHours(d.getHours() - 1);
  return d;
}

/** Calendar date for a manual stamp on an anchor sheet (pre-08:00 → next calendar day). */
export function dmsCalendarDateForStamp(anchorYmd, timeHm) {
  if (!anchorYmd || !timeHm) return anchorYmd;
  const t = parseHm(timeHm);
  if (!t) return anchorYmd;
  if (t.h < DMS_DAY_START_HOUR) return addDaysYmd(anchorYmd, 1);
  return anchorYmd;
}

/** Map clock minutes (0–1439) to 0–1439 on a NICU-day timeline starting at 08:00. */
export function minutesOnNicuDayTimeline(clockMinutes) {
  if (clockMinutes == null || !Number.isFinite(clockMinutes)) return null;
  return (clockMinutes - DMS_DAY_START_HOUR * 60 + 24 * 60) % (24 * 60);
}

/** Hour labels on the coverage strip (8 AM start through 7 AM). */
export const NICU_COVERAGE_HOUR_MARKS = [8, 12, 16, 20, 0, 4, 7];

export function entryDateTime(entry, storedRecordDate) {
  if (!entry) return null;
  const ymd = entry.date ? String(entry.date).slice(0, 10) : (storedRecordDate ? String(storedRecordDate).slice(0, 10) : null);
  const hm = entry.time || entry.slot_time;
  if (!ymd || !hm) return null;
  return combineDateAndHm(ymd, hm);
}

export function entryInDmsWindow(anchorYmd, entry, storedRecordDate, dobYmd, tobHm) {
  if (!anchorYmd) return false;
  const start = dmsWindowStart(anchorYmd, dobYmd, tobHm);
  const end = dmsWindowEnd(anchorYmd, dobYmd, tobHm);
  if (!start || !end) return String(storedRecordDate).slice(0, 10) === anchorYmd;
  const dt = entryDateTime(entry, storedRecordDate);
  if (dt) return dt >= start && dt < end;
  const ed = entry?.date ? String(entry.date).slice(0, 10) : null;
  if (ed === anchorYmd) return true;
  return String(storedRecordDate).slice(0, 10) === anchorYmd;
}

/** Slot start times for one 8am–8am day (24 h of cadence from 08:00). */
export function dmsExpectedSlots(frequencyHours) {
  const stepMin = Math.max(1, Number(frequencyHours) || 2) * 60;
  const startMin = DMS_DAY_START_HOUR * 60;
  const slots = [];
  for (let k = 0; k * stepMin < 24 * 60; k += 1) {
    const m = (startMin + k * stepMin) % (24 * 60);
    const h = Math.floor(m / 60);
    const mi = m % 60;
    slots.push(`${String(h).padStart(2, "0")}:${String(mi).padStart(2, "0")}`);
  }
  return slots;
}

/** Scheduled slot start only, e.g. 08:00 → "08:00 am" (feeds / vitals / glucose — not respiratory). */
export function formatDmsSlotStart(slotHm) {
  const t = parseHm(slotHm);
  if (!t) return slotHm || "—";
  const ap = t.h >= 12 ? "pm" : "am";
  let h12 = t.h % 12;
  if (h12 === 0) h12 = 12;
  return `${String(h12).padStart(2, "0")}:${String(t.mi).padStart(2, "0")} ${ap}`;
}

/** Hour block on the flowsheet, e.g. 08:00 → "8:00 AM – 9:00 AM" (respiratory support only). */
export function formatDmsSlotRange(slotHm, frequencyHours = 1) {
  const t = parseHm(slotHm);
  if (!t) return slotHm || "—";
  const stepMin = Math.max(1, Number(frequencyHours) || 1) * 60;
  const endM = (t.minutes + stepMin) % (24 * 60);
  const endHm = `${String(Math.floor(endM / 60)).padStart(2, "0")}:${String(endM % 60).padStart(2, "0")}`;
  return `${formatTimeAmPm(slotHm)} – ${formatTimeAmPm(endHm)}`;
}

/** Calendar date for a slot on this anchor (post-midnight slots → next day). */
export function dmsSlotCalendarDate(anchorYmd, slotHm) {
  const t = parseHm(slotHm);
  if (!t || !anchorYmd) return anchorYmd;
  if (t.h < DMS_DAY_START_HOUR) return addDaysYmd(anchorYmd, 1);
  return anchorYmd;
}

export function minutesFromWindowStart(anchorYmd, entryYmd, hm, dobYmd = null, tobHm = null) {
  const dt = combineDateAndHm(entryYmd, hm);
  const start = dmsWindowStart(anchorYmd, dobYmd, tobHm);
  if (!dt || !start) return null;
  return Math.round((dt - start) / 60000);
}

/**
 * Scheduled slot cannot be filled before time of birth on the birth-date sheet.
 * Pre-08:00 slots (00:00–07:xx) use clock time vs TOB; other slots use NICU window position.
 */
export function flowsheetSlotIsBeforeBirth(anchorYmd, slotHm, minTimeHm, dobYmd = null, tobHm = null) {
  if (!anchorYmd || !slotHm) return false;
  const anchor = toDateOnlyValue(parseDateOnly(anchorYmd)) || String(anchorYmd).slice(0, 10);
  const dob = dobYmd
    ? (toDateOnlyValue(parseDateOnly(dobYmd)) || String(dobYmd).slice(0, 10))
    : null;
  const tobHmNorm = normalizeClockTimeHm(tobHm) || null;
  // Any slot whose clock time falls before birth (incl. the night first sheet
  // of a baby born before 08:00, PI 2026-11-30).
  if (dob && tobHmNorm) {
    const slotDt = combineDateAndHm(dmsSlotCalendarDate(anchorYmd, slotHm), slotHm);
    const birth = combineDateAndHm(dob, tobHmNorm);
    if (slotDt && birth && slotDt < birth) return true;
  }
  const slotT = parseHm(slotHm);
  const tobT = tobHmNorm ? parseHm(tobHmNorm) : null;
  const minT = minTimeHm ? parseHm(minTimeHm) : null;
  // Birth-day sheet: pre-08:00 slots before earliest allowed stamp (TOB) are before birth.
  if (minT && minT.h < DMS_DAY_START_HOUR && slotT && slotT.h < DMS_DAY_START_HOUR) {
    if (slotT.minutes < minT.minutes) return true;
  }
  // Clock-time check only for a slot that is really on the date of birth:
  // the 00:00-07:00 slots of a first sheet that starts after 08:00 fall on
  // the next morning (birth 10:00 -> 01:00 is 15 h after birth, not before).
  if (dob && anchor === dob && tobT && slotT && slotT.h < DMS_DAY_START_HOUR
      && dmsSlotCalendarDate(anchorYmd, slotHm) === dob) {
    if (slotT.minutes < tobT.minutes) return true;
  }
  if (minTimeHm) {
    const slotYmd = dmsSlotCalendarDate(anchorYmd, slotHm);
    const slotPos = minutesFromWindowStart(anchorYmd, slotYmd, slotHm, dobYmd, tobHm);
    const minYmd = dob && anchor === dob ? dob : anchor;
    const minPos = minutesFromWindowStart(anchorYmd, minYmd, minTimeHm, dobYmd, tobHm);
    if (slotPos != null && minPos != null) return slotPos < minPos;
    const slotMin = slotT?.minutes;
    const minMin = minT?.minutes ?? parseHm(minTimeHm)?.minutes;
    if (slotMin != null && minMin != null && dob && anchor === dob
        && slotYmd === dob && slotMin < minMin) {
      return true;
    }
  }
  return false;
}

export function filterEntriesForDmsSheet(anchorYmd, entries, storedRecordDate, dobYmd, tobHm) {
  return (entries || []).filter((e) =>
    entryInDmsWindow(anchorYmd, e, storedRecordDate, dobYmd, tobHm),
  );
}

/**
 * A new reading on an older sheet is stamped with today's date and the
 * current clock time, while the date box shows this sheet's calendar day
 * for that clock time. Move the stored date onto the sheet when that
 * clock time belongs here (3:29 PM on the 1 Dec sheet is 1 Dec, not today).
 * A time that still falls outside (before birth) is left unchanged.
 */
export function alignEntryDateToSheet(entry, anchorYmd, dobYmd, tobHm) {
  if (!entry || !anchorYmd) return entry;
  const hm = entry.time || entry.slot_time;
  if (!hm) return entry;
  if (entryInDmsWindow(anchorYmd, entry, entry.date || anchorYmd, dobYmd, tobHm)) return entry;
  if (dobYmd && tobHm && entry.date) {
    const stamp = combineDateAndHm(entry.date, hm);
    const born = combineDateAndHm(dobYmd, normalizeClockTimeHm(tobHm) || tobHm);
    if (stamp && born && stamp < born) return entry;
  }
  const date = dmsCalendarDateForStamp(anchorYmd, hm);
  if (!date || date === entry.date) return entry;
  const moved = { ...entry, date };
  if (!entryInDmsWindow(anchorYmd, moved, date, dobYmd, tobHm)) return entry;
  return moved;
}

export function mergeSheetEntriesForAnchor(anchorYmd, primarySheet, nextDaySheet, dobYmd, tobHm) {
  const blocks = new Set([
    ...(primarySheet?.entries ? Object.keys(primarySheet.entries) : []),
    ...(nextDaySheet?.entries ? Object.keys(nextDaySheet.entries) : []),
  ]);
  if (!primarySheet?.entries && primarySheet) {
    Object.keys(primarySheet).forEach(k => blocks.add(k));
  }
  const out = {};
  const allBlocks = [
    "cv_a", "cv_a_temp", "cv_b", "cv_c", "cv_d", "resp_a", "resp_a_hourly", "resp_b", "resp_c", "resp_d",
    "met_a", "met_b", "gi_a", "gi_b", "neuro_a", "neuro_b", "growth_a", "heme_a",
  ];
  allBlocks.forEach((block) => {
    const fromPrimary = filterEntriesForDmsSheet(
      anchorYmd,
      primarySheet?.[block] || [],
      primarySheet?.recordDate || anchorYmd,
      dobYmd,
      tobHm,
    );
    const fromNext = filterEntriesForDmsSheet(
      anchorYmd,
      nextDaySheet?.[block] || [],
      nextDaySheet?.recordDate || addDaysYmd(anchorYmd, 1),
      dobYmd,
      tobHm,
    );
    out[block] = preferSheetCopy(fromPrimary, fromNext);
  });
  return out;
}

/** Persist: assign each entry to primary or next-day server row by timestamp. */
const FLOW_BLOCKS = [
  "cv_a", "cv_b", "cv_c", "cv_d", "resp_a", "resp_a_hourly", "resp_b", "resp_c", "resp_d",
  "met_a", "met_b", "gi_a", "gi_b", "neuro_a", "neuro_b", "growth_a", "heme_a",
];

export function mergeHydratedEntries(anchorYmd, primaryEntries, nextDayEntries, nextRecordDate, dobYmd, tobHm) {
  const out = { ...(primaryEntries || {}) };
  FLOW_BLOCKS.forEach((block) => {
    const fromPrimary = filterEntriesForDmsSheet(
      anchorYmd,
      out[block] || [],
      anchorYmd,
      dobYmd,
      tobHm,
    );
    const fromNext = filterEntriesForDmsSheet(
      anchorYmd,
      (nextDayEntries || {})[block] || [],
      nextRecordDate,
      dobYmd,
      tobHm,
    );
    out[block] = preferSheetCopy(fromPrimary, fromNext);
  });
  return out;
}

/** Same entry id on the sheet record and the next calendar record: keep the
 *  sheet record. A save writes the correction there; the next-day copy is the
 *  older one and must not cover it when the sheet is opened again. */
function preferSheetCopy(fromPrimary, fromNext) {
  const byId = new Map();
  [...(fromNext || []), ...(fromPrimary || [])].forEach((e) => {
    const key = e?.id || `${e?.date}|${e?.time}|${e?.slot_time}`;
    byId.set(key, e);
  });
  return [...byId.values()];
}

export function collectEntryIds(entries) {
  const ids = new Set();
  Object.values(entries || {}).forEach((list) => {
    (Array.isArray(list) ? list : []).forEach((e) => {
      if (e?.id) ids.add(String(e.id));
    });
  });
  return ids;
}

/** Entry ids on `entries` that belong to this sheet window. */
export function idsInSheetWindow(anchorYmd, entries, storedRecordDate, dobYmd, tobHm) {
  const ids = [];
  Object.values(entries || {}).forEach((list) => {
    filterEntriesForDmsSheet(anchorYmd, list, storedRecordDate, dobYmd, tobHm).forEach((e) => {
      if (e?.id) ids.push(String(e.id));
    });
  });
  return ids;
}

export function splitEntriesForPersist(anchorYmd, mergedEntries, dobYmd, tobHm) {
  const primary = {};
  const nextDay = {};
  const nextYmd = addDaysYmd(anchorYmd, 1);
  Object.keys(mergedEntries || {}).forEach((block) => {
    primary[block] = [];
    nextDay[block] = [];
    (mergedEntries[block] || []).forEach((entry) => {
      const dt = entryDateTime(entry, anchorYmd);
      const start = dmsWindowStart(anchorYmd, dobYmd, tobHm);
      const end = dmsWindowEnd(anchorYmd, dobYmd, tobHm);
      let target = primary;
      if (dt && end && dt >= combineDateAndHm(nextYmd, "00:00") && dt < end) {
        target = nextDay;
      } else if (dt && start && dt < combineDateAndHm(anchorYmd, `${DMS_DAY_START_HOUR}:00`)) {
        target = nextDay;
      }
      const row = {
        ...entry,
        date: entry.date || (target === nextDay ? nextYmd : anchorYmd),
      };
      target[block].push(row);
    });
  });
  return { primary, nextDay, nextYmd };
}

/** Human-readable anchor for the sheet window banner (en-GB short month). */
export function formatDmsSheetWindowEndpoint(dt) {
  if (!dt || !(dt instanceof Date) || Number.isNaN(dt.getTime())) return "";
  const datePart = dt.toLocaleDateString("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
  });
  const hm = `${String(dt.getHours()).padStart(2, "0")}:${String(dt.getMinutes()).padStart(2, "0")}`;
  return `${datePart} ${hm}`;
}

/**
 * Two-line copy shown under the DMS sheet date picker.
 * @returns {{ primary: string, secondary: string } | null}
 */
export function describeDmsSheetWindowBanner(anchorYmd, dobYmd = null, tobHm = null) {
  // PI 2026-12-01: show the sheet's real start and end (it ends at 08:00, not
  // 07:00); the first sheet starts at birth and may last only an hour.
  if (!anchorYmd) return null;
  const from = dmsWindowStart(anchorYmd, dobYmd, tobHm);
  const to = dmsWindowEnd(anchorYmd, dobYmd, tobHm);
  if (!from || !to) return null;
  const tobNorm = tobHm ? normalizeClockTimeHm(tobHm) : "";
  const first = Boolean(dobYmd && tobNorm && anchorYmd === firstSheetDate(dobYmd, tobNorm));
  return {
    primary: `This sheet: ${first ? "from birth " : ""}${formatDmsSheetWindowEndpoint(from)} → ${formatDmsSheetWindowEndpoint(to)} (IST)`,
    secondary: first
      ? "First sheet: starts at the time of birth and ends at 08:00. Later sheets run 08:00 → 08:00."
      : "Hourly slots 08:00 … 07:00. A reading timed before 08:00 belongs to the previous day's sheet.",
  };
}