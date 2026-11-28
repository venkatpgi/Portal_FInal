/** DMS 5.2.B (resp_b) → Helper 5 ph_readings (dual autofill with Helper 2). */
import { normalizeYmd } from "./mmlRespASync";

function mmlEntryAnswered(v) {
  if (v === null || v === undefined) return false;
  if (Array.isArray(v)) return v.length > 0;
  if (typeof v === "boolean") return true;
  return String(v).trim() !== "";
}

function mmlEntryHasData(entry) {
  if (!entry) return false;
  return Object.entries(entry).some(([k, v]) => {
    if (k === "id" || k === "date" || k === "time") return false;
    return mmlEntryAnswered(v);
  });
}

function fmtPh(n) {
  if (!Number.isFinite(n)) return "";
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? String(r) : String(r);
}

/** One ph_readings row per DMS resp_b row that has numeric pH. */
export function parseRespBPhReadings(payload, recordDate = null) {
  if (!payload) return [];
  const sheetDate = normalizeYmd(payload?.record_date) || normalizeYmd(recordDate);
  const effectiveDate = normalizeYmd(recordDate) || sheetDate;
  const sheetIsHelperDay = Boolean(
    effectiveDate && payload?.record_date
    && normalizeYmd(payload.record_date) === effectiveDate,
  );
  const rowOnHelperDay = (row) => {
    if (sheetIsHelperDay) return true;
    if (!effectiveDate) return true;
    const raw = row?.date;
    const ds = raw == null || raw === ""
      ? sheetDate
      : normalizeYmd(raw);
    if (!ds) return true;
    return ds === effectiveDate;
  };

  const out = [];
  const pushPh = (raw, row = {}) => {
    if (raw === null || raw === undefined || raw === "") return;
    const n = Number(raw);
    if (!Number.isFinite(n) || !(n > 0)) return;
    const date = row.date != null && String(row.date).trim() !== ""
      ? normalizeYmd(row.date)
      : (effectiveDate || sheetDate || "");
    out.push({
      id: row.id || `mml-ph-${out.length}-${Date.now()}`,
      date: date || "",
      time: String(row.time || row.slot_time || "").trim(),
      ph: fmtPh(n),
    });
  };

  let entries = payload?.entries_json;
  if (typeof entries === "string") {
    try { entries = JSON.parse(entries); } catch (_) { entries = null; }
  }
  const list = entries?.resp_b;
  if (Array.isArray(list) && list.length) {
    for (const row of list) {
      if (!rowOnHelperDay(row)) continue;
      if (!mmlEntryHasData(row)) continue;
      pushPh(row.ph, row);
    }
  } else if (entries == null) {
    if (!effectiveDate || !sheetDate || sheetDate === effectiveDate) {
      pushPh(payload.ph, {});
    }
  }
  return out;
}

export function phReadingsHaveNumeric(list) {
  if (!Array.isArray(list)) return false;
  return list.some((r) => {
    const n = Number(r?.ph);
    return Number.isFinite(n) && n > 0;
  });
}