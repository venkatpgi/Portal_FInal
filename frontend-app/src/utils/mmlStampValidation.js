import {
  toDateOnlyValue,
  mmlMinAllowedTimeForSheetDate,
  mmlMaxTimeOnDmsNextMorning,
  isDateTimeInFuture,
  formatDateToDDMMYYYY,
  formatTimeAmPm,
} from "./datetime";
import { isDateTimeBeforeBirth } from "./clinicalDateBounds";
import {
  addDaysYmd,
  alignEntryDateToSheet,
  dmsCalendarDateForStamp,
  entryInDmsWindow,
} from "./dmsDayWindow";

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

/** Nurse-facing copy for manual stamp time (form + history table). */
export function mmlStampTimeErrorMessage(
  timeHm,
  stampDate,
  { birth, dobYmd, tobHm, now = new Date(), sheetAnchor = null },
) {
  const hm = hmFromTime(timeHm);
  if (!hm || !stampDate) return "";
  const anchor = sheetAnchor || stampDate;
  // Every DMS section: a clock time on this sheet is the sheet's own day
  // (after midnight, the next morning). A leftover "today" stamp must not
  // mark 3:29 PM as outside the 8:00 AM–7:00 AM window.
  if (sheetAnchor) {
    const nextMorning = addDaysYmd(sheetAnchor, 1);
    const storedOnSheet = stampDate === sheetAnchor || stampDate === nextMorning;
    const storedBeforeBirth = storedOnSheet && birth && isDateTimeBeforeBirth(stampDate, hm, birth);
    if (!storedBeforeBirth) {
      const shown = dmsCalendarDateForStamp(sheetAnchor, hm) || stampDate;
      const shownIn = entryInDmsWindow(
        sheetAnchor,
        { date: shown, time: hm },
        shown,
        dobYmd,
        tobHm,
      );
      if (
        shownIn
        && !(birth && isDateTimeBeforeBirth(shown, hm, birth))
        && !isDateTimeInFuture(shown, hm, now)
      ) {
        return "";
      }
    }
  }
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
        const msg = [from, to]
          .map(part => (part
            ? mmlStampTimeErrorMessage(part, stampDate, {
              birth, dobYmd, tobHm, now, sheetAnchor: sheetDate,
            })
            : ""))
          .find(Boolean);
        if (msg) next[`${blockKey}.${i}.time_range`] = msg;
        return;
      }

      if (e.time) {
        // Date box shows this sheet's day for the clock time. A new row is
        // still stamped "today", which looks outside the window. Judge the
        // time against the sheet day when that clock time belongs there.
        // A time before birth keeps the stored date, so that warning stays.
        const aligned = sheetDate
          ? alignEntryDateToSheet(
            { date: stampDate, time: e.time },
            sheetDate,
            dobYmd,
            tobHm,
          )
          : null;
        const checkDate = aligned?.date || stampDate;
        const msg = mmlStampTimeErrorMessage(e.time, checkDate, {
          birth, dobYmd, tobHm, now, sheetAnchor: sheetDate,
        });
        if (msg) next[`${blockKey}.${i}.time`] = msg;
      }
    });
  });
  return next;
}