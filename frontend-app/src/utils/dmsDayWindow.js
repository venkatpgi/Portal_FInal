/** DMS sheet window: 08:00 on anchor YYYY-MM-DD → 08:00 next calendar day. */
import { firstSheetDate } from "./sheetDay";
import { NICU_DAY_GRACE_HOUR, parseDateOnly, toDateOnlyValue } from "./datetime";

export const DMS_DAY_START_HOUR = NICU_DAY_GRACE_HOUR;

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

export function dmsWindowStart(anchorYmd, dobYmd, tobHm) {
  if (!anchorYmd) return null;
  let start = combineDateAndHm(anchorYmd, `${String(DMS_DAY_START_HOUR).padStart(2, "0")}:00`);
  if (!start) return null;
  // The first sheet starts at birth (PI 2026-11-30, option B): born before
  // 08:00 -> the night sheet dated the day before birth (utils/sheetDay.js).
  if (dobYmd && tobHm && anchorYmd === firstSheetDate(dobYmd, tobHm)) {
    const bt = combineDateAndHm(String(dobYmd).slice(0, 10), tobHm);
    if (bt) start = bt;
  }
  return start;
}

export function dmsWindowEnd(anchorYmd) {
  const nxt = addDaysYmd(anchorYmd, 1);
  return nxt ? combineDateAndHm(nxt, `${String(DMS_DAY_START_HOUR).padStart(2, "0")}:00`) : null;
}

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
  const end = dmsWindowEnd(anchorYmd);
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

/** Calendar date for a slot on this anchor (post-midnight slots → next day). */
export function dmsSlotCalendarDate(anchorYmd, slotHm) {
  const t = parseHm(slotHm);
  if (!t || !anchorYmd) return anchorYmd;
  if (t.h < DMS_DAY_START_HOUR) return addDaysYmd(anchorYmd, 1);
  return anchorYmd;
}

export function minutesFromWindowStart(anchorYmd, entryYmd, hm) {
  const dt = combineDateAndHm(entryYmd, hm);
  const start = dmsWindowStart(anchorYmd);
  if (!dt || !start) return null;
  return Math.round((dt - start) / 60000);
}

export function filterEntriesForDmsSheet(anchorYmd, entries, storedRecordDate, dobYmd, tobHm) {
  return (entries || []).filter((e) =>
    entryInDmsWindow(anchorYmd, e, storedRecordDate, dobYmd, tobHm),
  );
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
    const byId = new Map();
    [...fromPrimary, ...fromNext].forEach((e) => {
      const id = e?.id || JSON.stringify(e);
      byId.set(id, e);
    });
    out[block] = [...byId.values()];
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
    const byId = new Map();
    [...fromPrimary, ...fromNext].forEach((e) => {
      const key = e?.id || `${e?.date}|${e?.time}|${e?.slot_time}`;
      byId.set(key, e);
    });
    out[block] = [...byId.values()];
  });
  return out;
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
      const end = dmsWindowEnd(anchorYmd);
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