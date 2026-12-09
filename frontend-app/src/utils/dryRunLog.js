/** Dry run log (PI 2026-12-09): the sites' dry run sheet as a page.
 * Pure helpers shared by DryRunLog.jsx and its tests. The server checks
 * the same rules (backend/routers/dry_run_log.py). */

import { maternalUidLiveError, maternalUidPlaceholder, sanitizeMaternalUid } from "./maternalUid";

/** UHID: the same per-site format as the hospital number on the forms
 * (utils/maternalUid.js; server: identity_rules.cr_error). */
export const sanitizeUhid = (site, value) => sanitizeMaternalUid(site, value);
export function uhidPlaceholder(site) {
  if (!site) return "Choose the site first";
  const hint = maternalUidPlaceholder(site);
  // The forms' long example does not fit the table box; say the rule instead.
  return hint.startsWith("e.g. 2026") ? "Numbers only" : hint.replace("CR number", "UHID");
}
export function uhidFormatError(site, value) {
  return maternalUidLiveError(site, value).replace("CR number", "UHID");
}

/** Outcome options (PI 2026-12-09). */
export const OUTCOMES = ["Responded", "Exit"];

/** Gestation 25 weeks 0 days to 35 weeks 0 days (PI 2026-12-09). */
export const GA_MIN_WEEKS = 25;
export const GA_MAX_WEEKS = 35;
const GA_RANGE_TEXT = "Must be from 25 weeks 0 days to 35 weeks 0 days.";

/** Blender exit time from birth: minutes and seconds in two boxes. */
export const EXIT_MAX_MINUTES = 1439;
const digits = (v) => String(v ?? "").trim();

/** Minutes + seconds boxes -> total seconds; null when both are blank; NaN when wrong. */
export function exitSeconds(minText, secText) {
  const m = digits(minText);
  const s = digits(secText);
  if (!m && !s) return null;
  if ((m && !/^\d+$/.test(m)) || (s && !/^\d+$/.test(s))) return NaN;
  const min = m ? Number(m) : 0;
  const sec = s ? Number(s) : 0;
  if (sec > 59 || min > EXIT_MAX_MINUTES) return NaN;
  return min * 60 + sec;
}

/** The problem with the minutes / seconds boxes, or "". */
export function exitError(minText, secText) {
  const m = digits(minText);
  const s = digits(secText);
  if ((m && !/^\d+$/.test(m)) || (s && !/^\d+$/.test(s))) return "Whole numbers only.";
  if (s && Number(s) > 59) return "Seconds must be 0 to 59.";
  if (m && Number(m) > EXIT_MAX_MINUTES) return `Minutes must be 0 to ${EXIT_MAX_MINUTES}.`;
  return "";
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
  exit_min: "",
  exit_sec: "",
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
  const d = Number(days || 0);
  return `${weeks} weeks ${d} ${d === 1 ? "day" : "days"}`;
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
    exit_min: row.blender_exit_seconds == null ? "" : String(Math.floor(row.blender_exit_seconds / 60)),
    exit_sec: row.blender_exit_seconds == null ? "" : String(row.blender_exit_seconds % 60),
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
  else if (w !== null && (!Number.isInteger(w) || w < GA_MIN_WEEKS || w > GA_MAX_WEEKS)) e.gestation = GA_RANGE_TEXT;
  else if (d !== null && (!Number.isInteger(d) || d < 0 || d > 6)) e.gestation = GA_RANGE_TEXT;
  else if (w === GA_MAX_WEEKS && (d || 0) > 0) e.gestation = GA_RANGE_TEXT;
  if (!row.enrollment_date) e.enrollment_date = "Enter the date of enrollment.";
  else if (todayYmd && row.enrollment_date > todayYmd) e.enrollment_date = "The date cannot be in the future.";
  const exitErr = exitError(row.exit_min, row.exit_sec);
  if (exitErr) e.blender_exit = exitErr;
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
    outcome: OUTCOMES.includes(row.outcome) ? row.outcome : null,
    blender_exit_seconds: exitSeconds(row.exit_min, row.exit_sec),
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
