/**
 * Postmenstrual age from effective GA at birth + day of life (1-indexed).
 * Same formula as Form F (`calcPMA`).
 */

export function calcPMA(gaWeeks, gaDays, dol) {
  if (gaWeeks === null || gaWeeks === undefined || gaWeeks === "") return null;
  if (dol === null || dol === undefined) return null;
  const w = Number(gaWeeks);
  const d = Number(gaDays ?? 0);
  const dolN = Number(dol);
  if (!Number.isFinite(w) || !Number.isFinite(dolN)) return null;
  const totalDaysGA = w * 7 + d;
  const totalDaysPMA = totalDaysGA + (dolN - 1);
  const pmaW = Math.floor(totalDaysPMA / 7);
  const pmaD = totalDaysPMA % 7;
  return { weeks: pmaW, days: pmaD, label: `${pmaW}+${pmaD} wks` };
}

export function formatPMALabel(pma) {
  if (!pma) return "";
  return pma.label;
}

/** PMA label(s) for the same DOL span as `describeDayOfLife`. */
export function describePmaForSpan(span, gaWeeks, gaDays) {
  if (!span) return "";
  const start = formatPMALabel(calcPMA(gaWeeks, gaDays, span.startDay));
  if (!start) return "";
  if (!span.switches?.length) return start;
  const endDol = span.switches[span.switches.length - 1].day;
  const end = formatPMALabel(calcPMA(gaWeeks, gaDays, endDol));
  if (!end || end === start) return start;
  return `${start} → ${end}`;
}