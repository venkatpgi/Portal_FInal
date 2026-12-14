/**
 * Which forms a baby's PDF can hold, where each form's saved answers come
 * from, and whether anything was actually filled. Read-only: GET requests
 * only, the same ones the form pages make when they open.
 */
import { FORM_PDF_SCHEMAS } from "./formPdfSchemas";
import { formatScalar, isAnswered } from "./buildFormPdf";
import { gestationOf } from "./formPdfManual";

/* Identifiers that autosave writes before anyone answers a question:
   a record with nothing else is not "filled". */
const IDENTITY_KEYS = new Set([
  "id", "enrollment_id", "screening_id", "site_name", "baby_uid", "baby_name",
  "baby_number", "mother_name", "maternal_uid", "gestation", "dob", "date_of_birth",
  "gestation_weeks", "gestation_days", "birth_weight", "nicu_day", "day_date",
  "created_at", "updated_at", "created_by", "updated_by", "saved_by", "saved_at",
  "submitted_at", "submission_status", "is_complete", "finalized", "explicitly_saved",
  "completion_pct", "annual_number", "screening_status",
  // daily monitoring sheet settings, saved before any reading
  "record_date", "shift", "schedule_key", "not_required_blocks", "gi_feed_frequency_hours",
  "glucose_frequency_hours", "vitals_frequency_hours", "weight_frequency_hours",
]);

export function hasAnswers(data) {
  if (!data || typeof data !== "object") return false;
  return Object.entries(data).some(([k, v]) => !IDENTITY_KEYS.has(k) && isAnswered(v));
}

/* 404 / empty = not filled; anything else is a real error. */
async function getOrNull(api, url) {
  try {
    const res = await api.get(url);
    return res.data ?? null;
  } catch (err) {
    if (err?.response?.status === 404) return null;
    throw err;
  }
}

const one = (data) => (data && !Array.isArray(data) ? [{ data }] : []);
const latest = (list) => {
  if (!Array.isArray(list) || !list.length) return [];
  const row = [...list].sort((a, b) => (b.id || 0) - (a.id || 0))[0];
  return [{ data: row }];
};
const each = (label) => (list) => (Array.isArray(list) ? list : [])
  .map((data, i, all) => ({ heading: all.length > 1 ? label(data, i) : "", data }));

/** Copy PII answers the form itself asks (e.g. mother's name on Form A). */
function withPii(formKey, data, pii) {
  if (!data || !pii) return data;
  const asked = new Set((FORM_PDF_SCHEMAS[formKey] || []).filter((r) => r[0] === "f").map((r) => r[1]));
  const out = { ...data };
  for (const [k, v] of Object.entries(pii)) {
    if (asked.has(k) && !isAnswered(out[k]) && isAnswered(v)) out[k] = v;
  }
  return out;
}

async function helperDays(api, base, eid) {
  const summary = await getOrNull(api, `/${base}/${encodeURIComponent(eid)}/summary`);
  const days = (Array.isArray(summary) ? summary : [])
    .map((d) => d.nicu_day)
    .filter((d) => d != null)
    .sort((a, b) => a - b);
  const out = [];
  for (const day of days) {
    const data = await getOrNull(api, `/${base}/${encodeURIComponent(eid)}/${day}`);
    if (data) out.push({ heading: `NICU day ${day}`, day, data });
  }
  return out;
}

/* Form B and Form D answers, for the day of life and age the screens work out. */
async function birthContext(api, eid) {
  const [birth, formD] = await Promise.all([
    getOrNull(api, `/birth-resuscitation/${encodeURIComponent(eid)}`).catch(() => null),
    getOrNull(api, `/postnatal-day1/${encodeURIComponent(eid)}`).catch(() => null),
  ]);
  return { birth: birth || {}, formD: formD || null };
}

/* Daily monitoring sheet: one record per sheet date, oldest first, read a
   few at a time. */
async function monitoringDays(api, eid) {
  const list = await getOrNull(api, `/minimal-monitoring/${encodeURIComponent(eid)}/sheet-dates`);
  const dates = [...new Set(((list && list.dates) || []).map((d) => (typeof d === "string" ? d : d && d.date)).filter(Boolean))].sort();
  const out = new Array(dates.length);
  let next = 0;
  const worker = async () => {
    while (next < dates.length) {
      const i = next++;
      const data = await getOrNull(api, `/minimal-monitoring/${encodeURIComponent(eid)}/on/${dates[i]}`);
      const [y, m, d] = dates[i].split("-");
      const day = data && data.nicu_day != null ? ` (NICU day ${data.nicu_day})` : "";
      if (data) out[i] = { heading: `${d}/${m}/${y}${day}`, data };
    }
  };
  await Promise.all(Array.from({ length: Math.min(4, dates.length) }, worker));
  return out.filter(Boolean);
}

/**
 * weekly: a daily log, printed as a grid of up to seven days a page.
 * name: as printed; letter: for the file name. load(api, ids) returns
 * [{ heading?, data }], one entry per printed record (e.g. per NICU day).
 * needsEnrollment: only enrolled babies have it.
 */
export const PDF_FORMS = [
  {
    key: "form_a", letter: "A", name: "Form A — Screening",
    load: async (api, { screeningId }) => {
      const data = await getOrNull(api, `/screenings/by-screening-id/${encodeURIComponent(screeningId)}`);
      if (!data) return [];
      const pii = await getOrNull(api, `/pii/screening/${encodeURIComponent(screeningId)}`).catch(() => null);
      return one(withPii("form_a", data, pii));
    },
  },
  {
    key: "form_b", letter: "B", name: "Form B — Birth and resuscitation", needsEnrollment: true,
    load: async (api, { enrollmentId }) => one(await getOrNull(api, `/birth-resuscitation/${encodeURIComponent(enrollmentId)}`)),
  },
  {
    key: "form_c", letter: "C", name: "Form C — Maternal details", needsEnrollment: true,
    load: async (api, { enrollmentId, screeningId }) => {
      const data = await getOrNull(api, `/maternal-details/${encodeURIComponent(enrollmentId)}`);
      if (!data || Array.isArray(data)) return [];
      const pii = screeningId ? await getOrNull(api, `/pii/screening/${encodeURIComponent(screeningId)}`).catch(() => null) : null;
      return one(withPii("form_c", data, pii));
    },
  },
  {
    key: "form_d", letter: "D", name: "Form D — Postnatal day 1", needsEnrollment: true,
    load: async (api, { enrollmentId }) => one(await getOrNull(api, `/postnatal-day1/${encodeURIComponent(enrollmentId)}`)),
  },
  {
    key: "form_e", letter: "E", name: "Form E — Admission", needsEnrollment: true,
    load: async (api, { enrollmentId }) => one(await getOrNull(api, `/nicu-admission/${encodeURIComponent(enrollmentId)}`)),
  },
  {
    key: "form_f", letter: "F", name: "Form F — Cranial ultrasound", needsEnrollment: true,
    load: async (api, { enrollmentId }) => {
      const records = one(await getOrNull(api, `/form-h/${encodeURIComponent(enrollmentId)}`));
      if (!records.length) return [];
      const ctx = await birthContext(api, enrollmentId);
      return records.map((r) => ({ ...r, ctx }));
    },
  },
  {
    key: "form_g", letter: "G", name: "Form G — Retinopathy of prematurity screening", needsEnrollment: true,
    load: async (api, { enrollmentId }) => one(await getOrNull(api, `/rop-screening/${encodeURIComponent(enrollmentId)}`)),
  },
  {
    key: "form_h", letter: "H", name: "Form H — Morbidities", needsEnrollment: true,
    load: async (api, { enrollmentId }) => latest(await getOrNull(api, `/neonatal-morbidities/${encodeURIComponent(enrollmentId)}`)),
  },
  {
    key: "form_i", letter: "I", name: "Form I — Study outcomes", needsEnrollment: true,
    load: async (api, { enrollmentId }) => latest(await getOrNull(api, `/study-outcomes/${encodeURIComponent(enrollmentId)}`)),
  },
  {
    key: "fio2_auc", letter: "J", name: "Form J — Oxygen related outcomes", needsEnrollment: true,
    load: async (api, { enrollmentId }) => each((_, i) => `Record ${i + 1}`)(await getOrNull(api, `/fio2-auc/${encodeURIComponent(enrollmentId)}`)),
  },
  {
    key: "form_j", letter: "K", name: "Form K — External hospital outcomes", needsEnrollment: true,
    load: async (api, { enrollmentId }) => each((d, i) => (d.assessment_weeks != null ? `Assessment at ${d.assessment_weeks} weeks` : `Assessment ${i + 1}`))(
      await getOrNull(api, `/external-hospital-assessment/${encodeURIComponent(enrollmentId)}`)),
  },
  {
    key: "form_k", letter: "L", name: "Form L — MRI brain assessment", needsEnrollment: true,
    load: async (api, { enrollmentId }) => one(await getOrNull(api, `/form-k/${encodeURIComponent(enrollmentId)}`)),
  },
  {
    key: "form_l", letter: "M", name: "Form M — Blender data", needsEnrollment: true,
    load: async (api, { enrollmentId }) => one(await getOrNull(api, `/form-l/${encodeURIComponent(enrollmentId)}`)),
  },
  {
    key: "minimal_monitoring", letter: "Helper 1", name: "Helper 1 — Daily monitoring sheet", needsEnrollment: true,
    load: (api, { enrollmentId }) => monitoringDays(api, enrollmentId),
  },
  {
    key: "vs6_1", letter: "Helper 2", name: "Helper 2 — Respiratory, cardiovascular and neurology daily log", needsEnrollment: true, weekly: true,
    load: (api, { enrollmentId }) => helperDays(api, "resp-cv-neuro", enrollmentId),
  },
  {
    key: "infect_gi_hema", letter: "Helper 3", name: "Helper 3 — Infection, gastrointestinal and haematology daily log", needsEnrollment: true, weekly: true,
    load: (api, { enrollmentId }) => helperDays(api, "infect-gi-hema", enrollmentId),
  },
  {
    key: "metab_renal_vasc_eye", letter: "Helper 4", name: "Helper 4 — Metabolic, renal, vascular and eye daily log", needsEnrollment: true, weekly: true,
    load: (api, { enrollmentId }) => helperDays(api, "metab-renal-vasc-eye", enrollmentId),
  },
  {
    key: "form_y_sae", letter: "Y", name: "Form Y — Serious adverse event report", needsEnrollment: true,
    load: async (api, { enrollmentId }) => each((d, i) => `Report ${i + 1}`)(
      ((await getOrNull(api, `/sae-report/${encodeURIComponent(enrollmentId)}`)) || []).filter((r) => !r.withdrawn_at)),
  },
  {
    key: "adverse_events", letter: "AE", name: "Adverse events list", needsEnrollment: true,
    load: async (api, { enrollmentId }) => one(await getOrNull(api, `/adverse-events/${encodeURIComponent(enrollmentId)}`)),
  },
  {
    key: "sae_list", letter: "SAE", name: "Serious adverse events list", needsEnrollment: true,
    load: async (api, { enrollmentId }) => one(await getOrNull(api, `/sae-list/${encodeURIComponent(enrollmentId)}`)),
  },
];

/**
 * Load every form for one baby and keep the filled ones.
 * Returns { filled: [{ ...form, records }], failed: [form names] }.
 */
export async function loadFilledForms(api, ids) {
  const forms = PDF_FORMS.filter((f) => !f.needsEnrollment || ids.enrollmentId);
  const results = await Promise.all(forms.map(async (f) => {
    try {
      const records = (await f.load(api, ids)).filter((r) => hasAnswers(r.data));
      return { form: f, records };
    } catch (err) {
      return { form: f, error: err };
    }
  }));
  return {
    filled: results.filter((r) => r.records && r.records.length).map((r) => ({ ...r.form, records: r.records })),
    failed: results.filter((r) => r.error && r.error?.response?.status !== 403).map((r) => r.form.name),
  };
}

/**
 * Patient details for the banner under every form's title, from Form B
 * (and Form D for a New Ballard gestation, as the screens use it).
 */
export function patientDetails(filled) {
  const first = (key) => {
    const f = (filled || []).find((x) => x.key === key);
    return (f && f.records && f.records[0] && f.records[0].data) || null;
  };
  const birth = first("form_b") || {};
  const formD = first("form_d");
  const ga = gestationOf(birth, formD);
  const dob = String(birth.date_of_birth || "").slice(0, 10);
  const time = (String(birth.time_of_birth || "").match(/(\d{2}:\d{2})/) || [])[1] || "";
  const weight = Number(birth.birth_weight);
  return {
    babyUid: birth.baby_uid || "",
    birthDate: dob,
    born: dob ? [formatScalar(dob), time].filter(Boolean).join(" ") : "",
    gestation: ga.weeks != null && ga.weeks !== "" ? `${ga.weeks}+${ga.days || 0} weeks` : "",
    birthWeight: birth.birth_weight != null && birth.birth_weight !== "" && !Number.isNaN(weight) ? `${weight.toLocaleString("en-IN")} g` : "",
    sex: birth.gender ? formatScalar(birth.gender) : "",
    context: { birth, formD },
  };
}
