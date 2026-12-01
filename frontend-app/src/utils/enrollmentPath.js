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

/** Trial pathway caps — must match Sidebar.jsx lock sets. */
export const NO_PPV_PATH_FORMS = new Set(["form_a", "form_b", "form_c"]);
export const GA_GE_32_PATH_FORMS = new Set(["form_a", "form_b"]);
export const RESUS_FAILURE_PATH_FORMS = new Set([
  "form_a", "form_b", "form_c", "form_h", "form_h12", "form_i",
]);
export const RANDOMISED_IN_ERROR_PATH_FORMS = new Set(["form_a", "form_b"]);

/** @returns {Set<string>|null} allowed form ids, or null = full follow-up */
export function pathwayAllowedForms(enrollStatus) {
  if (!enrollStatus) return null;
  if (enrollStatus.no_ppv) return NO_PPV_PATH_FORMS;
  if (enrollStatus.ga_ge_32_exclusion) return GA_GE_32_PATH_FORMS;
  if (enrollStatus.resus_failure) return RESUS_FAILURE_PATH_FORMS;
  if (enrollStatus.randomised_in_error) return RANDOMISED_IN_ERROR_PATH_FORMS;
  return null;
}

export function filterFormsForPathway(formIds, enrollStatus) {
  const allowed = pathwayAllowedForms(enrollStatus);
  if (!allowed) return formIds;
  return formIds.filter((f) => allowed.has(f));
}

export function isFormOnPathway(formId, enrollStatus) {
  const allowed = pathwayAllowedForms(enrollStatus);
  if (!allowed) return true;
  return allowed.has(formId);
}