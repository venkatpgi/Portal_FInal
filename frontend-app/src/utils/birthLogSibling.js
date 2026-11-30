/** Maternal fields copied for twin/triplet/quadruplet siblings (Log of All Births). */

import { normalizeCr } from "./maternalUid";
import { toPersonNameCase } from "./personName";

/** Shared across one delivery — not per-baby weight/resuscitation/reasons. */
export function maternalFieldsFromBirthEntry(entry) {
  if (!entry) return null;
  return {
    mother_uid: entry.mother_uid || "",
    mother_name: toPersonNameCase(entry.mother_name || ""),
    husband_name: toPersonNameCase(entry.husband_name || ""),
    date_of_birth: entry.date_of_birth || "",
    time_of_birth: entry.time_of_birth || "",
    gestation_weeks: entry.gestation_weeks ?? "",
    gestation_days: entry.gestation_days ?? "",
    mode_of_delivery: entry.mode_of_delivery || "",
  };
}

export function maternalFieldsFromBirthForm(form) {
  if (!form) return null;
  return {
    mother_uid: form.mother_uid || "",
    mother_name: toPersonNameCase(form.mother_name || ""),
    husband_name: toPersonNameCase(form.husband_name || ""),
    date_of_birth: form.date_of_birth || "",
    time_of_birth: form.time_of_birth || "",
    gestation_weeks: form.gestation_weeks ?? "",
    gestation_days: form.gestation_days ?? "",
    mode_of_delivery: form.mode_of_delivery || "",
  };
}

/**
 * Find an earlier sibling row to copy maternal details from when logging
 * the 2nd+ baby of a multiple birth.
 */
export function findBirthLogMaternalTemplate(entries, {
  site,
  motherUid,
  dateOfBirth,
  multipleBirthCount,
  birthOrder,
  excludeId = null,
  fallbackEntry = null,
}) {
  if (birthOrder <= 1 || multipleBirthCount <= 1) return null;

  const cr = normalizeCr(motherUid);
  const dob = dateOfBirth || "";

  let candidates = (entries || []).filter((e) => {
    if (e.id === excludeId) return false;
    if (site && e.site_name !== site) return false;
    if ((e.multiple_birth_count ?? 1) !== multipleBirthCount) return false;
    const ecr = normalizeCr(e.mother_uid);
    const edob = e.date_of_birth || "";
    if (cr && dob) return ecr === cr && edob === dob;
    if (cr) return ecr === cr;
    if (dob) return edob === dob;
    return false;
  });

  if (!candidates.length && fallbackEntry) {
    candidates = [fallbackEntry];
  }
  if (!candidates.length) return null;

  const earlier = candidates
    .filter((e) => (e.birth_order ?? 1) < birthOrder)
    .sort((a, b) => (a.birth_order ?? 1) - (b.birth_order ?? 1));
  if (earlier.length) return earlier[0];

  const first = candidates.find((e) => (e.birth_order ?? 1) === 1);
  if (first) return first;

  return candidates.sort((a, b) => (a.birth_order ?? 1) - (b.birth_order ?? 1))[0];
}

export function applyMaternalTemplateToForm(form, templateEntry) {
  const fields = maternalFieldsFromBirthEntry(templateEntry);
  if (!fields) return form;
  return { ...form, ...fields };
}