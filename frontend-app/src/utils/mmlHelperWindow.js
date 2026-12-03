/** MML row ↔ Helper NICU day (8:00 anchor sheet window, TOB on birth day). */
import { addDaysYmd, entryInDmsWindow } from "./dmsDayWindow";
import { normalizeYmd } from "./mmlRespASync";

/** @typedef {{ dobYmd?: string, tobHm?: string }} MmlHelperWindowCtx */

/**
 * Calendar date of birth for DMS 8am-window math — never the first-sheet
 * anchor (utils/sheetDay.js). Using day1 as dobYmd breaks glucose and other
 * Helper autofill after PI 2026-11-30.
 */
export function mmlDobYmdForWindow(birthDate) {
  const d = birthDate ? normalizeYmd(birthDate) : null;
  return d || null;
}

/** ctx for mmlRowInHelperWindow / parse*Readings helpers. */
export function mmlHelperWindowCtx(birthDate, birthTime) {
  return {
    dobYmd: mmlDobYmdForWindow(birthDate),
    tobHm: birthTime ? String(birthTime).slice(0, 5) : null,
  };
}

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

/**
 * The helper-day sheet is read first. A later copy of the same reading
 * (left on the next calendar record) is dropped, so a corrected hour cannot
 * be summed twice or keep an old MAP, gas, feed, drug, or Yes.
 * `seen` is filled with the ids that were kept.
 */
export function mmlPayloadKeepingFirstEntryId(payload, seen) {
  if (!payload || !seen) return payload;
  let entries = payload.entries_json;
  if (typeof entries === "string") {
    try { entries = JSON.parse(entries); } catch (_) { return payload; }
  }
  if (!entries || typeof entries !== "object" || Array.isArray(entries)) return payload;
  let changed = false;
  const next = {};
  Object.entries(entries).forEach(([block, rows]) => {
    if (!Array.isArray(rows)) {
      next[block] = rows;
      return;
    }
    const kept = [];
    rows.forEach((row) => {
      const id = row?.id != null ? String(row.id).trim() : "";
      if (id) {
        if (seen.has(id)) {
          changed = true;
          return;
        }
        seen.add(id);
      }
      kept.push(row);
    });
    if (kept.length !== rows.length) changed = true;
    next[block] = kept;
  });
  if (!changed) return payload;
  return { ...payload, entries_json: next };
}

/** Calendar dates whose DMS rows may contribute to this helper day. */
export function mmlSheetDatesForHelperDay(helperYmd) {
  const anchor = normalizeYmd(helperYmd);
  if (!anchor) return [];
  const next = addDaysYmd(anchor, 1);
  return next && next !== anchor ? [anchor, next] : [anchor];
}

/** entries_json block (met_a, resp_b, …) even when the sheet row has no server id yet. */
export function mmlEntriesBlock(data, blockKey) {
  let entries = data?.entries_json;
  if (typeof entries === "string") {
    try {
      entries = JSON.parse(entries);
    } catch (_) {
      entries = null;
    }
  }
  const list = entries?.[blockKey];
  return Array.isArray(list) ? list : null;
}

/** Load DMS payload for autofill when persisted (id) or unsaved entries exist. */
export function shouldUseMmlPayloadForAutofill(data, blockKey) {
  if (data?.id != null) return true;
  const list = mmlEntriesBlock(data, blockKey);
  return Array.isArray(list) && list.length > 0;
}