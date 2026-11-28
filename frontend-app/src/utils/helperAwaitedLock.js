/** Sentinel that blocks Helper day lock until replaced with a real value. */
export const RESULT_AWAITED = "Result Awaited";

export function isResultAwaited(value) {
  return String(value ?? "").trim() === RESULT_AWAITED;
}

function readingsHaveAwaited(rows, key) {
  for (const row of rows || []) {
    if (isResultAwaited(row?.[key])) return true;
  }
  return false;
}

/** Helper 4 — Infect / GI / Hema */
export function helper4DayHasResultAwaited(infData, hemaData) {
  return (
    isResultAwaited(infData?.blood_culture_status)
    || isResultAwaited(hemaData?.hb_value_status)
    || isResultAwaited(hemaData?.peak_tsb_status)
  );
}

/** Helper 5 — Metabolic / Renal / Vascular / Eye */
export function helper5DayHasResultAwaited(metabData, renalData) {
  for (const k of [
    "lowest_glucose", "highest_glucose",
    "sodium_value", "potassium_value", "ionized_calcium_value",
  ]) {
    if (isResultAwaited(metabData?.[k])) return true;
  }
  if (isResultAwaited(renalData?.creatinine_value)) return true;
  if (readingsHaveAwaited(metabData?.ph_readings, "ph")) return true;
  if (readingsHaveAwaited(metabData?.sodium_readings, "value")) return true;
  if (readingsHaveAwaited(metabData?.potassium_readings, "value")) return true;
  if (readingsHaveAwaited(metabData?.calcium_readings, "value")) return true;
  return false;
}