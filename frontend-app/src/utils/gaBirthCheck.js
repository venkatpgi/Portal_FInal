// Gestation at birth lower than at the Gestation Log check (PI 2026-12-10); the
// same rule as backend/ga_birth_check.py. A baby cannot be younger at birth
// than at the check. Only a warning: the save is never refused. The expected
// gestation (check + days since) is still worked out, to suggest a value.
import { normalizeCr } from "./maternalUid";

const MAX_PREGNANCY_DAYS = 44 * 7 + 6;
const DAY_MS = 24 * 60 * 60 * 1000;

function dayNo(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? Date.UTC(Number(m[1]), Number(m[2]) - 1, Number(m[3])) / DAY_MS : null;
}

function gaDays(weeks, days) {
  if (weeks === "" || weeks == null || Number.isNaN(Number(weeks))) return null;
  return Number(weeks) * 7 + Number(days || 0);
}

export const fmtGa = (d) => (d == null ? "-" : `${Math.floor(d / 7)}w ${d % 7}d`);

function dmy(iso) {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso || ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "-";
}

/** The Gestation Log entry predicting this birth's gestation, or null. */
export function expectedFromLog(entries, { site, motherUid, dateOfBirth, gaCheckId = null }) {
  const dob = dayNo(dateOfBirth);
  if (dob == null) return null;
  const predict = (e) => {
    const check = dayNo(e.check_date);
    const ga0 = gaDays(e.gestation_weeks, e.gestation_days);
    if (!e || e.found_iufd || check == null || ga0 == null || check > dob) return null;
    const expected = ga0 + (dob - check);
    if (expected > MAX_PREGNANCY_DAYS) return null;
    return { entry: e.id, checkDate: e.check_date, checkGaDays: ga0, expectedDays: expected, gap: dob - check };
  };
  const list = entries || [];
  if (gaCheckId != null) {
    const linked = list.find((e) => e.id === gaCheckId);
    return linked ? predict(linked) : null;
  }
  const cr = normalizeCr(motherUid);
  if (!cr) return null;
  const found = list
    .filter((e) => e.site_name === site && normalizeCr(e.mother_uid) === cr)
    .map(predict)
    .filter(Boolean);
  if (!found.length) return null;
  return found.reduce((a, b) => (dayNo(b.checkDate) > dayNo(a.checkDate)
    || (dayNo(b.checkDate) === dayNo(a.checkDate) && b.entry > a.entry) ? b : a));
}

/** Prediction plus birthDays and message when the gestation is lower than at the check; else null. */
export function gaMismatch(entries, { site, motherUid, dateOfBirth, weeks, days, gaCheckId = null }) {
  const birth = gaDays(weeks, days);
  if (birth == null) return null;
  const p = expectedFromLog(entries, { site, motherUid, dateOfBirth, gaCheckId });
  // checked on the day of birth: not flagged (PI 2026-12-11)
  if (!p || birth >= p.checkGaDays || p.gap === 0) return null;
  return {
    ...p,
    birthDays: birth,
    message: `Gestation at birth ${fmtGa(birth)} is lower than at gestation log entry #${p.entry}: `
      + `${fmtGa(p.checkGaDays)} on ${dmy(p.checkDate)}. A baby cannot be younger at birth than at the check `
      + `(${p.gap} day${p.gap === 1 ? "" : "s"} later: ${fmtGa(p.expectedDays)}).`,
  };
}
