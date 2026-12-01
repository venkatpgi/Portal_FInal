/** MML row ↔ Helper NICU day (8:00 anchor sheet window, TOB on birth day). */
import { addDaysYmd, entryInDmsWindow } from "./dmsDayWindow";
import { normalizeYmd } from "./mmlRespASync";

/** @typedef {{ dobYmd?: string, tobHm?: string }} MmlHelperWindowCtx */

/**
 * True when a DMS entry belongs to the Helper day's 8am–8am window (not
 * calendar date alone — pre-08:00 on the next morning belongs to the prior
 * NICU day; pre-08:00 on the anchor morning belongs to the prior day unless
 * it is after TOB on birth day).
 */
export function mmlRowInHelperWindow(row, helperYmd, sheetRecordDate, ctx = {}) {
  const anchor = normalizeYmd(helperYmd);
  if (!anchor) return false;
  const sheet = normalizeYmd(sheetRecordDate);
  const { dobYmd, tobHm } = ctx;
  return entryInDmsWindow(anchor, row, sheet, dobYmd, tobHm);
}

/** Calendar dates whose DMS rows may contribute to this helper day. */
export function mmlSheetDatesForHelperDay(helperYmd) {
  const anchor = normalizeYmd(helperYmd);
  if (!anchor) return [];
  const next = addDaysYmd(anchor, 1);
  return next && next !== anchor ? [anchor, next] : [anchor];
}