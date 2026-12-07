// Form I sub-answers only stand while the answer above them shows them
// (audit 2026-12-07). The page hides a sub-answer when its parent changes,
// but kept it in the form, so "Death by 36 wk" set back to No still saved
// its cause, date and time. Blank the hidden ones before saving.

const DEATH = (p, age) => [`${p}_cause`, `${p}_date`, `${p}_time`, `${p}_age_${age}`];

// [field or test, sub-answers]
const RULES = [
  ["culture_positive_sepsis", ["culture_positive_body_fluid"]],
  ["mortality_7_days", DEATH("mortality_7d", "hrs")],
  ["mortality_28_days", DEATH("mortality_28d", "days")],
  ["mortality_in_hospital", DEATH("mortality_hospital", "days")],
  ["mortality_after_discharge", DEATH("mortality_after_discharge", "days")],
  ["sepsis_overall", ["sepsis_overall_episodes"]],
  [(f) => !!f.bpd36_jensen_grade, ["bpd36_jensen_date"]],
  [(f) => !!f.bpd36_nichd_grade, ["bpd36_nichd_date"]],
  ["rop44_assessed", ["rop44_treated", "rop44_date"]],
];
[36, 40, 44].forEach((w) => {
  RULES.push(
    [`death${w}`, DEATH(`death${w}`, "days")],
    [`nec${w}_stage`, [`nec${w}_surgery`, `nec${w}_date`]],
    [`ivh${w}_grade3`, [`ivh${w}_date`]],
    [`cpvl${w}_grade2`, [`cpvl${w}_date`]],
    [(f) => f[`encounter${w}_method`] === "Telephonic", [`encounter${w}_other`, `encounter${w}_other_text`]],
    [(f) => f[`encounter${w}_method`] === "Telephonic" && f[`encounter${w}_other`] === "Others",
      [`encounter${w}_other_text`]],
  );
  if (w !== 44) RULES.push([`rop${w}`, [`rop${w}_treated`, `rop${w}_date`]]);
});

/** formData (Yes/No strings) -> the field names whose answer is hidden now. */
export function hiddenFormIFields(formData) {
  const f = formData || {};
  const hidden = new Set();
  RULES.forEach(([when, subs]) => {
    const shown = typeof when === "function" ? when(f) : f[when] === "Yes";
    if (!shown) subs.forEach((s) => hidden.add(s));
  });
  return hidden;
}

/** The payload with every hidden sub-answer sent as null. */
export function withoutHiddenFormIAnswers(payload, formData) {
  const out = { ...payload };
  hiddenFormIFields(formData).forEach((k) => {
    if (k in out) out[k] = null;
  });
  return out;
}
