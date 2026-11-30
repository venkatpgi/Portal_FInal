/** Consented pathway: Forms B + C for all randomisation outcomes except GA ≥32. */

export const GA_GE_32_REASON = "GA ≥ 32 weeks";

export function isGaGe32Excluded(birthLike) {
  if (!birthLike) return false;
  const rand = birthLike.randomised;
  if (rand === true || rand === "Yes") return false;
  const reason = String(
    birthLike.enrollment_reason_not_randomized || "",
  ).trim();
  return reason === GA_GE_32_REASON;
}

export function maternalFormCRequired(birthLike) {
  return !isGaGe32Excluded(birthLike);
}

export function lockEnrollmentGaGe32() {
  localStorage.setItem("enrollment_locked", "true");
  localStorage.setItem("enrollment_lock_reason", "ga_ge_32");
  window.dispatchEvent(new Event("storage"));
}

export function clearEnrollmentGaGe32Lock() {
  if (localStorage.getItem("enrollment_lock_reason") !== "ga_ge_32") return;
  localStorage.removeItem("enrollment_locked");
  localStorage.removeItem("enrollment_lock_reason");
  window.dispatchEvent(new Event("storage"));
}