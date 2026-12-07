import { getMapCpapMode } from "./mapCpapMode";
import { mmlRowInHelperWindow } from "./mmlHelperWindow";

export function normalizeYmd(raw) {
  if (raw == null || raw === "") return null;
  const s = String(raw).trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
  const dmy = s.match(/^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$/);
  if (dmy) {
    return `${dmy[3]}-${dmy[2].padStart(2, "0")}-${dmy[1].padStart(2, "0")}`;
  }
  return s.length >= 10 ? s.slice(0, 10) : s;
}

function modesList(row) {
  const v = row?.respiratory_modes;
  if (Array.isArray(v)) return v.filter(Boolean);
  return String(v || "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Helper 2 pills use `AC`; DMS 5.2.A uses `A/C`. */
export function normalizeHelperSupportModes(modes) {
  const out = new Set();
  for (const m of modes || []) {
    if (!m) continue;
    out.add(m === "A/C" ? "AC" : m);
  }
  return [...out];
}

function pushNum(arr, raw) {
  if (raw === null || raw === undefined || raw === "") return;
  const n = Number(raw);
  if (Number.isFinite(n)) arr.push(n);
}

export function mmlJsonHasBlock(entries, blockKey) {
  return Boolean(entries && Array.isArray(entries[blockKey]));
}

function respAJsonAuthoritative(entries) {
  return respAHourlySheetHasEntries(entries) || mmlJsonHasBlock(entries, "resp_a");
}

function respAHourlySheetHasEntries(entries) {
  const list = entries?.resp_a_hourly;
  if (!Array.isArray(list)) return false;
  for (const row of list) {
    const hasModes = modesList(row).length > 0;
    const hasNums =
      row?.max_fio2 !== "" && row?.max_fio2 != null
      || row?.max_map_cpap !== "" && row?.max_map_cpap != null
      || row?.max_map_cpap_secondary !== "" && row?.max_map_cpap_secondary != null;
    if (hasModes || hasNums) return true;
  }
  return false;
}

function appendFlatRespA(payload, rows, recordDate, sheetDate, ctx = {}) {
  if (!payload) return;
  const sheetYmd = normalizeYmd(sheetDate);
  const helperYmd = normalizeYmd(recordDate);
  if (helperYmd && sheetYmd && sheetYmd !== helperYmd) return;
  let entries = payload?.entries_json;
  if (typeof entries === "string") {
    try { entries = JSON.parse(entries); } catch (_) { entries = null; }
  }
  if (respAJsonAuthoritative(entries)) return;
  const flatModes = modesList({ respiratory_modes: payload.respiratory_modes });
  const hasFlat =
    flatModes.length > 0
    || (payload.max_fio2 != null && payload.max_fio2 !== "")
    || (payload.max_map_cpap != null && payload.max_map_cpap !== "")
    || (payload.max_map_cpap_secondary != null && payload.max_map_cpap_secondary !== "");
  if (!hasFlat) return;
  rows.push({
    date: sheetDate,
    respiratory_modes: flatModes,
    max_map_cpap: payload.max_map_cpap ?? "",
    max_map_cpap_secondary: payload.max_map_cpap_secondary ?? "",
    max_fio2: payload.max_fio2 ?? "",
  });
}

/** All 5.2.A rows on the helper NICU calendar day (non-empty). */
export function parseRespAEntries(payload, recordDate = null, ctx = {}) {
  const rows = [];
  const sheetDate = payload?.record_date
    ? normalizeYmd(payload.record_date)
    : normalizeYmd(recordDate);
  const effectiveDate = normalizeYmd(recordDate) || sheetDate;

  let entries = payload?.entries_json;
  if (typeof entries === "string") {
    try { entries = JSON.parse(entries); } catch (_) { entries = null; }
  }
  const list = entries?.resp_a;
  if (Array.isArray(list) && list.length) {
    for (const row of list) {
      if (!mmlRowInHelperWindow(row, effectiveDate, sheetDate, ctx)) continue;
      const hasModes = modesList(row).length > 0;
      const hasNums =
        row?.max_fio2 !== "" && row?.max_fio2 != null
        || row?.max_map_cpap !== "" && row?.max_map_cpap != null
        || row?.max_map_cpap_secondary !== "" && row?.max_map_cpap_secondary != null;
      if (!hasModes && !hasNums) continue;
      rows.push(row);
    }
  }

  // Flat columns mirror first resp_a entry on save; also used when entries_json
  // exists but row dates failed to match the helper calendar day.
  appendFlatRespA(payload, rows, effectiveDate, sheetDate, ctx);

  if (rows.length === 0 && entries == null && payload) {
    appendFlatRespA(payload, rows, null, sheetDate, ctx);
  }

  return rows;
}

/**
 * Daily maxima for Helper 2 #3–#5 from hourly 5.2.A readings.
 * CPAP/MAP field mapping matches Helper 2 (primary = MAP or single value).
 */
/** The helper-day sheet is listed first. A later copy of the same reading
 *  (left on the next calendar record) must not bring the old mode or MAP back. */
export function dedupeMmlRowsByEntryId(rows) {
  const seen = new Set();
  const out = [];
  (rows || []).forEach((row) => {
    const id = row?.id != null ? String(row.id).trim() : "";
    if (id) {
      if (seen.has(id)) return;
      seen.add(id);
    }
    out.push(row);
  });
  return out;
}

export function computeRespAAutofillFromMml(rows, fmtNum) {
  rows = dedupeMmlRowsByEntryId(rows);
  const cpapVals = [];
  const mapVals = [];
  const fio2Vals = [];
  const modeSet = new Set();

  for (const row of rows) {
    const modes = modesList(row);
    modes.forEach((m) => modeSet.add(m));
    const mode = getMapCpapMode(modes);
    if (mode === "BOTH") {
      pushNum(cpapVals, row.max_map_cpap_secondary);
      pushNum(mapVals, row.max_map_cpap);
    } else if (mode === "CPAP") {
      pushNum(cpapVals, row.max_map_cpap);
    } else if (mode === "MAP") {
      pushNum(mapVals, row.max_map_cpap);
    }
    pushNum(fio2Vals, row.max_fio2);
  }

  const modesUnion = normalizeHelperSupportModes([...modeSet]);
  const aggregateMode = getMapCpapMode(modesUnion);
  const maxCpap = cpapVals.length ? Math.max(...cpapVals) : null;
  const maxMap = mapVals.length ? Math.max(...mapVals) : null;
  const maxFio2 = fio2Vals.length ? Math.max(...fio2Vals) : null;

  let mapCpap = null;
  let mapCpapSecondary = null;
  if (aggregateMode === "BOTH") {
    mapCpap = maxMap;
    mapCpapSecondary = maxCpap;
  } else if (aggregateMode === "CPAP") {
    mapCpap = maxCpap;
  } else if (aggregateMode === "MAP") {
    mapCpap = maxMap;
  }

  const fmt = (n) => (n == null ? null : fmtNum(n));

  const allFio2 = [...fio2Vals];
  return {
    modesUnion,
    aggregateMode,
    cpapVals,
    mapVals,
    fio2Vals,
    max_fio2: fmt(maxFio2),
    map_cpap: fmt(mapCpap),
    map_cpap_secondary: fmt(mapCpapSecondary),
    hasRows: rows.length > 0,
    suggestSuppO2: mmlSuppO2GreaterThan21(allFio2),
  };
}

/** Helper 2 #7 — supplemental O₂ >21% when any DMS 5.2.A / hourly max FiO₂ > 21. */
export function mmlSuppO2GreaterThan21(fio2Vals) {
  if (!fio2Vals?.length) return false;
  return Math.max(...fio2Vals) > 21;
}

export function mergeMmlRespHourlyFio2Vals(hourlyRows) {
  const out = [];
  for (const row of hourlyRows || []) {
    pushNum(out, row?.max_fio2);
  }
  return out;
}

export function respNumericLooksMmlSourced(current, values) {
  const t = current == null ? "" : String(current).trim();
  if (t === "") return true;
  const n = Number(t);
  if (!Number.isFinite(n) || !values.length) return false;
  const maxV = Math.max(...values);
  return Math.abs(n - maxV) < 1e-6;
}

export function respModesUnionLooksSourced(currentModes, union) {
  if (!currentModes?.length) return true;
  if (!union?.length) return true;
  const a = new Set(normalizeHelperSupportModes(currentModes));
  const b = new Set(normalizeHelperSupportModes(union));
  if (a.size !== b.size) return false;
  for (const m of a) if (!b.has(m)) return false;
  return true;
}

export function modesArraysEqual(a, b) {
  const na = normalizeHelperSupportModes(a || []);
  const nb = normalizeHelperSupportModes(b || []);
  // Plain set equality. respModesUnionLooksSourced counts an empty list as
  // matching anything, so an empty Helper 2 Mode never took the DMS modes
  // (and empty vasoactive drugs never took the DMS drugs), PI 2026-12-07.
  if (na.length !== nb.length) return false;
  const sb = new Set(nb);
  return na.every((m) => sb.has(m));
}

/** Parse "08:00–14:00" / "8:00 AM - 2:00 PM" / a single time into {from, to} 24h HH:MM. */
function parseTimeRangeStr(value) {
  const s = String(value || "").trim();
  if (!s) return { from: "", to: "" };
  const parts = s.split(/\s*[–—−-]\s*|\s+to\s+/i).map((p) => p.trim()).filter(Boolean);
  const toHHmm = (raw) => {
    const t = String(raw || "").trim();
    const m = t.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
    if (!m) return "";
    let h = Number(m[1]);
    const min = m[2];
    const ap = (m[3] || "").toUpperCase();
    if (ap === "PM" && h < 12) h += 12;
    if (ap === "AM" && h === 12) h = 0;
    if (!Number.isFinite(h) || h < 0 || h > 23) return "";
    return `${String(h).padStart(2, "0")}:${min}`;
  };
  if (parts.length === 1) return { from: toHHmm(parts[0]), to: "" };
  return { from: toHHmm(parts[0]), to: toHHmm(parts[1]) };
}

function hhmmToMinutes(hhmm) {
  const m = String(hhmm || "").match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  return Number.isFinite(mins) ? mins : null;
}

/**
 * Convert DMS 5.2.A entries (each a {time_range, max_fio2, ...}) into FiO2
 * AUC rectangle rows for the two 12h windows, splitting any entry that spans
 * the 12h boundary. Entries with no usable time range or no max_fio2 are
 * skipped outright — a real clinical gap stays a gap here, it is never
 * papered over with an invented value (e.g. assumed room air).
 */
/** Hourly 5.2.A max FiO₂ slots (`resp_a_hourly` flowsheet). */
/** Hourly 5.2.A rows with mode / pressure for Helper 2 aggregate (not only FiO₂). */
export function parseRespAHourlySupportRows(payload, recordDate = null, ctx = {}) {
  let entries = payload?.entries_json;
  if (typeof entries === "string") {
    try { entries = JSON.parse(entries); } catch (_) { entries = null; }
  }
  const list = entries?.resp_a_hourly;
  if (!Array.isArray(list)) return [];
  const sheetDate = payload?.record_date
    ? normalizeYmd(payload.record_date)
    : normalizeYmd(recordDate);
  const effectiveDate = normalizeYmd(recordDate) || sheetDate;
  const rows = [];
  for (const row of list) {
    if (!mmlRowInHelperWindow(row, effectiveDate, sheetDate, ctx)) continue;
    const hasModes = modesList(row).length > 0;
    const hasNums =
      row?.max_fio2 !== "" && row?.max_fio2 != null
      || row?.max_map_cpap !== "" && row?.max_map_cpap != null
      || row?.max_map_cpap_secondary !== "" && row?.max_map_cpap_secondary != null;
    if (!hasModes && !hasNums) continue;
    rows.push(row);
  }
  return rows;
}

export function parseRespAHourlyEntries(payload, recordDate = null, ctx = {}) {
  let entries = payload?.entries_json;
  if (typeof entries === "string") {
    try { entries = JSON.parse(entries); } catch (_) { entries = null; }
  }
  const list = entries?.resp_a_hourly;
  if (!Array.isArray(list)) return [];
  const sheetDate = payload?.record_date
    ? normalizeYmd(payload.record_date)
    : normalizeYmd(recordDate);
  const effectiveDate = normalizeYmd(recordDate) || sheetDate;
  const rows = [];
  for (const row of list) {
    if (!mmlRowInHelperWindow(row, effectiveDate, sheetDate, ctx)) continue;
    if (row?.max_fio2 === "" || row?.max_fio2 == null) continue;
    if (!Number.isFinite(Number(row.max_fio2))) continue;
    const slot = row?.slot_time || row?.time || "";
    if (!slot) continue;
    rows.push({ slot_time: slot, max_fio2: row.max_fio2 });
  }
  return rows;
}

function spansToFio2AucWindows(spans) {
  spans.sort((a, b) => a.from - b.from);
  const BOUNDARY = 12 * 60;
  const w1 = [];
  const w2 = [];
  for (const s of spans) {
    if (s.to <= BOUNDARY) {
      w1.push(s);
    } else if (s.from >= BOUNDARY) {
      w2.push({ from: s.from - BOUNDARY, to: s.to - BOUNDARY, fio2: s.fio2 });
    } else {
      w1.push({ from: s.from, to: BOUNDARY, fio2: s.fio2 });
      w2.push({ from: 0, to: s.to - BOUNDARY, fio2: s.fio2 });
    }
  }
  const toRows = (list, tagDms = false) =>
    list.map(({ from, to, fio2 }) => ({
      fio2: String(fio2),
      dur: String(Math.round(((to - from) / 60) * 100) / 100),
      ...(tagDms ? { source: "dms" } : {}),
    }));
  return { w1, w2, toRows };
}

export function buildFio2AucRowsFromRespAHourly(hourlyRows, { tagDms = false } = {}) {
  const spans = [];
  for (const row of hourlyRows || []) {
    const fromMin = hhmmToMinutes(row?.slot_time);
    if (fromMin == null) continue;
    const fio2 = Number(row.max_fio2);
    if (!Number.isFinite(fio2) || fio2 < 21 || fio2 > 100) continue;
    spans.push({ from: fromMin, to: fromMin + 60, fio2 });
  }
  const { w1, w2, toRows } = spansToFio2AucWindows(spans);
  return { w1: toRows(w1, tagDms), w2: toRows(w2, tagDms) };
}

export function buildFio2AucRowsFromRespA(respARows, { tagDms = false } = {}) {
  const spans = [];
  for (const row of respARows || []) {
    const { from, to } = parseTimeRangeStr(row?.time_range || row?.time);
    const fromMin = hhmmToMinutes(from);
    const toMin = hhmmToMinutes(to);
    const fio2 = row?.max_fio2;
    if (fromMin == null || toMin == null || toMin <= fromMin) continue;
    if (fio2 === "" || fio2 == null || !Number.isFinite(Number(fio2))) continue;
    spans.push({ from: fromMin, to: toMin, fio2: Number(fio2) });
  }
  const { w1, w2, toRows } = spansToFio2AucWindows(spans);
  return { w1: toRows(w1, tagDms), w2: toRows(w2, tagDms) };
}

/** Prefer hourly FiO₂ flowsheet when present; else legacy 5.2.A time ranges. */
export function buildFio2AucRowsFromMmlPayload(
  payload,
  recordDate,
  { tagDms = false, dobYmd = null, tobHm = null } = {},
) {
  const ctx = { dobYmd, tobHm };
  const hourly = parseRespAHourlyEntries(payload, recordDate, ctx);
  if (hourly.length) return buildFio2AucRowsFromRespAHourly(hourly, { tagDms });
  return buildFio2AucRowsFromRespA(parseRespAEntries(payload, recordDate, ctx), { tagDms });
}

/** DMS 5.1.C uses Epinephrine/Norepinephrine; Helper 2 pills use Adrenaline/Noradrenaline. */
export const VASOACTIVE_DRUG_NAME_ALIASES = {
  Epinephrine: "Adrenaline",
  Norepinephrine: "Noradrenaline",
};

function listFieldValues(row, listKey) {
  const v = row?.[listKey];
  if (Array.isArray(v)) return v.map((x) => String(x).trim()).filter(Boolean);
  return String(v || "").split(",").map((s) => s.trim()).filter(Boolean);
}

/** Distinct values of a list-type DMS block for one helper calendar date. */
export function parseMmlListField(payload, recordDate, blockKey, listKey, valueMap, ctx = {}) {
  const seen = [];
  const push = (raw) => {
    const mapped = valueMap?.[raw] || raw;
    if (mapped && !seen.includes(mapped)) seen.push(mapped);
  };
  const sheetDate = payload?.record_date
    ? normalizeYmd(payload.record_date)
    : normalizeYmd(recordDate);
  const effectiveDate = normalizeYmd(recordDate) || sheetDate;

  let entries = payload?.entries_json;
  if (typeof entries === "string") {
    try { entries = JSON.parse(entries); } catch (_) { entries = null; }
  }
  const list = entries?.[blockKey];
  if (Array.isArray(list) && list.length) {
    for (const row of list) {
      if (!mmlRowInHelperWindow(row, effectiveDate, sheetDate, ctx)) continue;
      listFieldValues(row, listKey).forEach(push);
    }
  }
  if (!seen.length && !mmlJsonHasBlock(entries, blockKey) && entries == null && payload) {
    listFieldValues(payload, listKey).forEach(push);
  }
  return { hasRows: seen.length > 0, values: seen };
}

export function mergeMmlListFieldAutofill(parts) {
  const seen = [];
  let hasRows = false;
  for (const part of parts || []) {
    if (!part) continue;
    if (part.hasRows) hasRows = true;
    for (const v of part.values || []) {
      if (v && !seen.includes(v)) seen.push(v);
    }
  }
  return { hasRows: hasRows || seen.length > 0, values: seen };
}
