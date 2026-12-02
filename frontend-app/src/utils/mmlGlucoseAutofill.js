/** DMS 5.3.A met_a glucose → Helper 5 fields #1, #2, #4 (shared with unit tests). */
import { normalizeYmd } from "./mmlRespASync";
import { mmlRowInHelperWindow } from "./mmlHelperWindow";

export const GLUCOSE_LOW_MAX = 45;
export const GLUCOSE_HIGH_MIN = 125;

export function parseMetAGlucoseReadings(payload, recordDate = null, ctx = {}) {
  const sheetDate = normalizeYmd(payload?.record_date) || normalizeYmd(recordDate);
  const effectiveDate = normalizeYmd(recordDate) || sheetDate;
  let entries = payload?.entries_json;
  if (typeof entries === "string") {
    try {
      entries = JSON.parse(entries);
    } catch (_) {
      entries = null;
    }
  }
  const list = entries?.met_a;
  if (!Array.isArray(list)) return [];
  const out = [];
  for (const row of list) {
    if (!mmlRowInHelperWindow(row, effectiveDate, sheetDate, ctx)) continue;
    const raw = row?.glucose;
    if (raw === null || raw === undefined || raw === "") continue;
    const n = Number(raw);
    if (!Number.isFinite(n)) continue;
    out.push(n);
  }
  return out;
}

export function computeGlucoseAutofill(readings) {
  if (!readings.length) {
    return {
      lowest_glucose: "Not Tested",
      hypoglycemia_episodes: 0,
      highest_glucose: "Not Tested",
    };
  }
  const lows = readings.filter((v) => v < GLUCOSE_LOW_MAX);
  const highs = readings.filter((v) => v > GLUCOSE_HIGH_MIN);
  return {
    lowest_glucose: lows.length ? String(Math.min(...lows)) : "Not Low",
    hypoglycemia_episodes: lows.length,
    highest_glucose: highs.length ? String(Math.max(...highs)) : "Not High",
  };
}

export function glucoseFieldLooksMmlSourced(current, fieldKey, readings) {
  const computed = computeGlucoseAutofill(readings);
  return String(current ?? "").trim() === String(computed[fieldKey] ?? "").trim();
}