/** Dry run log (PI 2026-12-09): the sites' dry run sheet as a page.
 * Pure helpers shared by DryRunLog.jsx and its tests. The server checks
 * the same rules (backend/routers/dry_run_log.py). */

import { maternalUidLiveError, maternalUidPlaceholder, sanitizeMaternalUid } from "./maternalUid";

/** UHID: the same per-site format as the hospital number on the forms
 * (utils/maternalUid.js; server: identity_rules.cr_error). */
export const sanitizeUhid = (site, value) => sanitizeMaternalUid(site, value);
export const uhidPlaceholder = (site) => (site ? maternalUidPlaceholder(site).replace("CR number", "UHID") : "Choose the site first");
export function uhidFormatError(site, value) {
  return maternalUidLiveError(site, value).replace("CR number", "UHID");
}

export const YES_NO_FIELDS = [
  { key: "blender_used", label: "PORTAL blender used" },
  { key: "pulse_oximeter_used", label: "PORTAL pulse oximeter used" },
  { key: "stopwatch_used", label: "Stopwatch timer used to record timings" },
];

export const BLANK_ROW = {
  uhid: "",
  gestation_weeks: "",
  gestation_days: "",
  enrollment_date: "",
  blender_used: "",
  pulse_oximeter_used: "",
  stopwatch_used: "",
  outcome: "",
  blender_exit: "",
  remarks: "",
};

/** "7:30" / "07:05" / "12" (minutes) -> seconds; "" -> null; bad -> NaN. */
export function parseMinSec(text) {
  const t = String(text ?? "").trim();
  if (!t) return null;
  const m = t.match(/^(\d{1,4})(?::(\d{1,2}))?$/);
  if (!m) return NaN;
  const sec = m[2] === undefined ? 0 : Number(m[2]);
  if (sec > 59) return NaN;
  return Number(m[1]) * 60 + sec;
}

/** seconds -> "7:30"; null -> "". */
export function formatMinSec(seconds) {
  if (seconds === null || seconds === undefined || seconds === "") return "";
  const s = Number(seconds);
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`;
}

export function formatGestation(weeks, days) {
  if (weeks === null || weeks === undefined || weeks === "") return "";
  return `${weeks} weeks ${days || 0} days`;
}

/** Saved row (API) -> editable row. */
export function toEditable(row) {
  return {
    uhid: row.uhid || "",
    gestation_weeks: row.gestation_weeks ?? "",
    gestation_days: row.gestation_days ?? "",
    enrollment_date: row.enrollment_date || "",
    blender_used: row.blender_used || "",
    pulse_oximeter_used: row.pulse_oximeter_used || "",
    stopwatch_used: row.stopwatch_used || "",
    outcome: row.outcome || "",
    blender_exit: formatMinSec(row.blender_exit_seconds),
    remarks: row.remarks || "",
  };
}

const num = (v) => (v === "" || v === null || v === undefined ? null : Number(v));

/** Problems with an editable row, keyed by field; {} when it can be saved. */
export function rowErrors(row, todayYmd) {
  const e = {};
  if (!String(row.uhid || "").trim()) e.uhid = "Enter the UHID.";
  const w = num(row.gestation_weeks);
  const d = num(row.gestation_days);
  if (w === null && d !== null) e.gestation = "Enter the weeks as well as the days.";
  else if (w !== null && (!Number.isInteger(w) || w < 20 || w > 44)) e.gestation = "Weeks must be 20 to 44.";
  else if (d !== null && (!Number.isInteger(d) || d < 0 || d > 6)) e.gestation = "Days must be 0 to 6.";
  if (!row.enrollment_date) e.enrollment_date = "Enter the date of enrollment.";
  else if (todayYmd && row.enrollment_date > todayYmd) e.enrollment_date = "The date cannot be in the future.";
  const exit = parseMinSec(row.blender_exit);
  if (Number.isNaN(exit)) e.blender_exit = "Write it as minutes:seconds, for example 7:30.";
  else if (exit !== null && exit > 24 * 3600 - 1) e.blender_exit = "Must be under 1440 minutes.";
  return e;
}

/** Editable row -> API body. */
export function toPayload(row, siteName) {
  const w = num(row.gestation_weeks);
  const body = {
    uhid: String(row.uhid || "").trim(),
    gestation_weeks: w,
    gestation_days: w === null ? null : num(row.gestation_days) ?? 0,
    enrollment_date: row.enrollment_date || null,
    blender_used: row.blender_used || null,
    pulse_oximeter_used: row.pulse_oximeter_used || null,
    stopwatch_used: row.stopwatch_used || null,
    outcome: String(row.outcome || "").trim() || null,
    blender_exit_seconds: parseMinSec(row.blender_exit),
    remarks: String(row.remarks || "").trim() || null,
  };
  if (siteName) body.site_name = siteName;
  return body;
}

/** FastAPI error -> one readable line. */
export function apiErrorText(err) {
  const d = err?.response?.data?.detail;
  if (typeof d === "string") return d;
  if (Array.isArray(d) && d.length) {
    return d.map((x) => String(x.msg || "").replace(/^Value error, /, "")).join(" ");
  }
  return "Could not save. Please try again.";
}
