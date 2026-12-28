/**
 * Hand-written question lists for forms whose screens build their questions
 * at run time (scan tables, eye summaries, finding blocks, daily sheets), so
 * the generated lists in formPdfSchemas.js cannot read them.
 *
 * A list here replaces the generated one for that form. Row shapes:
 *   ["s", title]                          section heading
 *   ["f", name, label, options?, unit?]   one question
 *   ["g", name, caption, columns, opts?]  a table of entries (one per row),
 *        columns: [{ k, h, unit? }]; opts.auto adds columns for keys the
 *        list does not name, opts.hide drops keys from that.
 * derive(data, ctx) returns the answers to print (computed values added);
 * skip lists saved keys that are bookkeeping, not answers.
 *
 * rows may also be a function of the generated list, to patch it.
 */

import { formatCaffeineMgPerKg } from "../utils/caffeineDose";
import { resolveConsentSignatureFromRecord, resolvePiSignatureFromRecord } from "../utils/consentSignature";
import { PRIMARY_MOBILE_LABEL, SECONDARY_MOBILE_LABEL } from "../utils/mobileNumbers";
import { eddFromLmp } from "../utils/datetime";

const YN = ["Yes", "No"];
const GRADES_F = ["None", "I", "II", "III", "IV"];
const GRADES_K = ["None", "Grade I", "Grade II", "Grade III", "Grade IV"];
const STAGES = ["None", "1", "2", "3", "4A", "4B", "5"];
const ZONES = ["I", "II", "III"];
const COMPLETION = [
  ["s", "Form completion"],
  ["f", "completed_by", "Completed by"],
  ["f", "designation", "Designation"],
  ["f", "hospital", "Hospital"],
  ["f", "completion_date", "Date"],
];

/* ── shared helpers ───────────────────────────────────────────── */

const DAY = 86400000;
const asDate = (s) => {
  const m = String(s || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3]) : null;
};

/** Day of life, counting the day of birth as day 1 (as the screens do). */
export function dayOfLife(dateStr, dobStr) {
  const a = asDate(dateStr);
  const b = asDate(dobStr);
  if (a === null || b === null) return null;
  return Math.floor((a - b) / DAY) + 1;
}

/** Gestation at birth plus age: "31+2 weeks". */
export function pmaText(gaWeeks, gaDays, dol) {
  if (gaWeeks === null || gaWeeks === undefined || gaWeeks === "" || dol === null || dol === undefined) return "";
  const total = Number(gaWeeks) * 7 + Number(gaDays || 0) + (dol - 1);
  return `${Math.floor(total / 7)}+${total % 7} weeks`;
}

const weeksDays = (w, d) => (w === null || w === undefined || w === "" ? "" : `${w}+${d ?? 0} weeks`);

/* Gestation the screens use: Form D's New Ballard score when it differs from
   Form B by more than two weeks, else Form B's randomisation or screening
   gestation (utils/gestation.js resolveEffectiveGestation). */
export function gestationOf(birth = {}, formD = null) {
  const hasRand = birth?.gestation_rand_weeks != null && birth.gestation_rand_weeks !== "";
  const scrW = birth?.original_gestation_weeks != null ? birth.original_gestation_weeks : birth?.gestation_weeks;
  const scrD = birth?.original_gestation_weeks != null ? birth.original_gestation_days : birth?.gestation_days;
  const w = hasRand ? birth.gestation_rand_weeks : scrW;
  const d = hasRand ? birth.gestation_rand_days : scrD;
  if (formD?.ga_method === "NBS" && formD.gestation_weeks != null) {
    const nbs = formD.gestation_weeks * 7 + (formD.gestation_days || 0);
    const base = w != null ? w * 7 + (d || 0) : null;
    if (base === null || Math.abs(nbs - base) > 14) return { weeks: formD.gestation_weeks, days: formD.gestation_days || 0 };
  }
  return { weeks: w ?? null, days: d ?? 0 };
}

/* ── Form F: cranial ultrasound ───────────────────────────────── */

const gradeRank = (g) => Math.max(0, GRADES_F.indexOf(String(g || "None")));

function deriveFormF(data, ctx = {}) {
  const birth = ctx.birth || {};
  const dob = birth.date_of_birth || birth.dob || data.dob || "";
  const ga = gestationOf(birth, ctx.formD);
  const scans = (Array.isArray(data.scan_entries) ? data.scan_entries : [])
    .filter((s) => s && (s.scanDate || s.ivhGradeRight || s.ivhGradeLeft || s.cpvlGradeRight || s.cpvlGradeLeft || s.findings))
    .slice()
    .sort((a, b) => String(a.scanDate || "").localeCompare(String(b.scanDate || "")))
    .map((s, i) => {
      const dol = dayOfLife(s.scanDate, dob) ?? (s.dol != null && s.dol !== "" ? Number(s.dol) : null);
      return { ...s, scanNumber: s.scanNumber || i + 1, _dol: dol ? `Day ${dol}` : "", _pma: pmaText(ga.weeks, ga.days, dol) };
    });
  const out = { ...data, scan_entries: scans };
  const max = (field, prefix) => {
    let best = null;
    for (const s of scans) if (!best || gradeRank(s[field]) > gradeRank(best[field])) best = s;
    if (!best) return;
    out[prefix] = best[field] || "None";
    if (gradeRank(best[field]) > 0) {
      out[`${prefix}_date`] = best.scanDate || "";
      out[`${prefix}_dol`] = best._dol;
      out[`${prefix}_pma`] = best._pma;
    }
  };
  max("ivhGradeRight", "max_ivh_right");
  max("ivhGradeLeft", "max_ivh_left");
  max("cpvlGradeRight", "max_cpvl_right");
  max("cpvlGradeLeft", "max_cpvl_left");
  return out;
}

const maxRows = (n, field, what) => [
  ["f", field, `${n}. ${what}`, GRADES_F],
  ["f", `${field}_date`, `${n} (a) Date`],
  ["f", `${field}_dol`, `${n} (b) Day of life`],
  ["f", `${field}_pma`, `${n} (c) Postmenstrual age`],
];

const FORM_F_FINDINGS = [
  ["ventriculomegaly", "Ventriculomegaly"], ["subependymal_cyst", "Subependymal cyst"],
  ["choroid_plexus_cyst", "Choroid plexus cyst"], ["cerebellar_hemorrhage", "Cerebellar hemorrhage"],
  ["subdural_hemorrhage", "Subdural hemorrhage"], ["other_finding", "Other finding"],
];
const FORM_F = {
  derive: (data, ctx) => {
    const d = deriveFormF(data, ctx);
    const seen = FORM_F_FINDINGS.some(([k]) => d[k] !== undefined && d[k] !== null && d[k] !== "");
    const ticked = FORM_F_FINDINGS.filter(([k]) => d[k] === true || d[k] === "Yes").map(([, l]) => l);
    return { ...d, other_findings: ticked.length ? ticked : seen ? "None" : "" };
  },
  skip: ["schedule_key", "dob", ...FORM_F_FINDINGS.map(([k]) => k)],
  rows: [
    ["s", "F1. Ultrasound screening record"],
    ["g", "scan_entries", "", [
      { k: "scanNumber", h: "Scan" },
      { k: "scanDate", h: "Date" },
      { k: "_dol", h: "Day of life" },
      { k: "_pma", h: "Postmenstrual age" },
      { k: "ivhGradeRight", h: "IVH grade, right" },
      { k: "ivhGradeLeft", h: "IVH grade, left" },
      { k: "cpvlGradeRight", h: "cPVL grade, right" },
      { k: "cpvlGradeLeft", h: "cPVL grade, left" },
      { k: "sonographer", h: "Sonographer" },
      { k: "findings", h: "Findings" },
    ]],
    ["s", "F2. Detailed findings and summary"],
    ...maxRows(1, "max_ivh_right", "Maximum IVH grade, right"),
    ...maxRows(2, "max_ivh_left", "Maximum IVH grade, left"),
    ...maxRows(3, "max_cpvl_right", "Maximum cPVL grade, right"),
    ...maxRows(4, "max_cpvl_left", "Maximum cPVL grade, left"),
    ["s", "Post-hemorrhagic complications"],
    ["f", "phvd", "5. Post-hemorrhagic ventricular dilatation (PHVD)", YN],
    ["f", "phvd_diagnosis_date", "5 (a) Date of diagnosis"],
    ["f", "vp_shunt", "6. Ventriculoperitoneal shunt or reservoir required", YN],
    ["f", "vp_shunt_insertion_date", "6 (a) Date of insertion"],
    ["s", "Other ultrasound findings"],
    ["f", "other_findings", "7. Other ultrasound findings"], // ticked boxes, as on the screen
    ["f", "other_finding_text", "7 (a) Describe the other finding"],
    ["s", "8. Brain injury for composite outcome"],
    ["f", "brain_injury_composite", "8. Brain injury for composite outcome", YN],
    ...COMPLETION,
  ],
};

/* ── Form G: retinopathy of prematurity ───────────────────────── */

const TREATMENT_TYPES = [
  { value: "Laser", label: "Laser photocoagulation" },
  { value: "Anti-VEGF", label: "Anti-VEGF" },
  { value: "Vitrectomy", label: "Vitrectomy" },
  { value: "Combination", label: "Combination" },
];

const eyeRows = (o, sfx, treatDate, treatPma) => [
  ["f", `worst_stage${sfx}`, `${o + 1}. Maximum ROP stage`, STAGES],
  ["f", `plus_disease${sfx}`, `${o + 2}. Plus disease`, YN],
  ["f", `a_rop${sfx}`, `${o + 3}. Aggressive ROP (A-ROP)`, YN],
  ["f", `worst_zone${sfx}`, `${o + 4}. Maximum zone`, ZONES],
  ["f", `treatment_required${sfx}`, `${o + 5}. Treatment required`, YN],
  ["f", treatDate, `${o + 6}. Treatment date`],
  ["f", treatPma, `${o + 7}. Postmenstrual age at treatment`],
  ["f", `treatment_type${sfx}`, `${o + 8}. Treatment type`, TREATMENT_TYPES],
  ["f", `anti_vegf_agent${sfx}`, `${o + 8} (a) Anti-VEGF agent`],
];

const FORM_G = {
  skip: ["signature", "risk_factors", "dob", "gestation_weeks", "birth_weight"],
  rows: [
    ["s", "G1. ROP screening record"],
    ["g", "screenings", "", [
      { k: "screening_no", h: "No." },
      { k: "date", h: "Date" },
      { k: "dol", h: "Day of life" },
      { k: "pma", h: "Postmenstrual age" },
      { k: "method", h: "Method" },
      { k: "re_stage", h: "Right eye stage" },
      { k: "re_zone", h: "Right eye zone" },
      { k: "le_stage", h: "Left eye stage" },
      { k: "le_zone", h: "Left eye zone" },
      { k: "plus_status", h: "Plus or A-ROP" },
      { k: "next_review", h: "Next review" },
      { k: "signature", h: "Name" },
    ]],
    ["s", "G2. Treatment and outcome summary: right eye"],
    ...eyeRows(0, "", "treatment_re_date", "pma_at_treatment_re"),
    ["s", "G2. Treatment and outcome summary: left eye"],
    ...eyeRows(8, "_le", "treatment_le_date", "pma_at_treatment_le"),
    ["s", "Outcome"],
    ["f", "outcome", "17. Outcome", ["Regressed", "Regressing", "Progressed", "Retinal detachment", "Other"]],
    ["f", "outcome_other_text", "17 (a) Specify the outcome"],
    ["f", "rop_treatment_composite", "18. ROP requiring treatment (composite outcome)", YN],
    ["f", "final_screening_date", "19. Final screening date"],
    ["f", "pma_discharge", "20. Postmenstrual age at discharge from screening"],
    ...COMPLETION,
  ],
};

/* ── Form J: oxygen (FiO2 area under the curve) ───────────────── */

const num = (v) => (v === null || v === undefined || v === "" || Number.isNaN(Number(v)) ? null : Number(v));
const round = (v, n = 2) => (v === null ? "" : String(Math.round(v * 10 ** n) / 10 ** n));

function deriveFio2(data) {
  const logs = (Array.isArray(data.fio2_logs) ? data.fio2_logs : [])
    .map((l) => {
      const entries = (l.entries || []).filter((e) => num(e.fio2) !== null && num(e.dur) !== null);
      if (!entries.length) return null;
      const late = String(l.block || "").startsWith("12");
      const hours = entries.reduce((s, e) => s + num(e.dur), 0);
      const auc = entries.reduce((s, e) => s + (num(e.fio2) / 100) * num(e.dur), 0);
      return {
        day: l.day,
        window: late ? "Hours 13 to 24" : "Hours 1 to 12",
        start_time: l.start_time || "",
        readings: entries.map((e) => `${num(e.fio2)}% for ${num(e.dur)} ${num(e.dur) === 1 ? "hour" : "hours"}`).join("; "),
        hours: round(hours),
        auc: round(auc, 3),
        _sort: Number(l.day || 0) * 2 + (late ? 1 : 0),
      };
    })
    .filter(Boolean)
    .sort((a, b) => a._sort - b._sort);
  return { ...data, fio2_logs: logs };
}

const FIO2_AUC = {
  derive: deriveFio2,
  rows: [
    ["s", "Daily oxygen log"],
    ["g", "fio2_logs", "", [
      { k: "day", h: "Day of life" },
      { k: "window", h: "Window" },
      { k: "start_time", h: "Start time" },
      { k: "readings", h: "FiO2 and duration" },
      { k: "hours", h: "Hours logged" },
      { k: "auc", h: "Window AUC" },
    ]],
    ["s", "Oxygen related outcomes"],
    ["f", "total_auc", "Total FiO2 area under the curve"],
    ["f", "mean_daily_fio2", "Mean daily FiO2", null, "%"],
    ["f", "excess_o2_auc", "Excess oxygen area under the curve"],
  ],
};

/* ── Form K: external hospital outcomes ───────────────────────── */

const eyeK = (side, letters) => [
  ["f", `rop_${side}`, `7 (${letters[0]}) ROP stage, ${side} eye`, STAGES],
  ["f", `plus_${side}`, `7 (${letters[1]}) Plus disease, ${side} eye`, YN],
  ["f", `arop_${side}`, `7 (${letters[2]}) Aggressive ROP, ${side} eye`, YN],
  ["f", `zone_${side}`, `7 (${letters[3]}) Zone, ${side} eye`, ["Zone I", "Zone II", "Zone III"]],
  ["f", `treat_${side}`, `7 (${letters[4]}) Treatment given, ${side} eye`, YN],
  ["f", `treat_date_${side}`, `7 (${letters[5]}) Treatment date, ${side} eye`],
];

const FORM_K_EXTERNAL = {
  rows: [
    ["s", "Study outcomes assessment at the external hospital"],
    ["f", "mother_name", "1. Mother's name"],
    ["f", "dob", "2. Baby's date of birth"],
    ["f", "assessment_weeks", "Assessment at (weeks of postmenstrual age)", null, "weeks"],
    ["s", "3. Death"],
    ["f", "death", "3. Death", YN],
    ["f", "death_cause", "3 (a) Cause of death"],
    ["f", "death_date", "3 (b) Date of death"],
    ["f", "death_time", "3 (c) Time of death"],
    ["f", "death_age_days", "3 (d) Age at death", null, "days"],
    ["s", "4. Respiratory support"],
    ["f", "resp_support", "4. On respiratory support at 36 weeks postmenstrual age", YN],
    ["f", "resp_support_date", "4 (a) Date"],
    ["f", "resp_mode", "4 (b) Mode", [
      { value: "nasal_cannula", label: "Nasal cannula" },
      { value: "cpap_nippv", label: "CPAP or NIPPV" },
      { value: "imv", label: "Invasive mechanical ventilation" },
    ]],
    ["f", "flow_rate", "4 (c) Flow rate", null, "L/min"],
    ["f", "fio2", "4 (d) FiO2", null, "%"],
    ["f", "radiographic_lung", "4 (e) Radiographic parenchymal lung disease", YN],
    ["s", "5. Necrotising enterocolitis"],
    ["f", "nec", "5. Necrotising enterocolitis (NEC)", YN],
    ["f", "nec_stage", "5 (a) Stage", ["IA", "IB", "IIA", "IIB", "IIIA", "IIIB"]],
    ["f", "nec_date", "5 (b) Date"],
    ["f", "nec_surgery", "5 (c) Surgery", YN],
    ["s", "6. Brain injury"],
    ["f", "ivh_right", "6 (a) IVH grade, right", GRADES_K],
    ["f", "ivh_right_date", "6 (b) Date"],
    ["f", "cpvl_right", "6 (c) cPVL grade, right", GRADES_K],
    ["f", "cpvl_right_date", "6 (d) Date"],
    ["f", "ivh_left", "6 (e) IVH grade, left", GRADES_K],
    ["f", "ivh_left_date", "6 (f) Date"],
    ["f", "cpvl_left", "6 (g) cPVL grade, left", GRADES_K],
    ["f", "cpvl_left_date", "6 (h) Date"],
    ["s", "7. Retinopathy of prematurity"],
    ...eyeK("right", "abcdef"),
    ...eyeK("left", "ghijkl"),
    ["s", "8. Sepsis"],
    ["f", "sepsis", "8. Sepsis", YN],
    ["f", "sepsis_episodes", "8 (a) Number of episodes"],
    ["s", "9. MRI"],
    ["f", "mri_done", "9. MRI done", YN],
    ...COMPLETION,
  ],
};

/* ── Form L: MRI brain ────────────────────────────────────────── */

const FINDINGS = [
  ["bg_thalamus", 12, "Basal ganglia and thalamus", [["type", "Type", ["T1 hyper", "T2 hyper", "DWI restriction"]], ["site", "Site", ["Caudate", "Putamen", "GP", "Thalamus"]]]],
  ["plic", 13, "Posterior limb of the internal capsule (PLIC)", [["type", "If yes", ["T2 hyperintensity", "Signal reversal"]]]],
  ["white_matter", 14, "White matter", [["type", "Type", ["Hyperintensity", "Volume loss"]], ["location", "Location", ["Periventricular", "Deep WM"]]]],
  ["corpus_callosum", 15, "Corpus callosum", [["type", "If yes", ["Thinning", "Signal abnormality"]]]],
  ["cerebellum", 16, "Cerebellum", [["type", "If yes", ["Signal changes", "Atrophy"]]]],
  ["atrophy", 17, "Atrophy", [["type", "Type", ["Cortical", "Sulcal widening", "Ventriculomegaly"]]]],
];

function deriveMri(data) {
  const out = { ...data };
  out._gestation = weeksDays(data.gestation_weeks, data.gestation_days);
  out._pma = weeksDays(data.pma_weeks, data.pma_days);
  for (const [k] of FINDINGS) {
    const f = data[k];
    if (!f || typeof f !== "object") continue;
    out[`${k}__present`] = f.present;
    for (const part of ["type", "site", "location", "details"]) out[`${k}__${part}`] = f[part];
  }
  const h = data.hemorrhage_swi;
  if (h && typeof h === "object") {
    out.hemorrhage_swi__present = h.present;
    out.hemorrhage_swi__location = h.location;
    out.hemorrhage_swi__details = h.details;
  }
  return out;
}

const FORM_L_MRI = {
  derive: deriveMri,
  skip: ["gestation_weeks", "gestation_days", "pma_weeks", "pma_days", "hemorrhage_swi", ...FINDINGS.map((f) => f[0])],
  rows: [
    ["s", "MRI brain assessment"],
    ["f", "selected_for_mri", "1. Selected for the MRI subset", YN],
    ["s", "K.1 Identification"],
    ["f", "enrollment_id", "2. Enrollment ID"],
    ["f", "dob", "3. Date of birth"],
    ["f", "_gestation", "4. Gestation at birth"],
    ["f", "mri_date", "5. Date of MRI"],
    ["f", "_pma", "6. Postmenstrual age at MRI"],
    ["s", "K.2 MRI details"],
    ["f", "scanner", "7. Scanner", ["3T Philips", "Equivalent 3T"]],
    ["f", "sedation", "8. Sedation", YN],
    ["f", "sedation_agent", "9. If yes, agent"],
    ["f", "sequences", "10. Sequences", ["DWI", "3D T1", "T2", "SWI", "DTI"]],
    ["s", "K.3 MRI findings"],
    ["f", "myelination", "11. Myelination", ["Appropriate for age", "Delayed"]],
    ...FINDINGS.flatMap(([k, n, title, parts]) => [
      ["f", `${k}__present`, `${n}. ${title}`, YN],
      ...parts.map(([p, label, opts], i) => ["f", `${k}__${p}`, `${n} (${"ab"[i]}) ${label}`, opts]),
      ["f", `${k}__details`, `${n}. Details`],
    ]),
    ["f", "hemorrhage_swi__present", "26. Hemorrhagic changes (SWI)", YN],
    ["f", "hemorrhage_swi__location", "27. Location"],
    ["f", "hemorrhage_swi__details", "27. Details"],
    ["s", "K.4 Overall MRI"],
    ["f", "overall_mri", "28. Overall MRI", ["Normal", "Abnormal"]],
    ["f", "mri_summary", "28 (a) Summary"],
    ["f", "radiologist_name", "28 (b) Site radiologist"],
    ["f", "radiologist_date", "28 (c) Date"],
    ...COMPLETION,
  ],
};

/* ── Form M: blender ──────────────────────────────────────────── */

function deriveBlender(data) {
  const out = { ...data };
  out._gestation = weeksDays(data.gestation_weeks, data.gestation_days);
  out._pma = weeksDays(data.pma_weeks, data.pma_days);
  let mins = data.fio2_per_minute;
  if (typeof mins === "string") { try { mins = JSON.parse(mins); } catch { mins = []; } }
  if (Array.isArray(mins) && mins.some((v) => v !== null && v !== "")) {
    const row = {};
    mins.slice(0, 11).forEach((v, i) => { row[`m${i}`] = v; });
    out.fio2_per_minute = [row];
  } else {
    out.fio2_per_minute = [];
  }
  return out;
}

const FORM_M_BLENDER = {
  derive: deriveBlender,
  skip: ["gestation_weeks", "gestation_days", "pma_weeks", "pma_days"],
  rows: [
    ["s", "Blender data"],
    ["f", "enrollment_id", "1. Enrollment ID"],
    ["f", "dob", "2. Date of birth"],
    ["f", "_gestation", "3. Gestation"],
    ["f", "_pma", "4. Postmenstrual age"],
    ["f", "mother_name", "5. Mother's name"],
    ["f", "baby_name", "6. Baby's name (if available)"],
    ["f", "initial_fio2", "7. Initial FiO2 of the trial gas", null, "%"],
    ["f", "exit_fio2", "8. FiO2 at exit from the trial gas", null, "%"],
    ["f", "max_fio2_first_hour", "9. Maximum FiO2 in the first hour", null, "%"],
    ["g", "fio2_per_minute", "10. FiO2 (%) at each minute, 0 to 10 minutes",
      Array.from({ length: 11 }, (_, i) => ({ k: `m${i}`, h: `${i} min` }))],
    ...COMPLETION,
  ],
};

/* ── Adverse events and serious adverse events lists ──────────── */

const ADVERSE_EVENTS = {
  rows: [
    ["s", "Adverse events"],
    ["f", "enrollment_id", "1. Enrollment ID"],
    ["f", "mother_name", "2. Mother's name"],
    ["f", "baby_uid", "3. Baby's UID"],
    ["f", "maternal_uid", "4. Maternal UID"],
    ["f", "has_adverse_event", "5. Any adverse event reported?", YN],
    ["g", "events", "Adverse events reported", [
      { k: "description", h: "Name of adverse event" },
      { k: "definition_no", h: "Definition number" },
      { k: "start_date", h: "Start date" },
      { k: "end_date", h: "End date" },
      { k: "ongoing", h: "Ongoing" },
      { k: "severity_desc", h: "Severity" },
      { k: "grade", h: "Grade (1 to 5)" },
      { k: "converted_to_sae", h: "Converted to serious adverse event" },
    ]],
    ["s", "Form completion"],
    ["f", "completed_by", "Name of the person filling this form"],
    ["f", "designation", "Designation"],
    ["f", "completion_date", "Date"],
  ],
};

const SAE_LIST = {
  rows: [
    ["s", "Serious adverse events"],
    ["g", "rows", "", [
      { k: "sae", h: "1. Serious adverse event" },
      { k: "definition_no", h: "2. Definition number" },
      { k: "start_date", h: "3. Start date" },
      { k: "notification_24h", h: "4. Date of 24-hour notification" },
      { k: "end_date", h: "5. End date" },
      { k: "ongoing", h: "Ongoing" },
      { k: "notify_initial", h: "6 (a) Initial" },
      { k: "notify_10d", h: "6 (b) 14 days" },
      { k: "notify_resolution", h: "6 (c) Resolution" },
    ]],
    ["s", "Form completion"],
    ["f", "completed_by", "Name of the person filling this form"],
    ["f", "designation", "Designation"],
    ["f", "completion_date", "Date"],
  ],
};

/* ── Helper 1: daily monitoring sheet ─────────────────────────── */

/* Blocks in the order of the sheet, with the columns its summary table shows
   (MinimalMonitoringLog.jsx BLOCK_META and BLOCK_FIELDS). */
export const DMS_BLOCKS = [
  ["cv_a", "5.1.A Blood pressure", [
    { k: "axillary_temp", h: "Skin or axillary temperature", unit: "°C" },
    { k: "sbp", h: "Systolic blood pressure", unit: "mm Hg" },
    { k: "dbp", h: "Diastolic blood pressure", unit: "mm Hg" },
    { k: "map_value", h: "Mean arterial pressure", unit: "mm Hg" },
  ]],
  ["cv_a_temp", "5.1.B Temperature", [{ k: "axillary_temp", h: "Skin or axillary temperature", unit: "°C" }]],
  ["cv_b", "5.1.C Fluid bolus", [{ k: "fluid_bolus_given", h: "Fluid bolus" }]],
  ["cv_c", "5.1.D Vasoactive drugs", [
    { k: "vasoactive_drugs", h: "Vasoactive drug" },
    { k: "vasoactive_dose", h: "Dose" },
    { k: "vasoactive_unit", h: "Unit" },
    { k: "stopped", h: "Stopped" },
  ]],
  ["cv_d", "5.1.E Medical treatment of PDA", [
    { k: "pda_agent", h: "Agent" },
    { k: "pda_dose", h: "Dose", unit: "mg/kg" },
    { k: "stopped", h: "Stopped" },
  ]],
  ["resp_a", "5.2.A Respiratory support", [
    { k: "time_range", h: "Time" },
    { k: "respiratory_modes", h: "Respiratory support" },
    { k: "max_map_cpap", h: "Maximum MAP or CPAP", unit: "cm H2O" },
    { k: "max_map_cpap_secondary", h: "Second MAP or CPAP", unit: "cm H2O" },
    { k: "max_fio2", h: "Maximum FiO2", unit: "%" },
  ]],
  ["resp_a_hourly", "5.2.A Hourly maximum FiO2", [{ k: "max_fio2", h: "Maximum FiO2", unit: "%" }]],
  ["resp_b", "5.2.B Blood gas", [
    { k: "ph", h: "pH" },
    { k: "pao2", h: "PaO2", unit: "mm Hg" },
    { k: "paco2", h: "PaCO2", unit: "mm Hg" },
  ]],
  ["resp_c", "5.2.C Apnoea and desaturation", [
    { k: "apnea_episodes", h: "Apnoea episodes" },
    { k: "desaturation_episodes", h: "Desaturation episodes" },
    { k: "severe_desaturation_episodes", h: "Severe desaturation episodes" },
  ]],
  ["resp_d", "5.2.D Postnatal steroids", [
    { k: "postnatal_steroids", h: "Steroid" },
    { k: "steroid_dose", h: "Dose", unit: "mg/kg" },
    { k: "steroid_other", h: "Other" },
    { k: "stopped", h: "Stopped" },
  ]],
  ["met_a", "5.3.A Glucose", [{ k: "glucose", h: "Glucose", unit: "mg/dL" }]],
  ["met_b", "5.3.B Laboratory reports: ALP, total calcium, phosphorus", [
    { k: "alp", h: "Alkaline phosphatase", unit: "IU/L" },
    { k: "total_calcium", h: "Total calcium", unit: "mg/dL" },
    { k: "phosphorus", h: "Phosphorus", unit: "mg/dL" },
  ]],
  ["gi_a", "5.4.A Feed volume", [
    { k: "status", h: "Feeding" },
    { k: "milk_type", h: "Milk type" },
    { k: "cumulative_feed_volume", h: "Cumulative feed volume", unit: "ml" },
  ]],
  ["gi_b", "5.4.B Direct bilirubin", [{ k: "direct_bilirubin", h: "Direct bilirubin", unit: "mg/dL" }]],
  ["neuro_combined", "5.5 Neurological", [
    { k: "ventriculomegaly_severity", h: "Ventriculomegaly severity" },
    { k: "vi", h: "Ventricular index", unit: "mm" },
    { k: "ahw", h: "Anterior horn width", unit: "mm" },
    { k: "tod", h: "Thalamo-occipital distance", unit: "mm" },
    { k: "aca_ri", h: "ACA resistive index" },
    { k: "mca_ri", h: "MCA resistive index" },
  ]],
  ["neuro_a", "5.5 Ventriculomegaly", [
    { k: "ventriculomegaly_severity", h: "Severity" },
    { k: "vi", h: "Ventricular index", unit: "mm" },
    { k: "ahw", h: "Anterior horn width", unit: "mm" },
  ]],
  ["neuro_b", "5.5 Doppler", [
    { k: "tod", h: "Thalamo-occipital distance", unit: "mm" },
    { k: "aca_ri", h: "ACA resistive index" },
    { k: "mca_ri", h: "MCA resistive index" },
  ]],
  ["heme_a", "5.6.A Transfusion", [
    { k: "transfusion_products", h: "Products" },
    { k: "transfusion_count", h: "Number of transfusions" },
    { k: "prbc_volume", h: "Packed red cell volume", unit: "ml/kg" },
  ]],
  ["growth_a", "5.7.A Weight", [{ k: "weight", h: "Weight", unit: "g" }]],
];

/* Keys of a reading that are not answers. */
const DMS_HIDE = ["id", "uid", "time_range", "date", "time", "slot_time", "entry_id", "created_at", "updated_at", "saved_at", "saved_by", "source", "_time", "locked", "deleted"];

/* Day-summary columns the sheet fills from its own readings. */
const DMS_SUMMARY_KEYS = [
  "axillary_temp", "sbp", "dbp", "map_value", "fluid_bolus_given", "vasoactive_drugs", "vasoactive_dose",
  "vasoactive_unit", "pda_agent", "pda_dose", "respiratory_time", "respiratory_modes", "max_map_cpap",
  "max_map_cpap_secondary", "max_fio2", "ph", "pao2", "paco2", "apnea_episodes", "desaturation_episodes",
  "severe_desaturation_episodes", "postnatal_steroids", "steroid_dose", "steroid_other", "glucose", "alp",
  "total_calcium", "phosphorus", "cumulative_feed_volume", "direct_bilirubin", "imaging_date",
  "ventriculomegaly_severity", "vi", "ahw", "tod", "aca_ri", "mca_ri", "transfusion_products",
  "transfusion_count", "prbc_volume", "apnea_shift", "feed_shift",
];

const BLOCK_NAME = Object.fromEntries(DMS_BLOCKS.map(([k, t]) => [k, t]));
const DMS_LABEL = {
  ...Object.fromEntries(DMS_BLOCKS.flatMap(([, , cols]) => cols.map((c) => [c.k, c]))),
  respiratory_time: { h: "Respiratory support time" },
  imaging_date: { h: "Cranial ultrasound date" },
  apnea_shift: { h: "Apnoea shift" },
  feed_shift: { h: "Feed shift" },
};

export function parseDmsEntries(raw) {
  let v = raw;
  if (typeof v === "string") { try { v = JSON.parse(v); } catch { return {}; } }
  return v && typeof v === "object" && !Array.isArray(v) ? v : {};
}

function deriveDms(data) {
  const blocks = parseDmsEntries(data.entries_json);
  const out = { ...data };
  delete out.entries_json;
  let any = false;
  for (const [key, rows] of Object.entries(blocks)) {
    if (!Array.isArray(rows)) continue;
    const list = rows
      .filter((r) => r && typeof r === "object" && !r.deleted)
      .map((r) => ({ ...r, _time: r.time_range || r.slot_time || r.time || "" }))
      .sort((a, b) => String(a._time).localeCompare(String(b._time)));
    if (list.length) { out[`__block_${key}`] = list; any = true; }
  }
  // The day columns repeat the readings above, so they print only for
  // sheets saved before readings were kept one by one.
  if (any) for (const k of DMS_SUMMARY_KEYS) delete out[k];
  if (Array.isArray(out.not_required_blocks)) {
    out.not_required_blocks = out.not_required_blocks.map((b) => BLOCK_NAME[b] || b);
  }
  return out;
}

const MINIMAL_MONITORING = {
  derive: deriveDms,
  skip: ["record_date", "nicu_day", "shift", "deleted_entry_ids", "gi_feed_frequency_hours",
    "glucose_frequency_hours", "vitals_frequency_hours", "weight_frequency_hours"],
  rows: [
    ...DMS_BLOCKS.map(([key, title, cols]) => ["g", `__block_${key}`, title,
      [{ k: "_time", h: "Time" }, ...cols.filter((c) => c.k !== "time_range")],
      { auto: true, hide: DMS_HIDE }]),
    ["s", "Day summary"],
    ...DMS_SUMMARY_KEYS.map((k) => ["f", k, DMS_LABEL[k] ? DMS_LABEL[k].h : "", null, DMS_LABEL[k] && DMS_LABEL[k].unit]),
    ["f", "electrolyte_abnormality", "Electrolyte abnormality", YN],
    ["f", "electrolytes", "Electrolytes"],
    ["f", "hypo_hyper", "Low or high"],
    ["f", "symptomatic_status", "Symptomatic"],
    ["f", "symptomatic_detail", "Symptoms"],
    ["f", "not_required_blocks", "Sections marked not required today"],
  ],
};

/* ── Helper 2: respiratory, cardiovascular and neurology daily log ── */

const RESP_CV_NEURO = {
  // apnea, desaturations and ivh_grade are flags kept for reports, not asked on the day screen
  skip: ["nicu_day", "map_cpap_status", "map_cpap_secondary_status", "max_fio2_status", "max_flow_status",
    "apnea", "desaturations", "ivh_grade"],
  rows: [
    ["s", "Respiratory"],
    ["f", "respiratory_support", "1. Respiratory support", YN],
    ["f", "endotracheal_intubation", "2. Endotracheally intubated", YN],
    ["f", "support_modes", "3. Mode"],
    ["f", "map_cpap", "4. Maximum CPAP or MAP", null, "cm H2O"],
    ["f", "map_cpap_secondary", "4 (a) Second pressure, CPAP or MAP", null, "cm H2O"],
    ["f", "max_fio2", "5. Maximum FiO2", null, "%"],
    ["f", "max_flow", "6. Maximum gas flow", null, "L/min"],
    ["f", "supp_o2", "7. Supplemental oxygen above 21% (any)", YN],
    ["f", "lowest_ph", "8. pH (lowest of the day)"],
    ["f", "pao2_range", "9. PaO2, lowest to highest (mm Hg)"],
    ["f", "paco2_range", "10. PaCO2, lowest to highest (mm Hg)"],
    ["f", "surfactant", "11. Surfactant given", YN],
    ["f", "caffeine", "12. Caffeine", YN],
    ["f", "apnea_count", "13. Number of apnoea episodes"],
    ["f", "desaturation_count", "14. Number of desaturations (below 91%)"],
    ["f", "severe_desaturation_count", "15. Number of severe desaturations (below 80%)"],
    ["f", "extub_attempted", "16. Extubation attempted", YN],
    ["f", "extub_failure", "16 (a) Extubation failure (within 72 hours of extubation)", YN],
    ["f", "pulm_hemorrhage", "17. Pulmonary hemorrhage", YN],
    ["f", "pneumothorax", "18. Pneumothorax", YN],
    ["f", "chest_drain", "19. Chest drain in situ", YN],
    ["f", "pphn", "20. Pulmonary hypertension (PPHN)", YN],
    ["f", "postnatal_steroids", "21. Postnatal steroids", YN],
    ["s", "Cardiovascular"],
    ["f", "pda_suspected", "22. PDA suspected or confirmed", YN],
    ["f", "echo_done", "23. Echocardiogram done", YN],
    ["f", "hs_pda", "24. Haemodynamically significant PDA", YN],
    ["f", "pda_medical_rx", "PDA medical treatment", YN],
    ["f", "shock", "25. Shock", YN],
    ["f", "vasoactive_support", "26. Vasoactives", YN],
    ["f", "vasoactive_drugs", "26 (a) Vasoactive drugs"],
    ["f", "fluid_bolus_given", "27. Fluid bolus given", YN],
    ["s", "Neurology"],
    ["f", "cranial_usg", "28. Cranial ultrasound done", YN],
    ["f", "ivh", "28 (a) IVH (any grade)", YN],
    ["f", "cpvl_confirmed", "28 (b) cPVL (any grade)", YN],
    ["f", "ventriculomegaly", "28 (c) Ventriculomegaly", YN],
    ["f", "pvl_suspected", "PVL suspected", YN],
    ["f", "clinical_seizures", "29. Seizures (clinical)", YN],
    ["f", "eeg_seizures", "30. Seizures (EEG confirmed)", YN],
    ["f", "aeds_given", "31. Antiseizure drugs given", YN],
    ["f", "non_ivh_ich", "32. Intracranial hemorrhage other than IVH", YN],
    ["f", "meningitis_suspected", "Meningitis suspected", YN],
  ],
};

/* ── Form D: caffeine doses per kg are worked out on screen ────── */

// The generated list read 16 (c) as date_of_birth; on screen 16 (c) and
// 16 (f) are the absolute dose ÷ birth weight, never saved.
const FORM_D = {
  skip: ["caffeine_time"], // saved, but not on the screen
  rows: (generated) => {
    const out = [];
    for (const r of generated) {
      if (r[0] === "f" && r[1] === "date_of_birth") continue;
      if (r[0] === "f" && r[1] === "caffeine_date") out.push(["f", "caffeine_loading_mgkg", "16 (c) Dose (in mg/kg)", null, "mg/kg"]);
      out.push(r);
      if (r[0] === "f" && r[1] === "caffeine_maint_abs") out.push(["f", "caffeine_maint_mgkg", "16 (f) Dose (in mg/kg)", null, "mg/kg"]);
    }
    return out;
  },
  derive: (data) => {
    const perKg = (abs) => (abs == null || abs === "" ? "" : formatCaffeineMgPerKg(abs, data.birth_weight));
    return {
      ...data,
      caffeine_loading_mgkg: perKg(data.caffeine_loading_abs),
      caffeine_maint_mgkg: perKg(data.caffeine_maint_abs),
    };
  },
};

/* ── Form A: "9. Mother's name" / "10. Husband's name" head their parts ── */

const FORM_A_NAMES = {
  mother_first_name: "9 (a) Mother's first name",
  mother_surname: "9 (b) Mother's surname",
  husband_first_name: "10 (a) Husband's first name",
  husband_surname: "10 (b) Husband's surname",
};
// The signature prints as View Entries' Consent Info shows it: one ICF
// signature (web or older mobile field), its time, and the PI's if saved.
const FORM_A = {
  skip: ["gestation_known", "ga_source"], // historical, no longer on the screen
  rows: (generated) => generated.flatMap((r) => {
    if (r[0] === "f" && FORM_A_NAMES[r[1]]) return [["f", r[1], FORM_A_NAMES[r[1]], ...r.slice(3)]];
    // the screen takes these two labels from utils/mobileNumbers
    if (r[0] === "f" && r[1] === "mother_contact") return [["f", r[1], PRIMARY_MOBILE_LABEL]];
    if (r[0] === "f" && r[1] === "husband_contact") return [["f", r[1], SECONDARY_MOBILE_LABEL]];
    if (r[0] === "f" && r[1] === "consent_signature_image") {
      return [
        ["f", "consent_signature_image", "ICF signature (signed on tablet)"],
        ["f", "consent_signature_captured_at", "Signed at"],
        ["f", "pi_signature_image", "PI signature"],
        ["f", "pi_signature_captured_at", "PI signed at"],
      ];
    }
    return [r];
  }),
  // Saved names back to the screen's questions, as ScreeningForm's
  // loadScreeningData does, so each answer prints under its own number.
  derive: (data) => {
    const icf = resolveConsentSignatureFromRecord(data);
    const pi = resolvePiSignatureFromRecord(data);
    const reasons = String(data.exclusion_reasons || "");
    const saved = data.exclusion_present != null;
    const excl = (word) => (reasons.includes(word) ? "Yes" : saved ? "No" : "");
    const list = (v) => (v ? String(v).split(",").map((x) => x.trim()).filter(Boolean) : []);
    const lmpEdd = data.lmp_date ? eddFromLmp(String(data.lmp_date).slice(0, 10)) : "";
    return {
      ...data,
      best_ga_weeks: data.gestation_weeks, gestation_weeks: "",
      best_ga_days: data.gestation_days, gestation_days: "",
      edd_date: lmpEdd || (data.expected_delivery_date ? String(data.expected_delivery_date).slice(0, 10) : ""),
      expected_delivery_date: "",
      exclusion_anomaly: excl("Structural anomaly"),
      exclusion_anomaly_details: data.exclusion_anomaly_details || data.major_structural_anomalies_if_yes || "",
      anomaly_known_before_birth: data.anomaly_known_before_birth || "",
      major_structural_anomalies_if_yes: "",
      fetal_hydrops: excl("Fetal hydrops"),
      fetal_hydrops_type: data.fetal_hydrops_type || data.fetal_hydrops || "",
      decision_forego_resus: excl("Forego resuscitation"),
      decision_forego_resus_reasons: list(data.decision_forego_resuscitation_reason || data.decision_forego_resus_reason),
      decision_forego_resuscitation_reason: "", decision_forego_resus_reason: "",
      insufficient_time: excl("Insufficient time"),
      insufficient_time_reason: data.insufficient_time_reason || data.reason_for_insufficient_time || "",
      reason_for_insufficient_time: "",
      iufd: excl("IUFD"),
      exclusion_present: "", exclusion_reasons: "", // printed as questions 15 to 19
      reason_for_consent_refusal_list: list(data.reason_for_consent_refusal), reason_for_consent_refusal: "",
      reason_not_approached_list: list(data.reason_not_approached), reason_not_approached: "",
      consent_signature_image: icf.image,
      consent_signature_captured_at: icf.capturedAt,
      consent_obtained_by_signature: "", // the same signature, older field
      pi_signature_image: pi.image,
      pi_signature_captured_at: pi.capturedAt,
    };
  },
};

/* ── Patching a generated list: the screen's own labels where the
   extractor could not read them (constants, custom inputs, tables). ──
   relabel: { field: label }; after: { field: [rows to add after it] } */
function patchRows(generated, { relabel = {}, after = {}, drop = [] }) {
  return generated.flatMap((r) => {
    if (r[0] !== "f") return [r];
    const row = relabel[r[1]] ? ["f", r[1], relabel[r[1]], ...r.slice(3)] : r;
    return [...(drop.includes(r[1]) ? [] : [row]), ...(after[r[1]] || [])];
  });
}

/* The interventions grid as table rows: one per question, one column per minute. */
const INTERVENTION_MINUTES = ["1", "5", "10", "15", "20"];
const INTERVENTION_COLUMNS = [{ k: "item", h: "Question" }, ...INTERVENTION_MINUTES.map((m) => ({ k: `m${m}`, h: `${m} min` }))];
function interventionRows(iv) {
  const yn = { Y: "Yes", N: "No" };
  return [["oxygen", "39. Oxygen"], ["cpap", "40. CPAP"], ["apgar", "41. Apgar score"]]
    .map(([key, item]) => {
      const g = (iv && iv[key]) || {};
      const row = { item };
      for (const m of INTERVENTION_MINUTES) if (g[m] !== "" && g[m] != null) row[`m${m}`] = yn[g[m]] || String(g[m]);
      return row;
    })
    .filter((row) => Object.keys(row).length > 1);
}

/* ── Form B: numbers from BirthResuscitationForm's render ── */
const FORM_B = {
  // saved but no longer on the screen
  skip: ["mother_name_surname", "maternal_complication", "ppv_required", "med_doses",
    "adrenaline_cumulative", "died", "baby_number", "original_gestation_weeks", "original_gestation_days", "gestation_source"],
  rows: (generated) => patchRows(generated, {
    relabel: {
      baby_admission_no: "8. Baby admission number",
      baby_annual_no: "9. Baby annual number",
      device_ppv: "26. PPV device used",
    },
    after: {
      date_of_birth: [["f", "time_of_birth", "11. Time of birth"]],
      // one small table, minutes across, as the screen lays it out
      apgar: [["g", "intervention_table", "39 to 41 · Oxygen, CPAP and Apgar score", INTERVENTION_COLUMNS, {}]],
    },
    drop: ["apgar"],
  }),
  derive: (data) => {
    const iv = data.interventions || {};
    const orig = data.original_gestation_weeks != null && data.original_gestation_weeks !== "";
    return {
      ...data,
      // Form B shows the birth / screening gestation, as the screen loads it
      gestation_weeks: orig ? data.original_gestation_weeks : data.gestation_weeks,
      gestation_days: orig ? (data.original_gestation_days ?? 0) : data.gestation_days,
      time_of_birth: (String(data.time_of_birth || "").match(/^\d{2}:\d{2}/) || [""])[0],
      intervention_table: interventionRows(iv),
      interventions: "",
      // the screen asks "HR < 100"; the record keeps it inverted
      hr_below_100: data.hr_not_known === true ? "Not known"
        : data.hr_above_100 === true ? "No" : data.hr_above_100 === false ? "Yes" : data.hr_below_100,
      hr_not_known: "",
      hr_above_100: "",
    };
  },
};

/* ── Form C: numbers from FormC's render (tables built from lists) ── */
const FORM_C_DISORDERS = [
  ["no_known_medical_disorder", "No known medical disorder"], ["chronic_hypertension", "Chronic hypertension"],
  ["hepatitis", "Hepatitis"], ["heart_disease", "Heart disease"], ["renal_disease", "Renal disease"],
  ["vdrl_positive", "VDRL positive"], ["seizure_disorder", "Seizure disorder"], ["asthma", "Asthma"],
  ["hypothyroidism", "Hypothyroidism"], ["hyperthyroidism", "Hyperthyroidism"], ["severe_anemia", "Severe anemia (Hb < 8)"],
  ["tb", "Tuberculosis"], ["malaria", "Malaria"], ["hiv", "HIV"], ["other_medical_checkbox", "Other"],
];
const FORM_C_INFECTION = [
  ["preterm_labor", "31. Preterm labor"], ["maternal_fever", "32. Maternal fever (≥ 39 ℃, or 38 to 39 ℃ on 2 occasions)"],
  ["fetal_tachycardia", "33. Baseline fetal tachycardia (> 160 bpm)"], ["maternal_tlc_high", "34. Maternal TLC > 15000/mm³"],
  ["maternal_tachycardia", "35. Maternal tachycardia"], ["maternal_abdominal_tenderness", "36. Maternal abdominal tenderness"],
  ["triple_i", "37. Intrauterine inflammation or infection or both (triple I)"],
  ["foul_smelling_liquor", "38. Foul-smelling liquor"], ["maternal_uti", "39. Maternal UTI"], ["maternal_diarrhea", "40. Maternal diarrhea"],
];
const yesOf = (v) => v === true || v === "Yes" || v === "true";
const FORM_C = {
  // saved but not shown on the screen (the address prints as its parts, 3 (a) to 3 (e))
  skip: ["address", "booked", "steroid_doses", "steroid_courses", "thyroid", ...FORM_C_DISORDERS.map(([k]) => k)],
  rows: (generated) => patchRows(generated, {
    relabel: { pprom: "30. Preterm premature rupture of membranes (pPROM)", pprom_duration: "30 (a) Duration (hrs)" },
    after: {
      contact_husband: [
        ["f", "gravida", "7. Gravida"], ["f", "parity", "8. Parity"], ["f", "abortions", "9. Abortions"],
        ["f", "live", "10. Live births"], ["f", "still", "11. Still births"],
      ],
      multiple_other: [["f", "lmp", "15. LMP"], ["f", "edd", "16. EDD"]],
      steroid_dexa_doses: [
        ["f", "steroid_beta_status", "18 (d) Betamethasone course — complete / incomplete"],
        ["f", "steroid_dexa_status", "18 (e) Dexamethasone course — complete / incomplete"],
        ["f", "steroid_beta_courses", "18 (f) Betamethasone — number of courses"],
        ["f", "steroid_dexa_courses", "18 (g) Dexamethasone — number of courses"],
      ],
      no_known_medical_disorder: [["f", "medical_disorders", "20. Any known medical disorder"]],
      pprom_duration: FORM_C_INFECTION.map(([k, l]) => ["f", k, l]),
    },
    drop: ["no_known_medical_disorder"],
  }),
  derive: (data) => {
    const drug = String(data.steroid_drug || "");
    const one = (name) => (drug.includes(name) && !drug.includes(name === "Betamethasone" ? "Dexamethasone" : "Betamethasone")
      ? data.steroid_courses_status : "");
    return {
      ...data,
      medical_disorders: FORM_C_DISORDERS.filter(([k]) => yesOf(data[k])).map(([, l]) => l),
      steroid_beta_status: one("Betamethasone"),
      steroid_dexa_status: one("Dexamethasone"),
      steroid_courses_status: "",
    };
  },
};

/* ── Form E: 11 and 12 are one shared block on the screen
   (RespModeSection), and the mode of transport is saved as two columns ── */
const respRows = (prefix, n) => [
  ["f", `${prefix}_mode_resp`, `${n} (a) Mode`],
  ["f", `${prefix}_mode_other`, `${n} (b) Specify mode`],
  ["f", `${prefix}_cpap`, `${n} (c) CPAP`, null, "cmH₂O"],
  ["f", `${prefix}_pip`, `${n} (d) PIP`, null, "cmH₂O"],
  ["f", `${prefix}_peep`, `${n} (e) PEEP`, null, "cmH₂O"],
  ["f", `${prefix}_map`, `${n} (f) MAP`, null, "cmH₂O"],
  ["f", `${prefix}_fio2`, `${n} (g) FiO2`, null, "%"],
  ["f", `${prefix}_amplitude`, `${n} (h) Amplitude (% or cmH₂O)`],
  ["f", `${prefix}_frequency`, `${n} (i) Frequency`, null, "Hz"],
];
const FORM_E = {
  skip: ["day1_date", "baby_uid", "annual_number", "date_of_birth", "transport_incubator", "transport_mode"],
  rows: (generated) => generated.flatMap((r) => {
    if (r[0] === "s" && /^11\./.test(r[1])) return [r, ...respRows("transport", 11)];
    if (r[0] === "s" && /^12\./.test(r[1])) return [r, ...respRows("nicu", 12)];
    return [r];
  }),
  derive: (data) => {
    // as FormE's decodeModeOfTransport
    const raw = String(data.transport_mode || "").trim();
    let mode = "";
    let other = "";
    if (raw === "Transport incubator" || (data.transport_incubator === true && !raw)) mode = "Transport incubator";
    else if (raw === "Kangaroo method") mode = raw;
    else if (raw) { mode = "Other"; other = raw; }
    const h = data.age_at_admission_hours;
    const m = data.age_at_admission_minutes;
    const has = (v) => v !== null && v !== undefined && v !== "";
    return {
      ...data,
      mode_of_transport: data.mode_of_transport || mode,
      mode_of_transport_other: data.mode_of_transport_other || other,
      age_at_admission_hours: has(h) || has(m) ? `${has(h) ? h : 0} hours ${has(m) ? m : 0} minutes` : "",
      age_at_admission_minutes: "",
    };
  },
};

/* ── NICU day helpers: labels the screen builds outside the lists ── */
const INFECT_GI_HEMA = {
  skip: ["nicu_day", "blood_culture_status"], // the day is in the record's heading
  // as the screen: "Result awaited" stands in for 1 (b)
  derive: (data) => ({
    ...data,
    blood_culture_positive: data.blood_culture_positive ?? data.blood_culture_status ?? null,
  }),
  rows: (generated) => patchRows(generated, { relabel: { nec_confirmed_stage: "12 (a) NEC confirmed stage" } }),
};
const METAB_RENAL_VASC_EYE = {
  skip: ["nicu_day"],
  rows: (generated) => patchRows(generated, {
    relabel: {
      metabolic_acidosis: "4. Metabolic acidosis (pH < 7.2)",
      sodium_value: "5. Sodium value (< 135 or > 142)",
      potassium_value: "6. Potassium value (< 3.5 or > 6)",
      ionized_calcium_value: "7. Ionized calcium value (< 0.9 or > 1.2)",
      location: "22. Location",
    },
    // each list of readings prints under its question
    after: {
      metabolic_acidosis: [["f", "ph_readings_json", "4. pH readings"]],
      sodium_value: [["f", "sodium_readings_json", "5. Sodium readings"]],
      potassium_value: [["f", "potassium_readings_json", "6. Potassium readings"]],
      ionized_calcium_value: [["f", "calcium_readings_json", "7. Ionized calcium readings"]],
    },
    drop: ["ph_readings", "sodium_readings", "potassium_readings", "calcium_readings"],
  }),
};

/* ── Form H keeps an older copy of 252 (total length of stay) ── */
const FORM_H = { skip: ["total_los_days"], rows: (generated) => generated };
// Form I saves the birth weight for its own sums; the screen does not ask it
const FORM_I = { skip: ["birth_weight"], rows: (generated) => generated };

export const MANUAL_SCHEMAS = {
  form_a: FORM_A,
  form_b: FORM_B,
  form_c: FORM_C,
  form_e: FORM_E,
  form_h: FORM_H,
  form_i: FORM_I,
  form_d: FORM_D,
  vs6_1: RESP_CV_NEURO,
  form_f: FORM_F,
  form_g: FORM_G,
  fio2_auc: FIO2_AUC,
  form_j: FORM_K_EXTERNAL,
  form_k: FORM_L_MRI,
  form_l: FORM_M_BLENDER,
  adverse_events: ADVERSE_EVENTS,
  sae_list: SAE_LIST,
  minimal_monitoring: MINIMAL_MONITORING,
  infect_gi_hema: INFECT_GI_HEMA,
  metab_renal_vasc_eye: METAB_RENAL_VASC_EYE,
};
