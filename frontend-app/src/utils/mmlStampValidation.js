import {
  toDateOnlyValue,
  mmlMinAllowedTimeForSheetDate,
  mmlMaxTimeOnDmsNextMorning,
  isDateTimeInFuture,
  formatDateToDDMMYYYY,
  formatTimeAmPm,
} from "./datetime";
import { isDateTimeBeforeBirth } from "./clinicalDateBounds";
import { addDaysYmd, entryInDmsWindow } from "./dmsDayWindow";

function hmFromTime(value) {
  const t = String(value || "").trim();
  const m = t.match(/^(\d{1,2}):(\d{2})/);
  return m ? `${String(m[1]).padStart(2, "0")}:${m[2]}` : "";
}

function parseTimeRange(value) {
  const s = String(value || "").trim();
  if (!s) return { from: "", to: "" };
  const parts = s.split(/\s*[–—−-]\s*|\s+to\s+/i).map(p => p.trim()).filter(Boolean);
  const toHHmm = raw => hmFromTime(raw);
  if (parts.length >= 2) return { from: toHHmm(parts[0]), to: toHHmm(parts[1]) };
  return { from: toHHmm(parts[0]), to: "" };
}

function hasClinicalData(entry) {
  if (!entry) return false;
  return Object.entries(entry).some(([k, v]) => {
    if (k === "id" || k === "date" || k === "time" || k === "slot_time") return false;
    if (v == null || v === "") return false;
    if (Array.isArray(v) && v.length === 0) return false;
    return true;
  });
}

function stampTimeTooEarly(stampDate, timeHm, dobYmd, tobHm) {
  const hm = hmFromTime(timeHm);
  if (!hm) return false;
  const minHm = mmlMinAllowedTimeForSheetDate(stampDate, dobYmd, tobHm);
  return hm < minHm;
}

/** Nurse-facing copy for manual stamp time (form + history table). */
export function mmlStampTimeErrorMessage(
  timeHm,
  stampDate,
  { birth, dobYmd, tobHm, now = new Date(), sheetAnchor = null },
) {
  const hm = hmFromTime(timeHm);
  if (!hm || !stampDate) return "";
  const anchor = sheetAnchor || stampDate;
  const nextYmd = addDaysYmd(anchor, 1);
  const onNextMorning = nextYmd && stampDate === nextYmd;
  const minHm = onNextMorning
    ? "00:00"
    : mmlMinAllowedTimeForSheetDate(stampDate, dobYmd, tobHm);
  if (birth && isDateTimeBeforeBirth(stampDate, hm, birth)) {
    const bornAt = dobYmd && tobHm
      ? ` Birth time: ${formatDateToDDMMYYYY(dobYmd)} ${formatTimeAmPm(tobHm)}.`
      : "";
    return `Time cannot be before birth.${bornAt} Earliest on this sheet: ${formatTimeAmPm(minHm)}.`;
  }
  if (hm < minHm) {
    return `Earliest allowed on this sheet is ${formatTimeAmPm(minHm)} (NICU day 8:00 AM–7:00 AM; on birth day, not before birth).`;
  }
  if (onNextMorning) {
    if (hm > "07:59") {
      return "After-midnight readings on this sheet end at 7:00 AM (NICU day 8 AM–7 AM).";
    }
    const maxHm = mmlMaxTimeOnDmsNextMorning(anchor, stampDate, now);
    if (hm > maxHm) return "Time cannot be in the future.";
  } else if (isDateTimeInFuture(stampDate, hm, now)) {
    return "Time cannot be in the future.";
  }
  if (sheetAnchor) {
    const entry = { date: stampDate, time: hm };
    if (!entryInDmsWindow(sheetAnchor, entry, stampDate, dobYmd, tobHm)) {
      return "Time is outside this sheet's 8:00 AM–7:00 AM window.";
    }
  }
  return "";
}

/**
 * Stamp time / date rules for manual-time EntryBlocks (parity with mobile
 * MinimalMonitoringSheet.validate and scheduled flowsheet min slots).
 */
export function buildMmlStampTimeWarnings(entries, {
  birth,
  dobYmd,
  tobHm,
  sheetDate,
  blockKeys = Object.keys(entries || {}),
  now = new Date(),
}) {
  const next = {};
  const maxEntryDate = toDateOnlyValue(now);
  blockKeys.forEach(blockKey => {
    const list = entries[blockKey] || [];
    list.forEach((e, i) => {
      const isOpenDraft = i === list.length - 1 && !hasClinicalData(e);
      if (isOpenDraft) return;

      const stampDate = e.date || sheetDate;
      if (stampDate && stampDate > maxEntryDate) {
        next[`${blockKey}.${i}.date`] = "Date cannot be in the future";
      }
      if (dobYmd && stampDate && stampDate < dobYmd) {
        next[`${blockKey}.${i}.date`] = "Date cannot be before date of birth";
      }

      if (blockKey === "resp_a") {
        const { from, to } = parseTimeRange(e.time_range || "");
        if (from && isDateTimeInFuture(stampDate, from, now)) {
          next[`${blockKey}.${i}.time_range`] = "Time cannot be in the future";
        } else if (to && isDateTimeInFuture(stampDate, to, now)) {
          next[`${blockKey}.${i}.time_range`] = "Time cannot be in the future";
        } else if (birth && from && isDateTimeBeforeBirth(stampDate, from, birth)) {
          next[`${blockKey}.${i}.time_range`] = "Time cannot be before birth";
        } else if (from && stampTimeTooEarly(stampDate, from, dobYmd, tobHm)) {
          next[`${blockKey}.${i}.time_range`] = "Time cannot be before birth";
        }
        return;
      }

      if (e.time) {
        const msg = mmlStampTimeErrorMessage(e.time, stampDate, {
          birth, dobYmd, tobHm, now, sheetAnchor: sheetDate,
        });
        if (msg) next[`${blockKey}.${i}.time`] = msg;
      }
    });
  });
  return next;
}