// Form H Q49 "Integrated Oxygen Exposure" (2026-12-17): area under the FiO₂
// curve in % × hours = Σ (FiO₂ % × hours) over every row of every day on the
// Oxygen Related Outcomes sheets (Form J, 08:00 to 08:00, no day cap).
// 40 % for 7 days = 6720. Same formula as backend fio2_auc_rules.oxygen_exposure,
// which sets the saved value; null when no hours are logged.

const num = (v) => {
  if (v === null || v === undefined || String(v).trim() === "") return null;
  const n = Number(String(v).trim());
  return Number.isFinite(n) ? n : null;
};

const rowsOf = (log) => {
  if (!log || typeof log !== "object") return [];
  if (Array.isArray(log.entries)) return log.entries.filter((r) => r && typeof r === "object");
  return "fio2" in log || "dur" in log ? [log] : [];
};

export function oxygenExposure(logs) {
  let hours = 0;
  let pctHours = 0;
  (logs || []).forEach((log) => rowsOf(log).forEach((r) => {
    const d = num(r.dur);
    if (d === null || d <= 0) return;
    hours += d;
    pctHours += (num(r.fio2) || 0) * d;
  }));
  return hours > 0 ? Math.round(pctHours * 10) / 10 : null;
}

export const ROOM_AIR_PCT = 21;

// Q49 both ways (PI 2026-12-21), same rows as oxygenExposure: total (21 % included),
// hours logged and above room air = Σ ((FiO₂ % − 21) × hours), never below 0 a row.
// Same formula as backend fio2_auc_rules.oxygen_exposure_parts.
export function oxygenExposureParts(logs) {
  let hours = 0;
  let pctHours = 0;
  let above = 0;
  (logs || []).forEach((log) => rowsOf(log).forEach((r) => {
    const d = num(r.dur);
    if (d === null || d <= 0) return;
    const f = num(r.fio2);
    hours += d;
    pctHours += (f || 0) * d;
    if (f !== null) above += Math.max(f - ROOM_AIR_PCT, 0) * d;
  }));
  const r1 = (x) => Math.round(x * 10) / 10;
  return hours > 0 ? { total: r1(pctHours), hours: r1(hours), above_air: r1(above) } : null;
}

export const OXYGEN_EXPOSURE_SOURCE =
  "Auto-filled from Oxygen Related Outcomes: area under the FiO₂ curve (FiO₂ % × hours), every day on the Supplemental O₂ sheets, 08:00 to 08:00.";

/** What Q49 shows: the sheets' value, else an older hand-typed one, else blank. */
export function oxygenExposureDisplay(fromSheets, saved) {
  const v = fromSheets && fromSheets.oxygen_exposure;
  if (v !== null && v !== undefined) {
    const days = (fromSheets.days || []).length;
    return { value: v, note: `${OXYGEN_EXPOSURE_SOURCE} ${days} day${days === 1 ? "" : "s"} logged so far.` };
  }
  if (saved !== null && saved !== undefined && saved !== "") {
    return { value: saved, note: "Entered by hand before this field was auto-filled; it is replaced once Oxygen Related Outcomes has FiO₂ logged." };
  }
  return { value: "", note: "Awaiting Oxygen Related Outcomes: no FiO₂ logged yet." };
}
