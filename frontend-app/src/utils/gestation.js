/**
 * Effective gestational age at birth for PMA, follow-up, and forms after Form B.
 *
 * Rules (lockstep with backend gestation_at_birth.py):
 * - Baseline = Form B gestation at randomization (gestation_rand_*) when saved,
 *   else screening GA (original_gestation_* / gestation_weeks on record).
 * - If Form D NBS differs from that baseline by more than 14 days, use NBS GA.
 * - Form B UI must bind to original_* only — not this helper.
 *
 * @param {object} birth  GET /birth-resuscitation/{id} payload
 * @param {object|null} formD  GET /postnatal-day1/{id} payload, or null
 */
export function totalGestationDays(weeks, days) {
  if (weeks === null || weeks === undefined || weeks === "") return null;
  const w = Number(weeks);
  const d = Number(days ?? 0);
  if (Number.isNaN(w) || Number.isNaN(d)) return null;
  return w * 7 + d;
}

export function resolveEffectiveGestation(birth = {}, formD = null) {
  const screeningWeeks =
    birth?.original_gestation_weeks != null
      ? birth.original_gestation_weeks
      : (birth?.gestation_weeks ?? null);
  const screeningDays =
    birth?.original_gestation_weeks != null
      ? (birth.original_gestation_days ?? 0)
      : (birth?.gestation_days ?? 0);

  const hasRand =
    birth?.gestation_rand_weeks != null && birth.gestation_rand_weeks !== "";
  const baselineWeeks = hasRand ? birth.gestation_rand_weeks : screeningWeeks;
  const baselineDays = hasRand ? (birth.gestation_rand_days ?? 0) : screeningDays;
  const baselineSource = hasRand ? "Form B randomization" : "Form B screening";

  if (formD?.ga_method === "NBS") {
    const baselineTotal = totalGestationDays(baselineWeeks, baselineDays);
    const nbsTotal = totalGestationDays(formD.gestation_weeks, formD.gestation_days);
    if (nbsTotal !== null && (baselineTotal === null || Math.abs(nbsTotal - baselineTotal) > 14)) {
      return {
        weeks: formD.gestation_weeks,
        days: formD.gestation_days ?? 0,
        source: "Form D NBS",
        usedNbs: true,
      };
    }
  }

  if (!formD && birth?.gestation_source === "Form D NBS") {
    return {
      weeks: birth.gestation_weeks ?? null,
      days: birth.gestation_days ?? 0,
      source: "Form D NBS",
      usedNbs: true,
    };
  }

  if (
    !formD &&
    birth?.gestation_source &&
    String(birth.gestation_source).includes("randomization") &&
    birth.gestation_weeks != null
  ) {
    return {
      weeks: birth.gestation_weeks,
      days: birth.gestation_days ?? 0,
      source: birth.gestation_source,
      usedNbs: false,
    };
  }

  return {
    weeks: baselineWeeks,
    days: baselineDays,
    source: baselineSource,
    usedNbs: false,
  };
}
