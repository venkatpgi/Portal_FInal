// Form H discharge weight vs the last DMS weight (PI 2026-12-17).
// Same rule as backend/discharge_weight_check.py; keep in step.
// Not died: more than 5% from the last DMS weight -> message + data query.
// Died: any weight from 300 g; only more than 20% is queried (a typing slip).
// A DMS weight more than 3 days old is not compared. Never blocks the save.
export const ALIVE_PCT = 5;
export const DEATH_PCT = 20;
export const MAX_GAP_DAYS = 3;

const ymd = (v) => (v ? String(v).slice(0, 10) : "");
const dmy = (s) => `${s.slice(8, 10)}/${s.slice(5, 7)}/${s.slice(0, 4)}`;
const days = (a, b) => Math.round((Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000);

export function compareDischargeWeight(outcome, weightG, dischargeDate, dmsKg, dmsDate) {
  const w = Number(weightG);
  if (weightG === "" || weightG == null || !Number.isFinite(w) || w <= 0) return null;
  const died = String(outcome || "").trim() === "Died";
  const dd = ymd(dischargeDate);
  const md = ymd(dmsDate);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dd)) return null;
  const when = died ? "the date of death" : "the discharge date";
  if (dmsKg == null || dmsKg === "" || !md || md > dd) {
    return died ? null : { level: "note", message: `No DMS weight on or before ${when} to compare with.` };
  }
  const dmsG = Math.round(Number(dmsKg) * 1000);
  if (!(dmsG > 0)) return null;
  const gap = days(dd, md);
  if (gap > MAX_GAP_DAYS) {
    return died ? null : {
      level: "note", gapDays: gap, dmsG, dmsDate: md,
      message: `Last DMS weight (${dmsG} g on ${dmy(md)}) is ${gap} days before ${when}: not compared.` };
  }
  const dev = ((w - dmsG) / dmsG) * 100;
  const limit = died ? DEATH_PCT : ALIVE_PCT;
  if (Math.abs(dev) <= limit) return null;
  return {
    level: "flag", devPct: Math.round(dev * 10) / 10, dmsG, dmsDate: md, gapDays: gap, limitPct: limit,
    message: `Discharge weight ${w} g is ${Math.abs(dev).toFixed(1)}% ${dev > 0 ? "above" : "below"} the last DMS `
      + `weight (${dmsG} g on ${dmy(md)}); expected within ${limit}%${died ? " for a baby who died" : ""}. `
      + "Check both records; a data query will ask the site to confirm.",
  };
}
