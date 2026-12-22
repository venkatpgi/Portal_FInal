/**
 * Printable A4 copy of a baby's saved forms, made to print well in black and
 * white and to read like the paper case record form.
 *
 * Pure: takes the saved answers and returns a pdfmake document definition.
 * Each form starts on a new page under a full header (logos, form letter,
 * status, patient banner); later pages of it carry one slim line instead.
 * Answers are bold on a grey tint; a question with a short list of options
 * prints every option with the chosen one ticked; short questions sit two
 * to a row. Daily logs (helpers 2 to 4) print as a week grid: questions
 * down, seven days across, a day with no form shaded "Not filled".
 * Answers the schema does not know still print, under "Other recorded
 * answers", so nothing saved is left off the page.
 */
import { FORM_PDF_SCHEMAS } from "./formPdfSchemas";
import { MANUAL_SCHEMAS } from "./formPdfManual";
import { AUDIT_NOISE_KEYS, humanizeField } from "../utils/auditDiff";
import { formatDateToDDMMYYYY, formatDateTimeDisplay24 } from "../utils/datetime";

const GREY = "#6b7280";
const INK = "#111827";
const LOGO_FILL = "#111827";
const TINT = "#f3f4f6"; // behind every answer
const SHADE = "#e5e7eb"; // a day with no form
const BAND_FILL = "#f3f4f6"; // slim header, section rows of the week grid
const FRAME = "#111827"; // outer lines of a block
const RULE = "#d1d5db"; // lines between rows
const PROTOCOL = "ICMR proposal IIRPIG-01-00478";

/* Options print in sentence case with no abbreviations. */
export const OPTION_TEXT = {
  LMP: "Last menstrual period",
  "Early USG": "Early ultrasound",
  "Early USG (<24w)": "Early ultrasound (before 24 weeks)",
  "Fundal Height": "Fundal height",
  NBS: "New Ballard score",
  LSCS: "Caesarean section",
  SGA: "Small for gestational age",
  AGA: "Appropriate for gestational age",
  LGA: "Large for gestational age",
  "LUS based": "Lung ultrasound based",
  FOL: "Fiber optic laryngoscope",
  VL: "Video laryngoscope",
  Magill: "Magill's forceps",
  OD: "Once a day",
  BD: "Twice a day",
  TID: "Three times a day",
  QID: "Four times a day",
  IVF: "In vitro fertilisation",
  ICSI: "Intracytoplasmic sperm injection",
  AEDF: "Absent end-diastolic flow",
  REDF: "Reversed end-diastolic flow",
  EBM: "Expressed breast milk",
  PDHM: "Pasteurised donor human milk",
  FM: "Formula milk",
  BM: "Breast milk",
  DR: "Delivery room",
  EF: "Enteral feeds",
  NPO: "Nil by mouth",
  IDO: "Indirect ophthalmoscopy",
  "Deep WM": "Deep white matter",
  GP: "Globus pallidus",
  "Left Against Medical Advice": "Left against medical advice",
  "External Hospital": "External hospital",
  "Not Related (Clearly extraneous)": "Not related (clearly extraneous)",
  "Intervention Withdrawn": "Intervention withdrawn",
  "Dose Modified": "Dose modified",
  DSD: "Disorder of sex development",
  "Not Resolved": "Not resolved",
  "Result Awaited": "Result awaited",
  "Not Recorded": "Not recorded",
  "Not Done": "Not done",
  "Not Recorded / Not Done": "Not recorded / not done",
};

/* Bookkeeping columns that are not answers. */
const SKIP_KEYS = new Set([
  ...AUDIT_NOISE_KEYS,
  "is_complete", "finalized", "is_draft", "draft", "version", "row_version",
  "rop_needs_review", "rop_review_alerts", "rop_consistency",
  "completion_pct", "last_modified", "last_saved_at", "autosaved_at",
  "screening_status_reason", "site_code",
]);
const SKIP_KEY_RE = /(_by_id|_user_id|_hash|_token|password|_set_by|_set_at|override_reason)$/;

/* Roboto (pdfmake's font) has no subscript digits. */
export function pdfText(s) {
  return String(s ?? "")
    .replace(/\u2082/g, "2").replace(/\u2081/g, "1").replace(/\u2080/g, "0")
    .replace(/\u2084/g, "4").replace(/\u2083/g, "3")
    .replace(/\u00a0/g, " ")
    .replace(/\u2103/g, "°C").replace(/\u2109/g, "°F") // no single-character degree signs in Roboto
    .replace(/[\ue000-\uf8ff]/g, "") // icon-font glyphs
    .trim();
}

export function isAnswered(v) {
  if (v === null || v === undefined) return false;
  if (typeof v === "string") return !["", "—", "{}", "[]"].includes(v.trim());
  if (Array.isArray(v)) return v.some(isAnswered);
  if (typeof v === "object") return Object.entries(v).some(([k, x]) => k !== "id" && isAnswered(x));
  return true; // numbers and booleans, false included
}

function tryJson(v) {
  if (typeof v !== "string") return v;
  const t = v.trim();
  if (!(t.startsWith("{") || t.startsWith("["))) return v;
  try { return JSON.parse(t); } catch { return v; }
}

/** One saved value as printable text (objects and lists handled by valueNode). */
export function formatScalar(v) {
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (typeof v === "number") return String(Math.round(v * 1e6) / 1e6); // no float noise (36.800000000000004)
  const s = String(v).trim();
  // clinical date-times are wall-clock values: no time-zone shift
  if (/^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/.test(s)) return formatDateTimeDisplay24(s);
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return formatDateToDDMMYYYY(s) || s;
  if (OPTION_TEXT[s]) return OPTION_TEXT[s];
  // "NICU,Nursery": a list saved without spaces
  return s.replace(/(?<=[A-Za-z)]),(?=[A-Za-z(])/g, ", ");
}

/** Split "11 (a)(i) LUS score" into number and label. */
export function splitQuestion(label) {
  const s = pdfText(label).trim();
  const m = s.match(/^(\d+[A-Za-z]?(?:\s*\((?:[a-z]{1,3}|[ivx]+|\d+)\))*)\.?\s+(.+)$/);
  if (m) return { q: m[1].replace(/\s+\(/g, " (").replace(/\)\s+\(/g, ")("), label: m[2] };
  return { q: "", label: s };
}

/* Words the screens shorten that a reader of the paper file should not have
   to decode. Established clinical acronyms (IVH, NEC, FiO2, CPAP …) stay. */
const ABBREVIATIONS = [
  [/\bNo\.\s*(?=of\b)/g, "Number "],
  [/\bNo of\b/g, "Number of"],
  [/\bEXIT from TRIAL BLENDER\b/g, "exit from trial blender"],
  [/^Metab-Renal-Vasc-Eye$/i, "Metabolic, renal, vascular and eye"],
  [/\bNo\.\s*$/g, "Number"],
  [/\badmn\b\.?/gi, "administration"],
  [/\bresus\b\.?/gi, "resuscitation"],
  [/(\d+)\s*hrs?\b\.?/g, (m, n) => `${n} ${n === "1" ? "hour" : "hours"}`],
  [/(?<!\/)\bhrs?\b\.?/g, "hours"],
  [/\bmins\b\.?/g, "minutes"],
  [/(?<!\/)\bsecs?\b\.?/g, "seconds"],
  [/\bwks?\b\.?/g, "weeks"],
  [/\bDOB\b/g, "Date of birth"],
  [/\bDOL\b/g, "Day of life"],
  [/^NPO$/g, "Nil by mouth"],
  [/\/kg\/d\b/g, "/kg/day"],
  [/\bPMA\b/g, "Postmenstrual age"],
  [/\bGA\b/g, "Gestational age"],
  [/\bRx\b/g, "treatment"],
  [/\bDx\b/g, "diagnosis"],
  [/\bHx\b/g, "history"],
  [/\bTemp\b\.?/g, "Temperature"],
  [/\btemp\b\.?/g, "temperature"],
  [/\bMax\b\.?/g, "Maximum"],
  [/\bmax\b\.?/g, "maximum"],
  [/\bMin\b\.(?=\s)/g, "Minimum"],
  [/\bDesat\b\.?/g, "Desaturation"],
  [/\bSev\./g, "Severe"],
  [/\bCum\./g, "Cumulative"],
  [/\bVol\./gi, "volume"],
  [/\beps\./g, "episodes"],
  [/\bapprox\./gi, "approximately"],
  [/\bMSL\b/g, "Meconium-stained liquor"],
  [/\bNST\b/g, "non-stress test"],
  [/\bReduced FM\b/g, "Reduced fetal movements"],
  [/\bANC\b/g, "Antenatal care"],
  [/\bLDDI\b/g, "Last dose to delivery interval"],
  [/\bwt\b\.?/gi, "weight"],
  [/\bInv\b\.?/g, "Investigation"],
  [/\bDuration \(hr\)/g, "Duration (hours)"],
];

/* Names that keep their capital letter mid-sentence. */
const PROPER = new Set([
  "Apgar", "Jensen", "Papile", "Levene", "Ballard", "Dubowitz", "Magill", "Doppler", "Silverman",
  "Downes", "Bell", "Kramer", "Fenton", "Celsius", "Fahrenheit", "Philips", "India", "Indian",
  "Hindu", "Muslim", "Christian", "Sikh", "Jain", "Buddhist", "Ringer", "Gram", "Bayley", "Sarnat",
  "Thompson", "Moro", "Curosurf", "Survanta", "Down", "Turner", "Edwards", "Patau", "Hirschsprung",
  "Pierre", "Robin", "Coombs", "Kleihauer", "Montreux", "Vermont", "Oxford", "Delhi", "Mumbai",
  "Chennai", "Kolkata", "Pune", "Hyderabad", "Bengaluru", "Bangalore", "Lucknow", "Jaipur",
  "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday", "January",
  "February", "March", "April", "May", "June", "July", "August", "September", "October",
  "November", "December", "Form", "Helper", "Kangaroo", "Hb", "Hct", "Ca", "Na", "Mg", "Cl",
]);
const SMALL = new Set(["In", "On", "At", "Of", "If", "Or", "By", "To", "As", "Is", "An", "Up", "No", "Do"]);

const SHOUTED_SMALL = new Set(["AND", "THE", "FOR", "OF", "IN", "ON", "AT", "TO", "OR", "BY", "IF", "DAY", "AGE", "ALL", "ANY", "NOT", "PER", "AN", "A"]);

/** "Method Of Admn" → "Method of administration". */
export function labelText(raw) {
  const text = pdfText(raw);
  // "C1 · Identification": each part after a "·" starts afresh
  if (text.includes("·")) return text.split("·").map((p) => labelText(p)).filter(Boolean).join(" · ");
  let s = text.replace(/^[.\s]+/, "");
  for (const [re, to] of ABBREVIATIONS) s = s.replace(re, to);
  // a leading code ("5.1.A", "K.1", "F2.") is not the first word
  const code = (s.match(/^(?=[\dA-Z.]*\d)(?=[\dA-Z.]*[.A-Z])[\dA-Z.]+\s+/) || [""])[0];
  s = s.slice(code.length);
  // a heading typed in capitals ("HOSPITAL COURSE SUMMARY"): long words go to
  // lower case, short ones (GI, NEC, PDA) are acronyms and stay
  if (!/[a-z]/.test(s) && /[A-Z]{5,}/.test(s)) {
    s = s.replace(/[A-Z][A-Z']*/g, (w) => (w.length <= 3 && !SHOUTED_SMALL.has(w) ? w : w.toLowerCase()));
    s = s.replace(/^[a-z]/, (c) => c.toUpperCase());
  }
  let first = true;
  s = code + s.replace(/[A-Za-z][A-Za-z']*/g, (w, at, whole) => {
    const isFirst = first;
    first = false;
    // the opening word takes a capital, unless it is written like pH or cPVL
    if (isFirst && at === 0) return /[A-Z]/.test(w.slice(1)) ? w : w.charAt(0).toUpperCase() + w.slice(1);
    if (isFirst && !/^[A-Z][a-z]{2,}$/.test(w)) return w;
    const base = w.replace(/'s$/, "");
    if (PROPER.has(base)) return w;
    // "Form B", "Helper 2": the word before a form letter or number keeps its capital
    if ((base === "Form" || base === "Helper") && /^\s+[A-Z0-9]/.test(whole.slice(at + w.length))) return w;
    if (/^[A-Z][a-z]{2,}(?:'s)?$/.test(w) || SMALL.has(w)) return w.toLowerCase();
    return w; // ACRONYMS, mixed case (FiO2, RetCam) and roman numerals stay
  });
  return s.replace(/\s{2,}/g, " ").trim();
}

/* Short words in saved field names, for answers no question list names. */
const FIELD_WORDS = [
  [/\bedd\b/gi, "expected delivery date"],
  [/\blos\b/gi, "length of stay"],
  [/\btsb\b/gi, "total serum bilirubin"],
  [/\btlc\b/gi, "total leucocyte count"],
  [/\bppv\b/gi, "PPV"],
  [/\bhiv\b/gi, "HIV"],
  [/\btb\b/gi, "TB"],
  [/\bvdrl\b/gi, "VDRL"],
  [/\buti\b/gi, "UTI"],
  [/\bnec\b/gi, "NEC"],
  [/\baki\b/gi, "AKI"],
  [/\bcrrt\b/gi, "CRRT"],
  [/\brop\b/gi, "ROP"],
  [/\bhr\b/gi, "Heart rate"],
  [/\bday1\b/gi, "day 1"],
];

/** A saved field name as a label: "maternal_tlc_high" → "Maternal total leucocyte count high". */
export function fieldLabel(key) {
  let s = labelText(humanizeField(key));
  for (const [re, to] of FIELD_WORDS) s = s.replace(re, to);
  return s.charAt(0).toUpperCase() + s.slice(1);
}

function normOptions(opts) {
  return (opts || []).map((o) => (typeof o === "string"
    ? { value: o, label: OPTION_TEXT[o] || o }
    : { value: String(o.value), label: OPTION_TEXT[o.label] || OPTION_TEXT[o.value] || o.label || String(o.value) }));
}

const UNIT_TEXT = { d: "days", w: "weeks", h: "hours", hr: "hours", hrs: "hours", min: "minutes", sec: "seconds" };

/**
 * A plain answer as one line of text: the chosen option's own wording,
 * "Yes"/"No", a date, a number with its unit. Null for what needs more than
 * a line (a signature image, an object, a list of entries).
 */
export function answerText(field, raw) {
  const v = tryJson(raw);
  if (!isAnswered(v) || isImageData(v)) return null;
  if (v && typeof v === "object" && !Array.isArray(v)) return null;
  if (Array.isArray(v) && v.some((x) => x && typeof x === "object")) return null;
  const opts = normOptions(field.options);
  const one = (x) => {
    const s = typeof x === "boolean" ? (x ? "Yes" : "No") : String(x);
    const o = opts.find((p) => p.value === s);
    return o ? o.label : formatScalar(x);
  };
  if (Array.isArray(v)) return pdfText(v.filter(isAnswered).map(one).join(", "));
  // numbers print with the unit the screen shows beside the box
  if (field.unit && (typeof v === "number" || /^-?\d+(\.\d+)?$/.test(String(v).trim()))) {
    return pdfText(`${formatScalar(v)} ${UNIT_TEXT[field.unit] || field.unit}`);
  }
  return pdfText(one(v));
}

function cellText(v, unit) {
  const x = tryJson(v);
  if (!isAnswered(x)) return "";
  if (isImageData(x)) return "Signed";
  if (Array.isArray(x)) return x.filter(isAnswered).map((i) => cellText(i)).join(", ");
  if (x && typeof x === "object") {
    return Object.entries(x).filter(([k, i]) => k !== "id" && isAnswered(i))
      .map(([k, i]) => `${fieldLabel(k)}: ${cellText(i)}`).join("; ");
  }
  const t = formatScalar(x);
  if (unit && /^-?\d+(\.\d+)?$/.test(t)) return `${t} ${unit}`;
  return t;
}

/* Columns for a list of entries: the named ones that hold an answer, then
   (auto) any other saved key, so no reading is left off. */
function gridColumns(items, columns, opts = {}) {
  const cols = columns.filter((c) => items.some((it) => isAnswered(it?.[c.k])));
  if (opts.auto) {
    const named = new Set(columns.map((c) => c.k));
    const hide = new Set(opts.hide || []);
    const extra = [];
    for (const it of items) {
      for (const [k, v] of Object.entries(it || {})) {
        if (named.has(k) || hide.has(k) || k.startsWith("_") || SKIP_KEYS.has(k) || SKIP_KEY_RE.test(k)) continue;
        if (!extra.includes(k) && isAnswered(v)) extra.push(k);
      }
    }
    cols.push(...extra.map((k) => ({ k, h: fieldLabel(k) })));
  }
  return cols;
}

/** A list of entries as rows of a table: { caption, header, rows }. */
export function gridOf(caption, value, columns, opts) {
  const items = (Array.isArray(tryJson(value)) ? tryJson(value) : [])
    .filter((it) => it && typeof it === "object" && isAnswered(it));
  if (!items.length) return null;
  const cols = gridColumns(items, columns, opts);
  if (!cols.length) return null;
  return {
    caption: caption ? labelText(caption) : "",
    header: cols.map((c) => labelText(c.h)),
    rows: items.map((it) => cols.map((c) => pdfText(cellText(it[c.k], c.unit)))),
  };
}

/* A signature saved as a data URL, or as bare base64 PNG / JPEG. */
function asImage(v) {
  if (typeof v !== "string") return null;
  const t = v.trim();
  if (/^data:image\/(png|jpe?g);base64,/i.test(t)) return t;
  const bare = t.replace(/\s+/g, "");
  if (bare.length >= 40 && /^[A-Za-z0-9+/]+=*$/.test(bare)) {
    if (bare.startsWith("iVBORw0KGgo")) return `data:image/png;base64,${bare}`;
    if (bare.startsWith("/9j/")) return `data:image/jpeg;base64,${bare}`;
  }
  return null;
}

function isImageData(v) {
  return asImage(v) !== null;
}

/* A signature in the same box View Entries shows it in (260 x 90 px, scaled
   to fit, shape kept), so the printout matches the screen. */
function signatureNode(dataUrl) {
  return { image: dataUrl, fit: [200, 70] };
}

/** pdfmake node for any saved value: text, a signature image, or nested rows. */
export function valueNode(raw, depth = 0) {
  const v = tryJson(raw);
  if (isImageData(v)) return signatureNode(asImage(v));
  if (Array.isArray(v)) {
    const items = v.filter(isAnswered);
    if (items.every((x) => typeof x !== "object" || x === null)) {
      return { text: pdfText(items.map(formatScalar).join(", ")), bold: true, color: INK };
    }
    const flat = items.every((x) => x && typeof x === "object" && !Array.isArray(x)
      && Object.values(x).every((y) => y === null || typeof y !== "object"));
    if (flat) {
      const g = gridOf("", items, [], { auto: true, hide: ["id"] });
      if (g && g.header.length <= 5) return gridTable(g, 7, ANSWER_WIDTH);
    }
    return {
      stack: items.map((item, i) => ({
        stack: [
          { text: `Entry ${i + 1}`, fontSize: 7.5, color: GREY, margin: [0, i ? 4 : 0, 0, 1] },
          valueNode(item, depth + 1),
        ],
      })),
    };
  }
  if (v && typeof v === "object") {
    const rows = Object.entries(v)
      .filter(([k, x]) => k !== "id" && !SKIP_KEYS.has(k) && isAnswered(x))
      .map(([k, x]) => [
        { text: fieldLabel(k), color: "#374151" },
        depth > 2 ? { text: pdfText(JSON.stringify(x)), bold: true, color: INK } : valueNode(x, depth + 1),
      ]);
    if (!rows.length) return { text: "" };
    return {
      table: { widths: [110, "*"], body: rows },
      layout: {
        hLineWidth: (i, n) => (i === 0 || i === n.table.body.length ? 0 : 0.3),
        vLineWidth: () => 0,
        hLineColor: () => "#d1d5db",
        paddingLeft: () => 0, paddingTop: () => 1, paddingBottom: () => 1,
      },
      fontSize: 8,
    };
  }
  return { text: pdfText(formatScalar(v)), bold: true, color: INK };
}

function answerNode(field, value) {
  const t = answerText(field, value);
  return t !== null ? { text: t, bold: true, color: INK } : valueNode(value);
}

const MAX_TICK_OPTIONS = 8;

/**
 * A question with a short list of options, as the paper form shows it: every
 * option, the chosen ones ticked. A Yes/No saved as true/false counts too.
 * Null when the answer is not one of the options (then it prints as text).
 */
export function tickChoices(field, raw) {
  const v = tryJson(raw);
  let opts = normOptions(field.options);
  if (!opts.length && (typeof v === "boolean" || v === "Yes" || v === "No")) {
    opts = [{ value: "true", label: "Yes" }, { value: "false", label: "No" }];
  }
  if (opts.length < 2 || opts.length > MAX_TICK_OPTIONS) return null;
  if (v && typeof v === "object" && !Array.isArray(v)) return null;
  const isOpt = (x) => opts.some((o) => o.value === x || o.label === x);
  const asOpt = (x) => {
    if (typeof x === "boolean" || x === "true" || x === "false" || ((x === "Yes" || x === "No") && !isOpt(x))) {
      const yes = x === true || x === "true" || x === "Yes";
      if (isOpt(yes ? "Yes" : "No")) return yes ? "Yes" : "No";
      return String(yes);
    }
    return String(x).trim();
  };
  let chosen = (Array.isArray(v) ? v : [v]).filter(isAnswered).map(asOpt);
  // a list of choices saved as one string: "NICU,Nursery"
  if (chosen.length === 1 && !isOpt(chosen[0]) && chosen[0].includes(",")) {
    const parts = chosen[0].split(/\s*,\s*/).filter(Boolean);
    if (parts.every(isOpt)) chosen = parts;
  }
  if (!chosen.length || !chosen.every(isOpt)) return null;
  return opts.map((o) => ({ label: pdfText(o.label), on: chosen.includes(o.value) || chosen.includes(o.label) }));
}

const TICK_CHAR = 5; // rough width of a character at 8.5 pt, bold
const tickWidth = (c) => c.label.length * TICK_CHAR + 22;

function tickBox(on) {
  const c = [{ type: "rect", x: 0, y: 1.5, w: 7.5, h: 7.5, lineWidth: 0.7, lineColor: INK }];
  if (on) c.push({ type: "polyline", lineWidth: 1.3, lineColor: INK, points: [{ x: 1.4, y: 5.2 }, { x: 3.3, y: 7.4 }, { x: 6.6, y: 2.6 }] });
  return { canvas: c, width: 9 };
}

/** The options laid out in lines that fit the width; null if one is too long. */
function ticksNode(choices, width) {
  if (choices.some((c) => tickWidth(c) > width)) return null;
  const lines = [];
  let line = [];
  let used = 0;
  for (const c of choices) {
    if (line.length && used + tickWidth(c) > width) { lines.push(line); line = []; used = 0; }
    line.push(c);
    used += tickWidth(c);
  }
  if (line.length) lines.push(line);
  return {
    stack: lines.map((l) => ({
      columnGap: 0,
      margin: [0, 0, 0, 1],
      columns: l.map((c) => ({
        width: "auto",
        columns: [tickBox(c.on), { text: c.label, width: "auto", noWrap: true, bold: c.on, color: c.on ? INK : GREY, margin: [2, 0, 9, 0] }],
      })),
    })),
  };
}

const FOLLOW_UP_RE = /_(other|description|specify|details|reason_other|other_text)$/;

/**
 * Group one record's answers by the form's schema.
 * Returns [{ title, rows: [{ q, label, node }] }], empty sections dropped.
 */
export function sectionsForRecord(formKey, rawData, { extraSkip = [], ctx = {} } = {}) {
  const manual = MANUAL_SCHEMAS[formKey];
  const generated = FORM_PDF_SCHEMAS[formKey] || [];
  const schema = !manual ? generated : typeof manual.rows === "function" ? manual.rows(generated) : manual.rows;
  const data = manual && manual.derive ? manual.derive(rawData || {}, ctx) : (rawData || {});
  const used = new Set([...extraSkip, ...((manual && manual.skip) || [])]);
  const sections = [];
  let cur = { title: "", rows: [] };
  sections.push(cur);
  let prev = null; // last printed question in this section: { name, q }
  const missing = []; // numbered questions with no answer
  for (const [order, row] of schema.entries()) {
    if (row[0] === "s") {
      prev = null;
      cur = { title: labelText(row[1]), rows: [] };
      sections.push(cur);
      continue;
    }
    if (row[0] === "g") {
      const [, gname, caption, columns, opts] = row;
      used.add(gname);
      const grid = gridOf(caption, data[gname], columns, opts);
      if (grid) cur.rows.push({ grid, order, name: gname });
      continue;
    }
    const [, name, label, options, unit] = row;
    if (used.has(name)) continue;
    used.add(name);
    let value = data[name];
    // "Result awaited" / "Not done" stands in for the answer itself
    const statusKey = `${name}_status`;
    if (!schema.some((r) => r[0] === "f" && r[1] === statusKey) && isAnswered(data[statusKey])) {
      used.add(statusKey);
      if (!isAnswered(value)) value = data[statusKey];
    }
    // the screen shows weeks and days as one answer ("30w 2d")
    const daysKey = name.endsWith("_weeks") ? name.replace(/_weeks$/, "_days") : "";
    if (daysKey && isAnswered(value) && isAnswered(data[daysKey]) && !schema.some((r) => r[0] === "f" && r[1] === daysKey)) {
      used.add(daysKey);
      value = `${value} weeks ${data[daysKey]} days`;
    }
    if (!isAnswered(value)) {
      const own = label ? splitQuestion(label) : null;
      if (own && /^\d+$/.test(own.q) && /[A-Za-z]/.test(own.label)) missing.push(`${own.q}. ${labelText(own.label)}`);
      continue;
    }
    const parts = label ? splitQuestion(label) : { q: "", label: fieldLabel(name) };
    if (!/[A-Za-z]/.test(parts.label)) {
      // the screen builds this label at run time: number kept, words from the field
      const lone = pdfText(label).replace(/\.$/, "");
      parts.q = parts.q || (/^\d/.test(lone) ? lone : ""); // a "2." keeps its number; a "✓" is not one
      parts.label = fieldLabel(name);
    }
    parts.label = labelText(parts.label);
    // an "other, specify" box sits inside its question on the screen
    if (!parts.q && prev && prev.q && (FOLLOW_UP_RE.test(name) || name.startsWith(`${prev.name}_`))) parts.q = prev.q;
    if (parts.q) prev = { name, q: parts.q };
    cur.rows.push({
      ...parts,
      name,
      raw: value,
      order,
      unit: unit ? UNIT_TEXT[unit] || unit : "",
      node: answerNode({ options, unit }, value),
      ticks: tickChoices({ options }, value),
      text: answerText({ options, unit }, value) ?? cellText(value),
      bare: answerText({ options }, value) ?? cellText(value), // without the unit, for the week grid
    });
  }
  // who completed the form, when its own list does not ask it
  const done = { title: "Form completion", rows: [] };
  // a form that asks who completed it has already printed its own date
  const ownCompletion = used.has("completed_by");
  for (const [k, label] of [["completed_by", "Completed by"], ["designation", "Designation"], ["completion_date", "Date"]]) {
    if (ownCompletion) { used.add(k); continue; }
    if (used.has(k) || !isAnswered(data[k])) continue;
    used.add(k);
    done.rows.push({ q: "", label, order: 1e6, node: valueNode(data[k]), text: cellText(data[k]) });
  }
  sections.push(done);
  const other = { title: "Other recorded answers", rows: [] };
  for (const [k, value] of Object.entries(data)) {
    if (used.has(k) || SKIP_KEYS.has(k) || SKIP_KEY_RE.test(k) || !isAnswered(value)) continue;
    other.rows.push({ q: "", label: fieldLabel(k), order: 2e6, node: valueNode(value), text: cellText(value) });
  }
  sections.push(other);
  // A heading with no answered question under it is not printed; untitled
  // leading rows join the first titled section.
  const out = [];
  for (const s of sections) {
    if (!s.rows.length) continue;
    if (!s.title && out.length === 0) { out.push({ title: "", rows: s.rows }); continue; }
    out.push(s);
  }
  // a question answered under another number (e.g. its "other" box) is not missing
  const shown = new Set(out.flatMap((sec) => sec.rows.map((r) => r.q)));
  out.missing = [...new Set(missing)].filter((m) => !shown.has(m.split(".")[0]));
  return out;
}

function firstAnswer(data, keys) {
  for (const k of keys) if (isAnswered(data?.[k])) return data[k];
  return null;
}

/** Who filled the record and when, from the usual completion fields. */
export function filledByOf(data) {
  const who = firstAnswer(data, ["completed_by", "filled_by", "screened_by", "reported_by", "reporter_name", "assessed_by", "saved_by", "updated_by", "created_by"]);
  const role = firstAnswer(data, ["designation", "completed_by_designation", "reporter_designation"]);
  const when = firstAnswer(data, ["completion_date", "date", "date_completed", "report_date", "screening_datetime", "saved_at", "updated_at", "created_at"]);
  return {
    who: who ? pdfText(String(who)) : "",
    role: role ? pdfText(String(role)) : "",
    when: when ? formatScalar(String(when).slice(0, 10)) : "",
  };
}

/** A login name as the person's full name, when the staff list knows it. */
function personName(who, meta = {}) {
  const names = meta.userNames || {};
  return pdfText(names[who] || who || "");
}

/** Who saved the record last, and when (date and time). */
export function lastSavedOf(data) {
  const by = firstAnswer(data, ["updated_by", "saved_by", "submitted_by", "created_by"]);
  const at = firstAnswer(data, ["updated_at", "saved_at", "submitted_at", "created_at"]);
  return { by: by ? String(by) : "", at: at ? formatScalar(String(at).slice(0, 16)) : "" };
}

/* Sign-off under every form, in a frame: the download date, who filled the
   form, and the site scientist and site PI, each with room above the line
   to sign. */
function signatureBlock(record, meta = {}) {
  const f = record && record.data ? filledByOf(record.data) : { who: "", role: "", when: "" };
  // pdfmake writes layout into each node, so every line needs its own object
  const line = () => ({ canvas: [{ type: "line", x1: 0, y1: 0, x2: 112, y2: 0, lineWidth: 0.7, lineColor: INK }] });
  const SIGN_SPACE = 30; // room for a handwritten signature
  const col = (above, name, caption) => ({
    width: "*",
    stack: [
      { text: above || " ", fontSize: 8.5, margin: [0, SIGN_SPACE - 12, 0, 2] },
      line(),
      { text: name || " ", fontSize: 8.5, bold: true, margin: [0, 3, 0, 0] },
      { text: caption, fontSize: 7, color: GREY, margin: [0, 1, 0, 0] },
    ],
  });
  return {
    unbreakable: true,
    margin: [0, 10, 0, 0],
    table: {
      widths: ["*"],
      body: [[{
        columnGap: 12,
        margin: [2, 0, 2, 3],
        columns: [
          col(meta.printedOn, "", "Date of download"),
          // no "completed by" on the form: whoever saved it
          col("", f.who
            ? [personName(f.who, meta), f.role ? ` (${f.role})` : ""].join("")
            : personName(record && record.data ? lastSavedOf(record.data).by : "", meta), "Filled by (signature and name)"),
          col("", meta.scientistName ? pdfText(meta.scientistName) : "", "Site scientist (signature and name)"),
          col("", meta.piName ? pdfText(meta.piName) : "", "Site PI (signature and name)"),
        ],
      }]],
    },
    layout: { hLineWidth: () => 0.9, vLineWidth: () => 0.9, hLineColor: () => INK, vLineColor: () => INK },
  };
}

const PAGE_WIDTH = 595.28 - 36 * 2;
const ANSWER_WIDTH = 240; // a long answer's room, for entries printed inside it

/* Question blocks have six columns, so two short questions can share a row:
   No. | Question | Answer | No. | Question | Answer. A long question takes
   the whole row. */
const PAD = 5;
const NO_W = 34;
const Q_W = 100;
const HALF_ANSWER = (PAGE_WIDTH - 2 * NO_W - 2 * Q_W - 6 * 2 * PAD) / 2;
const LONG_ANSWER = NO_W + Q_W + HALF_ANSWER + 4 * PAD;
const QA_WIDTHS = [NO_W, Q_W, "*", NO_W, Q_W, "*"];

/* A framed block: strong lines above and below, faint lines between rows. */
function frame(headerRows) {
  const outerH = (i, node) => i === 0 || i === node.table.body.length;
  return {
    hLineWidth: (i, node) => (outerH(i, node) ? 0.9 : i <= headerRows ? 0.7 : 0.4),
    hLineColor: (i, node) => (outerH(i, node) || i <= headerRows ? FRAME : RULE),
    vLineWidth: () => 0,
    paddingLeft: () => PAD,
    paddingRight: () => PAD,
    paddingTop: () => 3,
    paddingBottom: () => 3,
  };
}

const span = (node, n) => [{ ...node, colSpan: n }, ...Array.from({ length: n - 1 }, () => ({}))];
const titleRow = (text, n) => span({ text: pdfText(text), bold: true, fontSize: 9, color: INK }, n);
const colLabel = (text) => ({ text, fontSize: 7, color: GREY });

/** A section heading: a black bar and the title. */
function sectionTitle(text) {
  return {
    headlineLevel: 1,
    margin: [0, 8, 0, 3],
    columns: [
      { canvas: [{ type: "rect", x: 0, y: 0, w: 3.5, h: 12, color: INK }], width: 9 },
      { text: pdfText(text), bold: true, fontSize: 10, color: INK },
    ],
  };
}

/* Column widths that fit the page: each column at least as wide as its
   longest word, the rest shared by how much text the column holds. */
function gridWidths(g, fontSize, total = PAGE_WIDTH) {
  const n = g.header.length;
  const room = total - n * 2 * PAD; // cell padding
  const charW = fontSize * 0.56;
  const cols = g.header.map((h, i) => [h, ...g.rows.map((r) => r[i])]);
  const minW = cols.map((c) => Math.max(...c.map((t) => Math.max(0, ...String(t).split(/\s+/).map((w) => w.length)))) * charW + 2);
  const want = cols.map((c, i) => Math.max(minW[i], (c.reduce((s, t) => s + String(t).length, 0) / c.length) * charW * 1.3));
  const sumMin = minW.reduce((a, b) => a + b, 0);
  if (sumMin >= room) return minW.map((w) => (w * room) / sumMin);
  const sumWant = want.reduce((a, b) => a + b, 0);
  if (sumWant <= room) return want.map((w) => (w * room) / sumWant);
  // give every column its minimum, then share what is left by the extra each wants
  const extra = want.map((w, i) => w - minW[i]);
  const sumExtra = extra.reduce((a, b) => a + b, 0) || 1;
  return minW.map((w, i) => w + (extra[i] * (room - sumMin)) / sumExtra);
}

/** A list of entries (scans, readings, events) as a table, every other row
    striped; its heading rows repeat when it runs onto the next page. */
function gridTable(g, fontSize = 7.5, total = PAGE_WIDTH) {
  const n = g.header.length;
  const body = [];
  if (g.caption) body.push(titleRow(g.caption, n));
  body.push(g.header.map(colLabel));
  const headerRows = body.length;
  g.rows.forEach((r, ri) => body.push(r.map((t, i) => ({ text: t, color: INK, bold: i > 0, fillColor: ri % 2 ? "#fafafa" : null }))));
  return {
    table: { headerRows, widths: gridWidths(g, fontSize, total), body, dontBreakRows: true },
    layout: frame(headerRows),
    fontSize,
    margin: [0, 0, 0, 6],
  };
}

/** Fits in half a row: a short label and a one-line answer or a short tick list. */
function isShort(r) {
  if (r.grid || r.label.length > 34) return false;
  if (r.ticks) return r.ticks.reduce((w, c) => w + tickWidth(c), 0) <= HALF_ANSWER;
  return Boolean(r.node && typeof r.node.text === "string" && r.text && r.text.length <= 20);
}

function answerCell(r, width) {
  const ticks = r.ticks ? ticksNode(r.ticks, width) : null;
  return { ...(ticks || r.node), fillColor: TINT };
}

/** One section's questions as table rows; consecutive short ones are paired. */
function qaRows(rows) {
  const body = [];
  for (let i = 0; i < rows.length; i += 1) {
    const r = rows[i];
    const next = rows[i + 1];
    if (isShort(r) && next && !next.grid && isShort(next)) {
      const half = (x) => [{ text: x.q, color: GREY }, { text: x.label, color: INK }, answerCell(x, HALF_ANSWER)];
      body.push([...half(r), ...half(next)]);
      i += 1;
      continue;
    }
    body.push([
      { text: r.q, color: GREY },
      { text: r.label, color: INK, colSpan: 2 }, {},
      { ...answerCell(r, LONG_ANSWER), colSpan: 3 }, {}, {},
    ]);
  }
  return body;
}

function qaTable(body, continued = false) {
  const layout = frame(0);
  return {
    table: { widths: QA_WIDTHS, body, dontBreakRows: true },
    // the rest of a section after the rows kept with its heading: no heavy line where they join
    layout: continued
      ? { ...layout, hLineWidth: (i, node) => (i === 0 ? 0 : layout.hLineWidth(i, node)) }
      : layout,
    margin: [0, 0, 0, 4],
  };
}

const KEEP_WITH_TITLE = 3; // rows that always go on the same page as their heading

/** A record's sections: a heading, then its questions; a list of entries
    gets its own table. */
function sectionBlocks(sections) {
  const blocks = [];
  for (const s of sections) {
    // the heading waits for the section's first block, so the two stay on one page
    let title = s.title ? sectionTitle(s.title) : null;
    const put = (block) => {
      if (title) blocks.push({ unbreakable: true, stack: [title, block] });
      else blocks.push(block);
      title = null;
    };
    let rows = [];
    const flush = () => {
      if (!rows.length) return;
      const body = qaRows(rows);
      rows = [];
      if (title && body.length > KEEP_WITH_TITLE) {
        const head = qaTable(body.slice(0, KEEP_WITH_TITLE));
        // the join between the two parts is an ordinary row line
        head.layout = { ...head.layout, hLineWidth: (i, node) => (i === node.table.body.length ? 0.4 : frame(0).hLineWidth(i, node)), hLineColor: (i, node) => (i === node.table.body.length ? RULE : frame(0).hLineColor(i, node)) };
        put({ ...head, margin: [0, 0, 0, 0] });
        blocks.push(qaTable(body.slice(KEEP_WITH_TITLE), true));
      } else {
        put(qaTable(body));
      }
    };
    for (const r of s.rows) {
      if (r.grid) {
        flush();
        const g = gridTable(r.grid, 7.5, PAGE_WIDTH);
        if (title && r.grid.rows.length > 8) { blocks.push(title); title = null; }
        put(g);
      } else {
        rows.push(r);
      }
    }
    flush();
    if (title) blocks.push(title);
  }
  return blocks;
}

/* The patient details printed under every form's title. */
function patientCells(meta) {
  return [
    ["Enrollment ID", meta.enrollmentId || "Not enrolled"],
    ["Baby UID", meta.babyUid],
    ["Screening ID", meta.screeningId],
    ["Sex", meta.sex],
    ["Born", meta.born],
    ["Gestation at birth", meta.gestation],
    ["Birth weight", meta.birthWeight],
    ["Site", meta.siteName],
  ];
}

/** The letter in the badge: "A", "H2" for Helper 2, "SAE". */
export function formBadge(form) {
  const l = String(form.letter || "");
  const helper = l.match(/^Helper\s*(\d+)$/i);
  if (helper) return `H${helper[1]}`;
  return l.length <= 3 ? l : "";
}

/** "Form A — Screening" → "Screening": the badge already gives the letter. */
function formTitle(form) {
  return pdfText(String(form.name || "").replace(/^(Form [A-Z]|Helper \d+)\s+[—-]\s+/, ""));
}

/** Logos, trial name and proposal number, and a rule under them. */
function logoRow(meta, marker) {
  const logos = meta.logos || {};
  return [
      {
        columns: [
          logos.portal
            ? { image: "portalLogo", width: 30 }
            : {
              width: 20,
              table: { widths: [14], body: [[{ text: "P", bold: true, color: "white", fillColor: LOGO_FILL, alignment: "center", fontSize: 10 }]] },
              layout: { defaultBorder: false, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 2, paddingBottom: () => 2 },
            },
          {
            width: "*",
            margin: [8, 2, 0, 0],
            stack: [
              marker,
              { text: pdfText([PROTOCOL, meta.siteName].filter(Boolean).join(" · ")), fontSize: 7.5, color: GREY },
            ],
          },
          logos.icmr ? { image: "icmrLogo", width: 62 } : { text: "", width: 0 },
        ],
      },
      { canvas: [{ type: "line", x1: 0, y1: 0, x2: PAGE_WIDTH, y2: 0, lineWidth: 1.3, lineColor: INK }], margin: [0, 5, 0, 7] },
  ];
}

const STATUS_TEXT = { completed: "COMPLETE", in_progress: "INCOMPLETE — NOT FINAL" };

/** Full header at the top of each form: logos, form letter and title, its
    status, and the patient banner. marker is the node the page header looks
    for to tell where a form starts. */
function fullHeader(meta, form, piece, marker) {
  const status = (meta.formStatus || {})[form.letter];
  const withData = piece.records.filter((r) => r.data);
  const f = filledByOf(withData.find((r) => filledByOf(r.data).who)?.data || {});
  const filled = f.who ? `Filled by ${personName(f.who, meta)}${f.when ? ` on ${f.when}` : ""}` : "";
  // the last save of this piece (for a week, its latest day)
  const ls = withData.length ? lastSavedOf(withData[withData.length - 1].data) : { by: "", at: "" };
  const lastSaved = ls.at ? `Last saved${ls.by ? ` by ${personName(ls.by, meta)}` : ""} on ${ls.at}` : "";
  const sub = [piece.heading, filled, lastSaved].filter(Boolean).join(" · ");
  const badge = formBadge(form);
  return {
    margin: [0, 0, 0, 6],
    stack: [
      ...logoRow(meta, marker),
      {
        columns: [
          badge ? {
            width: badge.length > 1 ? 44 : 36,
            table: { widths: [badge.length > 1 ? 40 : 30], body: [[{ text: badge, fontSize: badge.length > 2 ? 13 : 19, bold: true, color: "white", alignment: "center", margin: [0, badge.length > 2 ? 6 : 2, 0, badge.length > 2 ? 5 : 1] }]] },
            layout: { fillColor: () => INK, hLineWidth: () => 0, vLineWidth: () => 0, paddingLeft: () => 0, paddingRight: () => 0, paddingTop: () => 0, paddingBottom: () => 0 },
          } : { text: "", width: 0 },
          {
            width: "*",
            margin: [badge ? 4 : 0, 0, 6, 0],
            stack: [
              { text: formTitle(form), fontSize: 14, bold: true, color: INK },
              sub ? { text: pdfText(sub), fontSize: 8, color: GREY, margin: [0, 2, 0, 0] } : { text: "" },
            ],
          },
          STATUS_TEXT[status] ? {
            width: "auto",
            margin: [0, 5, 0, 0],
            table: { body: [[{ text: STATUS_TEXT[status], bold: true, fontSize: 8, margin: [5, 1, 5, 0] }]] },
            layout: {
              hLineWidth: () => (status === "completed" ? 0.9 : 1.6),
              vLineWidth: () => (status === "completed" ? 0.9 : 1.6),
              hLineColor: () => INK,
              vLineColor: () => INK,
              fillColor: () => (status === "completed" ? null : SHADE),
            },
          } : { text: "", width: 0 },
        ],
      },
      patientBanner(meta),
    ],
  };
}

function patientBanner(meta) {
  return (
      {
        margin: [0, 8, 0, 0],
        table: {
          widths: ["*", "*", "*", "*"],
          body: [0, 4].map((at) => patientCells(meta).slice(at, at + 4).map(([label, value]) => ({
            stack: [
              { text: label, fontSize: 7, color: GREY },
              { text: pdfText(value || "—"), bold: true, fontSize: 8.5, color: INK },
            ],
          }))),
        },
        layout: {
          hLineWidth: (i, node) => (i === 0 || i === node.table.body.length ? 0.9 : 0.4),
          hLineColor: (i, node) => (i === 0 || i === node.table.body.length ? INK : RULE),
          vLineWidth: (i, node) => (i === 0 || i === node.table.widths.length ? 0.9 : 0.4),
          vLineColor: (i, node) => (i === 0 || i === node.table.widths.length ? INK : RULE),
          paddingLeft: () => 6, paddingRight: () => 4, paddingTop: () => 4, paddingBottom: () => 4,
        },
      }
  );
}

const COVER_STATUS = { completed: "Complete", in_progress: "Incomplete" };

/** First page of a file with more than one form: the baby, then every form
    with its status, who filled it and the page it starts on. */
function coverPage(meta, forms) {
  const rows = forms.map((form, i) => {
    const recs = (form.records || []).filter((r) => r.data);
    const f = filledByOf(recs.find((r) => filledByOf(r.data).who)?.data || {});
    // no "filled by" on the form: whoever saved it
    const ls = recs.length ? lastSavedOf(recs[recs.length - 1].data) : { by: "", at: "" };
    const count = form.weekly ? `${recs.length} day${recs.length === 1 ? "" : "s"}` : recs.length > 1 ? `${recs.length} records` : "";
    return [
      { text: formBadge(form) || "", bold: true },
      { stack: [{ text: formTitle(form), bold: true }, ...(count ? [{ text: count, fontSize: 7, color: GREY }] : [])] },
      { text: COVER_STATUS[(meta.formStatus || {})[form.letter]] || "—", bold: (meta.formStatus || {})[form.letter] === "in_progress" },
      { text: personName(f.who || ls.by, meta) || "—" },
      { text: f.when || (ls.at || "").slice(0, 10) || "—" },
      { text: String((meta.pageNumbers || [])[i] || ""), alignment: "right" },
    ];
  });
  return [
    ...logoRow(meta, { text: "PORTAL Trial · Case record form", bold: true, fontSize: 10.5, color: INK }),
    { text: "Filled forms", fontSize: 18, bold: true, margin: [0, 4, 0, 0] },
    { text: pdfText(`Printed${meta.printedBy ? ` by ${meta.printedBy}` : ""} on ${meta.printedAt || meta.printedOn || ""}`), fontSize: 8, color: GREY },
    patientBanner(meta),
    { text: "Forms in this file", bold: true, fontSize: 10, margin: [0, 14, 0, 4] },
    {
      table: {
        headerRows: 1,
        widths: [30, "*", 62, 110, 62, 32],
        body: [["Form", "Name", "Status", "Filled by", "Date", "Page"].map((h, i) => ({ ...colLabel(h), alignment: i === 5 ? "right" : "left" })), ...rows],
        dontBreakRows: true,
      },
      layout: { ...frame(1), fillColor: (i) => (i > 0 && i % 2 === 0 ? "#fafafa" : null) },
    },
  ];
}

const ddmm = (iso) => {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}` : "";
};

function dayDate(record, meta) {
  const d = record.date || record.data?.day_date || record.data?.record_date;
  if (d) return ddmm(d);
  const born = String(meta.birthDate || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (!born || record.day == null) return "";
  const t = new Date(Date.UTC(+born[1], +born[2] - 1, +born[3] + Number(record.day) - 1));
  return `${String(t.getUTCDate()).padStart(2, "0")}/${String(t.getUTCMonth() + 1).padStart(2, "0")}`;
}

/* Limits the daily log's screen flags readings against (from its labels:
   "Sodium value (< 135 or > 142)"). A reading outside them gets ▲ or ▼. */
const RANGES = {
  metab_renal_vasc_eye: {
    lowest_glucose: { low: 45 },
    highest_glucose: { high: 125 },
    ph_readings_json: { low: 7.2 },
    sodium_value: { low: 135, high: 142 },
    sodium_readings_json: { low: 135, high: 142 },
    potassium_value: { low: 3.5, high: 6 },
    potassium_readings_json: { low: 3.5, high: 6 },
    ionized_calcium_value: { low: 0.9, high: 1.2 },
    calcium_readings_json: { low: 0.9, high: 1.2 },
  },
};

const READING_META = new Set(["id", "date", "time"]);

/* A list of timed readings ([{ date, time, value }]), or null. */
function readingList(raw) {
  const v = tryJson(raw);
  if (!Array.isArray(v) || !v.length) return null;
  if (!v.every((x) => x && typeof x === "object" && !Array.isArray(x) && ("time" in x || "date" in x))) return null;
  return v.map((x) => {
    const key = Object.keys(x).find((k) => !READING_META.has(k) && isAnswered(x[k]));
    return { value: key ? x[key] : null, date: x.date || "", time: x.time || "" };
  }).filter((x) => isAnswered(x.value));
}

/** Readings as "7.34 at 09:56"; the date only when it is not the column's day (dd/mm). */
export function readingsText(raw, dayDdmm = "") {
  const list = readingList(raw);
  if (!list) return null;
  return list.map((x) => {
    const when = [x.date && ddmm(x.date) !== dayDdmm ? ddmm(x.date) : "", x.time].filter(Boolean).join(" ");
    return `${pdfText(formatScalar(x.value))}${when ? ` at ${when}` : ""}`;
  }).join("; ");
}

/** "low", "high", "both" or "" for a value (or list of readings) against its limits. */
export function rangeFlag(formKey, name, raw) {
  const r = (RANGES[formKey] || {})[name];
  if (!r) return "";
  const list = readingList(raw);
  const values = (list ? list.map((x) => x.value) : [tryJson(raw)])
    .map((x) => Number(x)).filter((x) => Number.isFinite(x) && String(x) !== "");
  const low = r.low != null && values.some((x) => x < r.low);
  const high = r.high != null && values.some((x) => x > r.high);
  return low && high ? "both" : low ? "low" : high ? "high" : "";
}

function triangle(up) {
  const pts = up ? [{ x: 0, y: 7 }, { x: 3.5, y: 1.5 }, { x: 7, y: 7 }] : [{ x: 0, y: 2 }, { x: 3.5, y: 7.5 }, { x: 7, y: 2 }];
  return { canvas: [{ type: "polyline", closePath: true, color: INK, lineColor: INK, points: pts }], width: 8 };
}

/**
 * Daily logs as a grid: one row per question, one column per day (up to 7).
 * Questions keep the order the form asks them; a day that did not answer a
 * question shows "—"; a day with no form at all is marked missing.
 */
export function weekGrid(formKey, days, meta = {}, opts = {}) {
  const order = [];
  const byKey = new Map();
  days.forEach((rec, di) => {
    if (rec.missing) return;
    const dayDdmm = dayDate(rec, meta);
    let section = "";
    for (const s of sectionsForRecord(formKey, rec.data || {}, opts)) {
      section = s.title;
      for (const r of s.rows) {
        let label = r.grid ? (r.grid.caption || "Readings") : r.label;
        // the unit goes once in the question, not in every day's cell
        if (r.unit && !label.includes(r.unit)) label = `${label} (${r.unit})`;
        const readings = r.grid ? null : readingsText(r.raw, dayDdmm);
        const text = r.grid ? r.grid.rows.map((row) => row.join(" ")).join("; ") : readings ?? (r.unit ? r.bare : r.text);
        const key = `${section}|${r.q || ""}|${label}`;
        if (!byKey.has(key)) {
          byKey.set(key, { section, q: r.q || "", label, order: r.order ?? 0, cells: Array(days.length).fill(""), flags: Array(days.length).fill("") });
          order.push(key);
        }
        byKey.get(key).cells[di] = text || "";
        byKey.get(key).flags[di] = r.grid ? "" : rangeFlag(formKey, r.name, r.raw);
      }
    }
  });
  return {
    days: days.map((rec) => ({ label: `Day ${rec.day ?? ""}`.trim(), date: dayDate(rec, meta), missing: Boolean(rec.missing) })),
    // the form's own order, even when day 1 left a question blank
    rows: order.map((k, i) => ({ ...byKey.get(k), seen: i })).sort((a, b) => a.order - b.order || a.seen - b.seen),
  };
}

/* Column widths of the week grid: No. and Question, then the days sharing
   what is left of the page equally. Fixed, not "*": a "*" column is never
   narrower than its longest word, so a long answer ("potassium_readings_json")
   pushed the last day off the page; at a fixed width pdfmake breaks the word. */
export function weekWidths(n) {
  const day = (PAGE_WIDTH - 30 - 140 - (n + 2) * 2 * PAD) / n;
  return [30, 140, ...Array(n).fill(day)];
}

function weekTable(grid) {
  const n = grid.days.length;
  const head = [colLabel("No."), colLabel("Question"), ...grid.days.map((d) => ({
    fillColor: d.missing ? SHADE : null,
    stack: [
      { text: d.label, bold: true, color: INK, fontSize: 7.5 },
      { text: d.date, fontSize: 7, color: GREY },
      ...(d.missing ? [{ text: "Not filled", fontSize: 7, italics: true, color: INK }] : []),
    ],
  }))];
  const body = [head];
  let section = null;
  for (const r of grid.rows) {
    if (r.section && r.section !== section) body.push(span({ text: r.section, bold: true, color: INK, fillColor: BAND_FILL }, n + 2));
    section = r.section;
    body.push([
      { text: r.q, color: GREY },
      { text: r.label, color: INK },
      ...r.cells.map((c, i) => {
        if (grid.days[i].missing) return { text: "", fillColor: SHADE };
        if (!c) return { text: "—", color: GREY };
        const flag = (r.flags || [])[i];
        if (!flag) return { text: c, bold: true, color: INK, fillColor: TINT };
        const marks = flag === "both" ? [triangle(true), triangle(false)] : [triangle(flag === "high")];
        return { fillColor: TINT, columns: [...marks, { text: c, bold: true, color: INK, width: "*" }], columnGap: 2 };
      }),
    ]);
  }
  const table = {
    table: { headerRows: 1, widths: weekWidths(n), body, dontBreakRows: true },
    layout: { ...frame(1), vLineWidth: (i) => (i >= 2 && i < n + 2 ? 0.4 : 0), vLineColor: () => RULE },
    fontSize: 7.5,
    margin: [0, 0, 0, 6],
  };
  if (!grid.rows.some((r) => (r.flags || []).some(Boolean))) return table;
  return {
    stack: [
      table,
      {
        columns: [triangle(true), { text: "above the screen's limits", width: "auto", margin: [2, 0, 12, 0] }, triangle(false), { text: "below the screen's limits", width: "auto", margin: [2, 0, 0, 0] }],
        fontSize: 7, color: GREY, margin: [0, -2, 0, 6],
      },
    ],
  };
}

const DAYS_PER_PAGE = 7;

/** The printed pieces of one form: one per record, or one per week of a
    daily log. Days with no form between the first and last saved day are
    kept, marked missing, so a gap shows on paper. */
function formPieces(form) {
  const records = form.records || [];
  if (!form.weekly) return records.map((record) => ({ heading: record.heading || "", records: [record] }));
  const saved = [...records].sort((a, b) => Number(a.day ?? 0) - Number(b.day ?? 0));
  const days = [];
  for (const rec of saved) {
    const prev = days.length ? days[days.length - 1] : null;
    if (prev && Number.isFinite(Number(prev.day)) && Number.isFinite(Number(rec.day))) {
      for (let d = Number(prev.day) + 1; d < Number(rec.day); d += 1) days.push({ day: d, missing: true, data: null });
    }
    days.push(rec);
  }
  const last = days.length ? days[days.length - 1].day : null;
  const out = [];
  for (let i = 0; i < days.length; i += DAYS_PER_PAGE) {
    const chunk = days.slice(i, i + DAYS_PER_PAGE);
    const a = chunk[0].day;
    const b = chunk[chunk.length - 1].day;
    const range = a === b ? `NICU day ${a}` : `NICU days ${a} to ${b}`;
    out.push({ heading: last != null && days.length > 1 ? `${range} of ${last}` : range, records: chunk, weekly: true });
  }
  return out;
}

/** The numbered questions of an incomplete form that have no answer. */
function missingBox(missing) {
  return {
    margin: [0, 8, 0, 0],
    table: {
      widths: ["*"],
      body: [[{
        margin: [2, 1, 2, 3],
        stack: [
          { text: "Questions with no answer", bold: true, fontSize: 9.5 },
          { text: "This form is not complete. Some of these may not apply to this baby.", fontSize: 7.5, color: GREY, margin: [0, 1, 0, 4] },
          { columns: [0, 1].map((half) => ({ ul: missing.filter((_, i) => i % 2 === half), fontSize: 8 })), columnGap: 12 },
        ],
      }]],
    },
    layout: { hLineWidth: () => 1.6, vLineWidth: () => 1.6, hLineColor: () => INK, vLineColor: () => INK, fillColor: () => TINT },
  };
}

/* The sign-off goes on the same page as the last answers: a short last
   block is kept together with it. */
function withSignOff(blocks, sign) {
  const TAIL = 3;
  const last = blocks[blocks.length - 1];
  if (last && last.unbreakable && last.stack) {
    last.stack.push(sign); // a heading with its first rows
  } else if (last && last.table && last.table.body.length <= 6) {
    blocks[blocks.length - 1] = { unbreakable: true, stack: [last, sign] };
  } else if (last && last.table && !last.table.headerRows) {
    // a long block: its last rows go over with the sign-off
    const body = last.table.body;
    blocks[blocks.length - 1] = {
      ...last,
      table: { ...last.table, body: body.slice(0, -TAIL) },
      layout: { ...last.layout, hLineWidth: (i, node) => (i === node.table.body.length ? 0 : last.layout.hLineWidth(i, node)) },
      margin: [0, 0, 0, 0],
    };
    const lines = last.layout || {};
    const tail = {
      ...last,
      table: { ...last.table, body: body.slice(-TAIL) },
      layout: { ...lines, hLineWidth: (i, node) => (i === 0 ? 0.4 : lines.hLineWidth(i, node)), hLineColor: (i, node) => (i === 0 ? RULE : lines.hLineColor(i, node)) },
    };
    blocks.push({ unbreakable: true, stack: [tail, sign] });
  } else {
    blocks.push(sign);
  }
  return blocks;
}

function pieceContent(form, piece, isFirst, meta, marker) {
  const blocks = [fullHeader(meta, form, piece, marker)];
  if (piece.weekly) {
    const grid = weekGrid(form.key, piece.records, meta, { extraSkip: [...(form.skip || []), "nicu_day", "day_date", "screening_id"], ctx: meta.context });
    blocks.push(grid.rows.length ? weekTable(grid) : { text: "No answers saved.", italics: true, color: GREY });
    // filled by: whoever saved the latest day on this page
    const latest = [...piece.records].reverse().find((r) => r.data && filledByOf(r.data).who) || {};
    withSignOff(blocks, signatureBlock(latest, meta));
  } else {
    const record = piece.records[0];
    const skip = [...(form.skip || []), ...(meta.screeningId ? ["screening_id"] : [])];
    const sections = sectionsForRecord(form.key, record.data || {}, { extraSkip: skip, ctx: record.ctx || meta.context });
    blocks.push(...(sections.length ? sectionBlocks(sections) : [{ text: "No answers saved.", italics: true, color: GREY }]));
    // an incomplete form lists its numbered questions that have no answer
    if ((meta.formStatus || {})[form.letter] === "in_progress" && sections.missing && sections.missing.length) {
      blocks.push(missingBox(sections.missing));
    }
    withSignOff(blocks, signatureBlock(record, meta));
  }
  if (!isFirst) blocks[0].pageBreak = "before";
  return blocks;
}

/**
 * @param {object} meta  { siteName, enrollmentId, babyUid, screeningId, printedOn,
 *        printedAt?, printedBy?, born, birthDate, gestation, birthWeight, sex,
 *        logos?: { portal, icmr } (data URLs), formStatus?: { [letter]: "completed" | "in_progress" },
 *        context? }
 *        context: { birth, formD } for values the screens work out (day of life, age)
 * @param {Array}  forms [{ key, letter, name, weekly?, records: [{ heading?, day?, data }] }]
 */
export function buildFormPdfDefinition(meta, forms) {
  const withCover = forms.length > 1;
  const content = withCover ? coverPage(meta, forms) : [];
  const starts = []; // where each printed piece begins, for the page header and footer
  for (const form of forms) {
    for (const piece of formPieces(form)) {
      const marker = { text: "PORTAL Trial · Case record form", bold: true, fontSize: 10.5, color: INK };
      starts.push({ marker, form, heading: piece.heading });
      content.push(...pieceContent(form, piece, !withCover && starts.length === 1, meta, marker));
    }
  }
  const startPage = (s) => s.marker.positions && s.marker.positions[0] ? s.marker.positions[0].pageNumber : Infinity;
  const pieceOn = (page) => {
    let found = null;
    for (const s of starts) if (startPage(s) <= page) found = s;
    return found;
  };
  const ids = [meta.enrollmentId || meta.screeningId, meta.enrollmentId ? meta.babyUid : ""].filter(Boolean).join(" · ");
  const fileLabel = forms.length === 1 ? forms[0].name : "All filled forms";
  const printed = `${meta.printedBy ? `Printed by ${pdfText(meta.printedBy)}` : "Printed"}, ${meta.printedAt || meta.printedOn || ""}`;
  // after pdfmake has laid the file out: the page each form starts on, for the cover
  const formStartPages = () => forms.map((form) => {
    const s = starts.find((x) => x.form === form);
    return s && Number.isFinite(startPage(s)) ? startPage(s) : null;
  });
  return {
    formStartPages,
    pageSize: "A4",
    pageMargins: [36, 50, 36, 40],
    info: { title: `${meta.enrollmentId || meta.screeningId} ${fileLabel}` },
    defaultStyle: { fontSize: 8.5, color: INK, lineHeight: 1.1 },
    // A form's first page has its full header in the content; its later
    // pages get this one slim line.
    header: (page) => {
      const s = pieceOn(page);
      if (!s || startPage(s) === page) return { text: "" };
      return {
        margin: [36, 20, 36, 0],
        table: {
          widths: ["auto", "*", "auto"],
          body: [[
            { text: pdfText(ids), bold: true, fillColor: BAND_FILL },
            { text: pdfText(`${s.form.name} · continued`), bold: true, alignment: "center", fillColor: BAND_FILL },
            { text: pdfText(s.heading || ""), bold: true, alignment: "right", fillColor: BAND_FILL },
          ]],
        },
        layout: { ...frame(0), vLineWidth: (i, node) => (i === 0 || i === node.table.widths.length ? 0.9 : 0), vLineColor: () => INK, paddingTop: () => 4, paddingBottom: () => 4 },
        fontSize: 8,
      };
    },
    footer: (page, total) => {
      const s = pieceOn(page);
      return {
        stack: [
          { canvas: [{ type: "line", x1: 0, y1: 0, x2: PAGE_WIDTH, y2: 0, lineWidth: 0.4, lineColor: RULE }], margin: [0, 0, 0, 3] },
          {
            columns: [
              { text: pdfText(`${meta.enrollmentId || meta.screeningId || ""} · ${s ? formTag(s.form) : fileLabel} · ${printed}`), color: GREY },
              { text: "Confidential — contains patient details", alignment: "center", color: GREY, width: "auto" },
              { text: `Page ${page} of ${total}`, alignment: "right", color: GREY, width: 60 },
            ],
            columnGap: 10,
          },
        ],
        fontSize: 7,
        margin: [36, 10, 36, 0],
      };
    },
    content,
    // each logo stored once, however many forms print it
    images: Object.fromEntries([["portalLogo", (meta.logos || {}).portal], ["icmrLogo", (meta.logos || {}).icmr]].filter(([, v]) => v)),
  };
}

/** File name: "01-D-901 Form D.pdf" or "01-D-901 all forms.pdf". */
export function pdfFileName(meta, forms) {
  const id = String(meta.enrollmentId || meta.screeningId || "patient").replace(/[\\/:*?"<>|]+/g, "-");
  if (forms.length !== 1) return `${id} all forms.pdf`;
  return `${id} ${formTag(forms[0])}.pdf`;
}

/** A form's short name: "Form D", "Helper 3", "SAE". */
function formTag(form) {
  return /^([A-M]|Y)$/.test(form.letter) ? `Form ${form.letter}` : form.letter || form.name;
}
