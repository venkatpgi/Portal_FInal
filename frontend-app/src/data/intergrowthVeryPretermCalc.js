// INTERGROWTH-21st Very Preterm Size at Birth — birthweight centile (24+0 to 32+6)
// Regression coefficients from the published VPNS reference, as implemented in
// ropensci/gigs (ig_vpns_mu_sigma) — Villar et al. Lancet 2016;387:844-45.
// Weight-for-gestational-age uses a sex-specific log-normal model on the
// natural log of weight (kg): z = (ln(W) − μ) / σ, centile = Φ(z) × 100.
// Equivalent LMS with L = 0: M = exp(μ), S = σ, Z = ln(W / M) / S.
//
// Validated gestational age: 168–230 completed days (24+0 through 32+6).
// Singleton reference; twins are not modelled separately in this chart.

export const IG_VP_MIN_GEST_DAYS = 24 * 7; // 168
export const IG_VP_MAX_GEST_DAYS = 32 * 7 + 6; // 230

const WFGA_MU_INTERCEPT = -7.00303;
const WFGA_MU_SQRT_WEEKS = 1.325911;
const WFGA_MU_SEX = 0.0571937;
const WFGA_SIGMA_SQ = 0.0373218;

/** Error function approximation (Abramowitz & Stegun 7.1.26). */
export function erf(x) {
  const a1 = 0.254829592;
  const a2 = -0.284496736;
  const a3 = 1.421413741;
  const a4 = -1.453152027;
  const a5 = 1.061405429;
  const p = 0.3275911;
  const sign = x < 0 ? -1 : 1;
  const t = 1 / (1 + p * Math.abs(x));
  const y =
    1 - ((((a5 * t + a4) * t + a3) * t + a2) * t + a1) * t * Math.exp(-x * x);
  return sign * y;
}

/** Standard normal cumulative distribution Φ(z). */
export function standardNormalCdf(z) {
  if (!Number.isFinite(z)) return NaN;
  return 0.5 * (1 + erf(z / Math.SQRT2));
}

export function gestationalAgeToDays(weeks, days) {
  if (!Number.isInteger(weeks) || !Number.isInteger(days)) return null;
  if (weeks < 0 || days < 0 || days > 6) return null;
  return weeks * 7 + days;
}

export function isSupportedVeryPretermGestationalAge(weeks, days) {
  const gestDays = gestationalAgeToDays(weeks, days);
  if (gestDays == null) return false;
  return gestDays >= IG_VP_MIN_GEST_DAYS && gestDays <= IG_VP_MAX_GEST_DAYS;
}

/**
 * Published μ (log median kg) and σ for weight-for-GA at birth.
 * @param {number} gestDays completed gestational days (168–230)
 * @param {"Male"|"Female"} sex
 */
export function igVpnsLogMedianAndSigma(gestDays, sex) {
  if (sex !== "Male" && sex !== "Female") return null;
  if (!Number.isFinite(gestDays) || gestDays < IG_VP_MIN_GEST_DAYS || gestDays > IG_VP_MAX_GEST_DAYS) {
    return null;
  }
  const gaWeeks = gestDays / 7;
  const sexN = sex === "Male" ? 1 : 0;
  const mu =
    WFGA_MU_INTERCEPT + WFGA_MU_SQRT_WEEKS * Math.sqrt(gaWeeks) + WFGA_MU_SEX * sexN;
  const sigma = Math.sqrt(WFGA_SIGMA_SQ);
  return { mu, sigma, gaWeeks };
}

/** LMS form of the VPNS log-normal birthweight model (L = 0). */
export function igVpnsLms(gestDays, sex) {
  const ms = igVpnsLogMedianAndSigma(gestDays, sex);
  if (!ms) return null;
  return { L: 0, M: Math.exp(ms.mu), S: ms.sigma };
}

/**
 * Box-Cox LMS z-score; when L = 0 uses Z = ln(weightKg / M) / S.
 * @param {number} weightGrams
 */
export function zScoreFromLms(weightGrams, lms) {
  if (!lms || !Number.isFinite(weightGrams) || weightGrams <= 0) return NaN;
  const weightKg = weightGrams / 1000;
  const { L, M, S } = lms;
  if (!Number.isFinite(M) || M <= 0 || !Number.isFinite(S) || S <= 0) return NaN;
  if (L === 0) return Math.log(weightKg / M) / S;
  return (Math.pow(weightKg / M, L) - 1) / (L * S);
}

/** Old Form B auto-fill stored table brackets, not numeric centiles — safe to overwrite. */
export function isLegacyBracketCentileFieldValue(value) {
  if (value == null || value === "") return false;
  const s = String(value).trim();
  if (s === "<3rd centile") return true;
  if (/th(\s|–|-)/i.test(s) || /^>\d/.test(s)) return true;
  if (/^\d+$/.test(s) && [3, 5, 10, 50, 90, 95, 97].includes(Number(s))) return true;
  return false;
}

export function classifyBirthWeightCentile(centile) {
  if (!Number.isFinite(centile)) return "";
  if (centile < 10) return "SGA";
  if (centile > 90) return "LGA";
  return "AGA";
}

/**
 * @param {{
 *   weightGrams: number,
 *   weeks: number,
 *   days: number,
 *   sex: "Male"|"Female",
 * }} input
 * @returns {null | {
 *   weightGrams: number,
 *   sex: string,
 *   weeks: number,
 *   days: number,
 *   gestDays: number,
 *   gestationalAgeLabel: string,
 *   zScore: number,
 *   centile: number,
 *   centileFormatted: string,
 *   classification: string,
 *   lms: { L: number, M: number, S: number },
 * }}
 */
export function calculateVeryPretermBirthWeightCentile({ weightGrams, weeks, days, sex }) {
  if (sex !== "Male" && sex !== "Female") return null;
  if (!Number.isFinite(weightGrams) || weightGrams <= 0) return null;
  const gestDays = gestationalAgeToDays(weeks, days);
  if (gestDays == null || gestDays < IG_VP_MIN_GEST_DAYS || gestDays > IG_VP_MAX_GEST_DAYS) {
    return null;
  }
  const lms = igVpnsLms(gestDays, sex);
  if (!lms) return null;
  const zScore = zScoreFromLms(weightGrams, lms);
  if (!Number.isFinite(zScore)) return null;
  const centile = standardNormalCdf(zScore) * 100;
  const centileFormatted = centile.toFixed(2);
  return {
    weightGrams,
    sex,
    weeks,
    days,
    gestDays,
    gestationalAgeLabel: `${weeks}+${days}`,
    zScore,
    centile,
    centileFormatted,
    classification: classifyBirthWeightCentile(centile),
    lms,
  };
}