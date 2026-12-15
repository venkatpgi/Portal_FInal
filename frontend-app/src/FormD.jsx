import React, { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useLocation, useNavigate } from "react-router-dom";
import api from "./api/axios";
import { NO_SAVED_FORM, rowVersionOf, saveWithVersion } from "./utils/rowVersion";
import "./styles/FormA.css";
import "./styles/FormC1.css";
import "./styles/FormD.css";
import SegmentedToggle from "./components/SegmentedToggle";
import { usePatient } from "./context/PatientContext";
import { useFormProgress } from "./context/FormProgressContext";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import NotesBox from "./components/NotesBox";
import SaveSuccessModal from "./components/SaveSuccessModal";
import { useRegisterActiveFormSession } from "./context/ActiveFormSessionContext";
import { relativeTime, toDateOnlyValue, parseDateOnly } from "./utils/datetime";
import { calendarDateError, dobOnwardMinDate, dobOnwardMaxDate } from "./utils/clinicalDateBounds";
import { formatCaffeineMgPerKg, typicalCaffeineLoadingMg } from "./utils/caffeineDose";
import { designationForCompletedBy, completedByNameOptions, nameWithoutDr } from "./utils/completedByDesignation";
import { helperLocationOptions, locationLabel, normalizeHelperLocation } from "./utils/helperLocation";
import { printPatientPdf } from "./utils/printPatientPdf";
import { cloneFormSnapshot } from "./utils/editModeGuard";
import { calculateVeryPretermBirthWeightCentile } from "./data/intergrowthVeryPreterm";
import {
  ArrowLeft, ArrowRight, Save, Home,
  User, Baby, Wind, Droplets, CheckSquare,
  CheckCircle, AlertTriangle, XCircle, AlertCircle,
} from "lucide-react";
import FieldLogicBadge, { FieldLogicLegend } from "./components/FieldLogicBadge";
import {
  formDSecondIdBadgeTitle,
  formDSecondIdFromBirthB,
  formDSecondIdLabel,
} from "./utils/formBabyCarryFromB";

const LISA_DEVICES = ["FOL", "VL", "Magill", "Other"];
// 9 = Yes and 9 (a) = Yes: the baby stayed on the tube after resuscitation,
// so 15. Required intubation after resuscitation is Yes by definition.
const stayedIntubated = (fd) => fd.et_intubation === "Yes" && fd.remained_intubated === "Yes";
// Saved values stay as the short codes; the screen shows full names (PI 2026-12-08)
const LISA_DEVICE_LABELS = {
  FOL: "Fiber optic laryngoscope",
  VL: "Video laryngoscope",
  Magill: "Magill's forceps",
  Other: "Other",
};

/* ══════════════════════════════════════════════════════
   VALIDATION ENGINE
══════════════════════════════════════════════════════ */

const RULES = {
  // required toggles (Golden Hour)
  ga_method:             { required: true, type: "toggle" },
  gestation_weeks:       { required: true, type: "number",
    validate: v => {
      const n = Number(v);
      if (!v && v !== 0) return "Required";
      if (n < 18 || n > 42) return "Weeks must be 18-42";
      return null;
    } },
  gestation_days:        { required: true, type: "number",
    validate: v => {
      const n = Number(v);
      if (v === "" || v === null || v === undefined) return "Required";
      if (n < 0 || n > 6) return "Days must be 0-6";
      return null;
    } },
  gender:                { required: true, type: "toggle" },
  growth_status:         { required: true, type: "toggle" },
  sga_centile:           { required: (fd) => fd.growth_status === "SGA", type: "toggle" },
  plastic_wrap:          { required: true, type: "toggle" },
  et_intubation:         { required: true, type: "toggle" },
  labored_breathing:     { required: true, type: "toggle" },
  remained_intubated:    { required: (fd) => fd.et_intubation === "Yes", type: "toggle" },

  // Surfactant
  surfactant_required:   { required: true, type: "toggle" },
  surfactant_indication: { required: (fd) => fd.surfactant_required === "Yes", type: "toggle" },
  // LUS score 1-18 when the indication uses LUS (PI 2026-12-08)
  lus_score: {
    required: (fd) => fd.surfactant_required === "Yes"
      && ["LUS based", "Both"].includes(fd.surfactant_indication),
    type: "number",
    validate: v => {
      if (v === "" || v == null) return "Required";
      if (!/^\d+$/.test(String(v))) return "Whole number 1–18";
      const n = Number(v);
      return n >= 1 && n <= 18 ? null : "LUS score must be 1–18";
    },
  },
  surfactant_method:     { required: (fd) => fd.surfactant_required === "Yes", type: "toggle" },
  premedication_given:   { required: (fd) => fd.surfactant_method === "InSurE", type: "toggle" },
  premedication_drugs:   { required: (fd) => fd.premedication_given === "Yes", type: "pill" },
  premedication_other:   { required: (fd) => fd.premedication_drugs?.includes("Others"), type: "text",
    validate: v => /^[A-Za-z\s]+$/.test(v) ? null : "Only alphabets allowed" },
  surfactant_brand:      { required: (fd) => fd.surfactant_required === "Yes", type: "pill" },
  surfactant_brand_other:{ required: (fd) => fd.surfactant_brand === "Other", type: "text",
    validate: v => /^[A-Za-z\s]+$/.test(v) ? null : "Only alphabets allowed" },
  surfactant_dose: {
    required: (fd) => fd.surfactant_required === "Yes", type: "number",
    validate: v => {
      const n = Number(v);
      if (!v) return "Required";
      if (n <= 0) return "Dose must be greater than 0";
      if (n < 50 || n > 300) return "Not possible: 50–300 mg/kg (PI range 2026-11-12)";
      if (n < 100) return { msg: "Below the usual range (100–200 mg/kg)", level: "warn" };
      if (n > 200) return { msg: "Above the usual range (100–200 mg/kg)", level: "warn" };
      return null;
    },
  },
  cpap_cm: {
    required: (fd) => fd.surfactant_required === "Yes", type: "number",
    validate: v => {
      const n = Number(v);
      if (!v) return "Required";
      if (n > 15) return "Maximum value is 15 cmH₂O (PI range 2026-11-12)";
      if (n < 4)  return { msg: "Low — usual range 4–10 cmH₂O", level: "warn" };
      if (n > 10) return { msg: "High — usual range 4–10 cmH₂O", level: "warn" };
      return null;
    },
  },
  fio2_percent: {
    required: (fd) => fd.surfactant_required === "Yes", type: "number",
    validate: v => {
      if (!v && v !== 0) return "Required";
      const n = Number(v);
      if (n < 21 || n > 100) return "FiO₂ must be 21–100% (room air is 21%)";
      return null;
    },
  },
  adverse_effects:  { required: (fd) => fd.surfactant_required === "Yes", type: "toggle" },
  adverse_type:     { required: (fd) => fd.adverse_effects === "Yes", type: "pill" },
  adverse_type_other:{ required: (fd) => Array.isArray(fd.adverse_type) && fd.adverse_type.includes("Other"), type: "text",
    validate: v => /^[A-Za-z\s]+$/.test(v) ? null : "Only alphabets allowed" },

  // LISA — catheter type: Infant feeding tube / LISA catheter / Other
  lisa_catheter_type: { required: (fd) => fd.surfactant_method === "LISA", type: "toggle" },
  lisa_catheter_other: { required: (fd) => fd.lisa_catheter_type === "Other", type: "text",
    validate: v => /^[A-Za-z\s]+$/.test(v) ? null : "Only alphabets allowed" },
  device_assistance:  { required: (fd) => fd.surfactant_method === "LISA", type: "toggle" },
  device_type:        { required: (fd) => fd.device_assistance === "Yes", type: "toggle" },
  device_type_other:  { required: (fd) => fd.device_type === "Other", type: "text",
    validate: v => /^[A-Za-z\s]+$/.test(v) ? null : "Only alphabets allowed" },

  // Respiratory
  early_cpap:            { required: true, type: "toggle" },
  humidified_gas:        { required: true, type: "toggle" },
  intubation_after_resus:{ required: true, type: "toggle" },
  max_fio2_1hr: {
    required: true, type: "number",
    validate: v => {
      if (!v && v !== 0) return "Required";
      const n = Number(v);
      if (n < 21 || n > 100) return "FiO₂ must be 21–100% (room air is 21%)";
      return null;
    },
  },

  // Caffeine — loading dose required, maintenance optional
  caffeine: { required: true, type: "toggle" },
  caffeine_loading: { required: (fd) => fd.caffeine === "Yes", type: "toggle" },
  caffeine_loading_abs: {
    required: (fd) => fd.caffeine === "Yes" && fd.caffeine_loading === "Yes", type: "number",
    validate: (v, fd) => {
      if (!v) return "Required";
      const n = Number(v);
      if (n <= 0) return "Dose must be greater than 0";
      const kg = Number(fd?.birth_weight) / 1000;
      if (kg > 0) {
        const mpk = n / kg;
        if (mpk < 10 || mpk > 25) {
          return { msg: `Outside recommended loading dose (10–25 mg/kg; typical 20 mg/kg) — currently ${mpk.toFixed(1)} mg/kg`, level: "warn" };
        }
      }
      return null;
    },
  },
  caffeine_maint_abs: {
    required: (fd) => fd.caffeine === "Yes" && fd.caffeine_loading === "Yes", type: "number",
    validate: (v, fd) => {
      if (!v) return null;
      const n = Number(v);
      if (n <= 0) return "Dose must be greater than 0";
      const kg = Number(fd?.birth_weight) / 1000;
      if (kg > 0) {
        const mpk = n / kg;
        if (mpk < 5 || mpk > 10) {
          return { msg: `Outside recommended maintenance dose (5–10 mg/kg) — currently ${mpk.toFixed(1)} mg/kg`, level: "warn" };
        }
      }
      return null;
    },
  },
  caffeine_date: {
    required: (fd) => fd.caffeine === "Yes" && fd.caffeine_loading === "Yes", type: "date",
    validate: (v, fd) => calendarDateError(v, { minYmd: fd?.date_of_birth }),
  },

  caffeine_maint_frequency: {
    required: (fd) => !!fd.caffeine_maint_abs, type: "toggle",
  },

  // KMC
  immediate_kmc: { required: true, type: "toggle" },

  transferred_out_day1: { required: true, type: "toggle" },
  transferred_out_location: {
    required: (fd) => fd.transferred_out_day1 === "Yes",
    type: "pill",
  },

  date: {
    required: true, type: "date",
    validate: (v, fd) => calendarDateError(v, { minYmd: fd?.date_of_birth }),
  },

  // Completion
  completed_by: { required: true, type: "select" },
};

/* Returns: null | { level: "error"|"warn"|"ok", msg: string } */
function validateField(name, value, formData) {
  const rule = RULES[name];
  if (!rule) return null;

  const isRequired = typeof rule.required === "function"
    ? rule.required(formData) : rule.required;

  const isEmpty = value === "" || value === null || value === undefined
    || (Array.isArray(value) && value.length === 0);

  // Not applicable
  if (!isRequired && isEmpty) return null;

  // Required check
  if (isRequired && isEmpty) {
    if (rule.type === "toggle" || rule.type === "pill")
      return { level: "error", msg: "Please select an option" };
    return { level: "error", msg: "Required" };
  }

  // Custom validate
  if (rule.validate && value !== "" && value !== null) {
    const result = rule.validate(value, formData);
    if (!result) return { level: "ok", msg: "" };
    if (typeof result === "string") return { level: "error", msg: result };
    return { level: result.level, msg: result.msg };
  }

  return { level: "ok", msg: "" };
}

function validateForm(formData) {
  const errs = {};
  for (const name of Object.keys(RULES)) {
    const result = validateField(name, formData[name], formData);
    if (result && result.level === "error") errs[name] = result.msg;
  }
  return errs;
}

/* Keep 1 (a) letters lowercase while CRF labels stay uppercase. */
function withCrfSubnum(label) {
  if (typeof label !== "string") return label;
  const re = /(\d+) \(([a-k])\)/g;
  const parts = [];
  let last = 0;
  let m;
  while ((m = re.exec(label))) {
    if (m.index > last) parts.push(label.slice(last, m.index));
    parts.push(m[1], " (", <span className="crf-subnum" key={m.index}>{m[2]}</span>, ")");
    last = m.index + m[0].length;
  }
  if (!parts.length) return label;
  if (last < label.length) parts.push(label.slice(last));
  return parts;
}

/* ── Status-aware field wrapper ── */
function FieldWrap({ name, formData, touched, children, label, required, className = "" }) {
  const result = touched[name] ? validateField(name, formData[name], formData) : null;
  const level  = result?.level;
  let wrapClass = "fv-wrap";
  if (level === "ok")    wrapClass += " fv-ok";
  if (level === "warn")  wrapClass += " fv-warn";
  if (level === "error") wrapClass += " fv-error";

  const toggleError = level === "error";
  const kids = React.Children.map(children, (child) => {
    if (!React.isValidElement(child) || child.type !== SegmentedToggle) return child;
    return React.cloneElement(child, { error: toggleError || child.props.error });
  });

  return (
    <div className={`form-group ${wrapClass}${className ? ` ${className}` : ""}`}>
      {label && (
        <label>
          {typeof label === "string" ? withCrfSubnum(label) : label}
          {required && <span className="required"> *</span>}
          {level === "ok"    && <CheckCircle   size={12} className="fv-icon fv-icon-ok"   />}
          {level === "warn"  && <AlertTriangle size={12} className="fv-icon fv-icon-warn" />}
          {level === "error" && <XCircle       size={12} className="fv-icon fv-icon-err"  />}
        </label>
      )}
      {kids}
      {result?.msg && (
        <div className={`fv-msg fv-msg-${level}`}>{result.msg}</div>
      )}
    </div>
  );
}

const UnitInput = ({ name, value, onChange, onBlur, readOnly, unit, error, warn, className="" }) => {
  /* Spinner buttons are ~28px wide on most browsers.
     Add enough right padding so the unit label never overlaps them. */
  const unitWidth = unit === "cmH₂O" ? 72 : unit === "mg/kg" ? 64 : unit === "mg" ? 42 : 40;
  return (
    <div style={{ position: "relative" }}>
      <input type="number" name={name} value={value || ""} readOnly={readOnly}
        onChange={onChange} onBlur={onBlur}
        className={`emr-input${error ? " fv-input-error" : warn ? " fv-input-warn" : value ? " fv-input-ok" : ""} ${className}`}
        style={{ paddingRight: unitWidth }} />
      <span style={{
        position: "absolute", right: 32, top: "50%", transform: "translateY(-50%)",
        fontSize: 11, color: "#94a3b8", fontWeight: 600, pointerEvents: "none",
        userSelect: "none",
      }}>{unit}</span>
    </div>
  );
};

const deriveGrowthStatus = (centile) => {
  if (centile === "" || centile === null || centile === undefined) return { growth_status: "", sga_centile: "" };
  if (centile === "<3rd centile") return { growth_status: "SGA", sga_centile: "<3rd" };
  const n = Number(centile);
  if (Number.isNaN(n)) return { growth_status: "", sga_centile: "" };
  if (n < 3) return { growth_status: "SGA", sga_centile: "<3rd" };
  if (n < 10) return { growth_status: "SGA", sga_centile: "<10th" };
  if (n > 90) return { growth_status: "LGA", sga_centile: "" };
  return { growth_status: "AGA", sga_centile: "" };
};

/** Same auto-value Form B writes for intrauterine_centile, then Form D SGA/AGA/LGA buckets. */
const growthFromIntergrowth = (weightGrams, weeks, days, gender) => {
  const weightKg = Number(weightGrams) / 1000;
  const w = Number(weeks);
  const d = Number(days);
  const calc = calculateVeryPretermBirthWeightCentile({
    weightGrams: Number(weightGrams),
    weeks: w,
    days: d,
    sex: gender,
  });
  if (!calc) return { growth_status: "", sga_centile: "", unresolvable: true, result: null };
  const autoValue = calc.centileFormatted;
  return { ...deriveGrowthStatus(autoValue), unresolvable: false, result: calc };
};

const INTERGROWTH_MANUAL_HINT =
  "Auto-fills once gestational age, birth weight and gender (Male/Female) are entered — covers 24+0–32+6 weeks only";

const toggleListValue = (value, item) => {
  const current = value ? value.split(",").map(s => s.trim()).filter(Boolean) : [];
  const next = current.includes(item)
    ? current.filter(v => v !== item)
    : [...current, item];
  return next.join(", ");
};

const totalGestationDays = (weeks, days) => {
  if (weeks === "" || weeks === null || weeks === undefined) return null;
  if (days === "" || days === null || days === undefined) return null;
  const w = Number(weeks);
  const d = Number(days);
  if (Number.isNaN(w) || Number.isNaN(d)) return null;
  return w * 7 + d;
};

/** Postnatal day 1 = date of birth. Form B Q11 is screening GA; Q12
 *  (gestation_rand_*) is GA at birth / randomization. */
const pd1GestationFromBirth = (b = {}) => {
  const hasRand = b?.gestation_rand_weeks != null && b.gestation_rand_weeks !== "";
  if (hasRand) {
    return {
      weeks: b.gestation_rand_weeks,
      days: b.gestation_rand_days ?? 0,
    };
  }
  return {
    weeks: b?.original_gestation_weeks ?? b?.gestation_weeks ?? "",
    days: b?.original_gestation_days ?? b?.gestation_days ?? "",
  };
};

export default function FormD() {
  const { enrollmentId } = useParams();
  const location  = useLocation();
  const navigate  = useNavigate();
  const { markFormCompleted, unmarkFormCompleted } = useFormProgress();
  const { updatePatientData } = usePatient();

  const [isSaved,   setIsSaved]   = useState(false);
  const [isEditing, setIsEditing] = useState(false);
  const editBaselineRef = useRef(null);
  // Form B 29. Endotracheal intubation ("Yes"/"No"/"" if not asked there).
  // 9. ET intubation for resuscitation should agree with it (PI 2026-12-08);
  // the ref keeps Save from asking twice for the same answer.
  const [formBIntubation, setFormBIntubation] = useState("");
  const etCheckedRef = useRef("");
  const surfMethodCheckedRef = useRef("");
  const [message,   setMessage]   = useState("");
  const [showSaveSuccess, setShowSaveSuccess] = useState(false);
  const [touched,   setTouched]   = useState({});
  const [submitErrors, setSubmitErrors] = useState([]);
  const [autoSaveStatus, setAutoSaveStatus] = useState("idle");
  const [lastSaved,      setLastSaved]      = useState(null);
  const [isDirty,        setIsDirty]        = useState(false);
  const [isOnline,       setIsOnline]       = useState(navigator.onLine);
  const [roster, setRoster] = useState([]);
  const [rosterReady, setRosterReady] = useState(false);
  const [pdfScreeningId, setPdfScreeningId] = useState("");
  const autoSaveTimer  = useRef(null);
  const firstErrRef = useRef(null);

  // Popup shown when an NBS re-assessment differs from the previously
  // recorded GA by more than 2 weeks. gaDiffDismissedFor remembers which
  // exact entered value the user already acknowledged, so editing the
  // weeks/days further (a genuinely new value) can prompt again, but
  // re-rendering with the same value they already dismissed does not nag.
  const [showGaDiffModal, setShowGaDiffModal] = useState(false);
  const gaDiffDismissedFor = useRef(null);
  const lastNonNbsMethodRef = useRef("USG");
  const formBGrowthRef = useRef({ growth_status: "", sga_centile: "" });
  const lastAutoGrowthRef = useRef(null);
  // Snapshot of NBS weeks/days as loaded from a saved record. While the
  // on-screen GA still matches this, do not overwrite saved growth_status.
  const loadedNbsGaRef = useRef(null);

  const isFieldEditable = true; // Form D is always editable

  const emptyFormD = () => ({
    enrollment_id: "", gestation_weeks: "", gestation_days: "",
    original_gestation_weeks: "", original_gestation_days: "",
    annual_number: "", baby_name: "", baby_uid: "", birth_weight: "", site_name: "",
    ga_method: "", gender: "", growth_status: "", sga_centile: "",
    plastic_wrap: "", remained_intubated: "", et_intubation: "", labored_breathing: "",
    surfactant_required: "", surfactant_brand_other: "", surfactant_indication: "",
    cpap_cm: "", fio2_percent: "", surfactant_method: "", lus_score: "",
    premedication_given: "", premedication_drugs: "", premedication_other: "",
    lisa_catheter: "", lisa_catheter_type: "", lisa_catheter_other: "",
    device_assistance: "", device_type: "",
    surfactant_brand: "", surfactant_dose: "", adverse_effects: "",
    adverse_type: [], adverse_type_other: "", mode_of_support: [],
    early_cpap: "", humidified_gas: "", max_fio2_1hr: "",
    caffeine: "", caffeine_dose: "", intubation_after_resus: "",
    immediate_kmc: "", transferred_out_day1: "", transferred_out_location: "",
    device_type_other: "",
    caffeine_loading: "", caffeine_loading_abs: "", caffeine_maint_abs: "",
    caffeine_date: "", caffeine_time: "", caffeine_maint_frequency: "",
    completed_by: "", designation: "", date: "",
    date_of_birth: "",
  });

  // Saved copy this page holds; sent with every save (utils/rowVersion.js).
  const rowVersionRef = useRef(NO_SAVED_FORM);
  const [formData, setFormData] = useState(emptyFormD);

  const touch = (name) => setTouched(p => ({ ...p, [name]: true }));

  /* ── handleChange: mark touched, update state ── */
  const handleChange = (e) => {
    const { name, value } = e.target;
    touch(name);
    if (!isSaved || isEditing) setIsDirty(true);
    setFormData(prev => {
      let updated = { ...prev, [name]: value };
      if (name === "et_intubation" && value === "No") updated.remained_intubated = "";
      if (name === "surfactant_indication" && !["LUS based", "Both"].includes(value)) updated.lus_score = "";
      return updated;
    });
  };

  const handleToggle = (name, value) => {
    touch(name);
    if (!isSaved || isEditing) setIsDirty(true);
    setFormData(prev => {
      let updated = { ...prev, [name]: value };
      if (name === "et_intubation" && value === "No") updated.remained_intubated = "";
      if (name === "surfactant_indication" && !["LUS based", "Both"].includes(value)) updated.lus_score = "";
      // 15 follows 9 (a) (PI 2026-12-08): remained intubated = Yes means
      // 15 is Yes and locked; when that stops being true, 15 is asked again.
      if (stayedIntubated(updated)) updated.intubation_after_resus = "Yes";
      else if (stayedIntubated(prev)) updated.intubation_after_resus = "";
      if (name === "surfactant_method" && value !== "InSurE") {
        updated.premedication_given = "";
        updated.premedication_drugs = "";
        updated.premedication_other = "";
      }
      if (name === "surfactant_method" && value !== "LISA") {
        updated.lisa_catheter_type = "";
        updated.lisa_catheter_other = "";
        updated.device_assistance = "";
        updated.device_type = "";
        updated.device_type_other = "";
      }
      if (name === "lisa_catheter_type" && value !== "Other") {
        updated.lisa_catheter_other = "";
      }
      if (name === "premedication_given" && value !== "Yes") {
        updated.premedication_drugs = "";
        updated.premedication_other = "";
      }
      if (name === "caffeine_loading" && value !== "Yes") {
        updated.caffeine_loading_abs = "";
        updated.caffeine_maint_abs = "";
        updated.caffeine_date = "";
        updated.caffeine_time = "";
        updated.caffeine_maint_frequency = "";
      }
      if (name === "caffeine" && value !== "Yes") {
        updated.caffeine_loading = "";
        updated.caffeine_loading_abs = "";
        updated.caffeine_maint_abs = "";
        updated.caffeine_date = "";
        updated.caffeine_time = "";
        updated.caffeine_maint_frequency = "";
      }
      if (name === "transferred_out_day1" && value !== "Yes") {
        updated.transferred_out_location = "";
      }
      return updated;
    });
  };

  const yesNoToBool = (v) => {
    if (v === "Yes") return true;
    if (v === "No")  return false;
    return null;
  };

  const handleModeChange = (mode) => {
    setFormData(prev => ({
      ...prev,
      mode_of_support: prev.mode_of_support?.includes(mode)
        ? prev.mode_of_support.filter(i => i !== mode)
        : [...(prev.mode_of_support || []), mode],
    }));
  };

  const handleAdverseTypeChange = (type) => {
    setFormData(prev => {
      const isSelected = prev.adverse_type?.includes(type);
      const next = isSelected
        ? prev.adverse_type.filter(i => i !== type)
        : [...(prev.adverse_type || []), type];
      // Clear the free-text "specify" field if "Other" gets deselected
      return {
        ...prev,
        adverse_type: next,
        adverse_type_other: (type === "Other" && isSelected) ? "" : prev.adverse_type_other,
      };
    });
  };

  const num = (v) => (v === "" || v === undefined) ? null : Number(v);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await api.get("/users/roster");
        const rows = Array.isArray(res.data) ? res.data.filter(r => r && r.full_name) : [];
        if (!cancelled) setRoster(rows);
      } catch (_) {
        if (!cancelled) setRoster([]);
      } finally {
        if (!cancelled) setRosterReady(true);
      }
    })();
    return () => { cancelled = true; };
  }, []);

  /* ── Phase 1: load Form B identification + PII name
     Phase 2: load saved postnatal-day1 record and restore ALL fields ── */
  useEffect(() => {
    if (!enrollmentId) return;

    // Wipe previous patient's Form D from memory immediately. Merging onto
    // leftover state left surfactant/golden-hour answers from baby A on baby B
    // when B had no Form D row yet — and dirty autosave then wrote that leak.
    setIsRecordSaved(false);
    setIsSaved(false);
    setIsDirty(false);
    setTouched({});
    setSubmitErrors([]);
    setFormData(emptyFormD());
    setPdfScreeningId("");
    lastNonNbsMethodRef.current = "USG";
    formBGrowthRef.current = { growth_status: "", sga_centile: "" };
    lastAutoGrowthRef.current = null;
    loadedNbsGaRef.current = null;
    gaDiffDismissedFor.current = null;

    let cancelled = false;
    const loadData = async () => {
      let pd1Weeks = "";
      let pd1Days = "";
      let siteName = "";
      try {
        // ── Form B: identification fields (readonly) ──
        const res = await api.get(`/birth-resuscitation/${enrollmentId}`);
        if (cancelled) return;
        const b = res?.data || {};
        setFormBIntubation(b.intubation === true ? "Yes" : b.intubation === false ? "No" : "");
        let motherName = "";
        let screeningId = b?.screening_id;
        if (!screeningId) {
          try {
            const ownScreening = await api.get(`/screenings/by-enrollment/${enrollmentId}`);
            screeningId = ownScreening.data?.screening_id;
          } catch (_) {}
        }
        if (screeningId) setPdfScreeningId(screeningId);
        if (screeningId) {
          try {
            const piiRes = await api.get(`/pii/screening/${screeningId}`);
            const pii = piiRes.data || {};
            const first = pii.mother_first_name || pii.mother_name_first || "";
            const last  = pii.mother_surname    || pii.mother_name_surname || "";
            motherName  = `${first} ${last}`.trim();
          } catch (_) {}
          try {
            const siteRes = await api.get(`/screenings/by-screening-id/${screeningId}`);
            siteName = siteRes.data?.site_name || "";
          } catch (_) {}
        }
        if (!motherName)
          motherName = `${b?.mother_name_first || ""} ${b?.mother_name_surname || ""}`.trim();
        const growth = deriveGrowthStatus(b?.intrauterine_centile);
        formBGrowthRef.current = {
          growth_status: growth.growth_status || "",
          sga_centile: growth.sga_centile || "",
        };
        const pd1 = pd1GestationFromBirth(b);
        pd1Weeks = pd1.weeks === "" || pd1.weeks == null ? "" : String(pd1.weeks);
        pd1Days = pd1.weeks === "" || pd1.weeks == null ? "" : String(pd1.days ?? 0);

        setFormData({
          ...emptyFormD(),
          enrollment_id:   b?.enrollment_id || enrollmentId,
          annual_number:   formDSecondIdFromBirthB(b, siteName),
          gestation_weeks: pd1Weeks,
          gestation_days:  pd1Days,
          original_gestation_weeks: pd1Weeks,
          original_gestation_days:  pd1Days,
          birth_weight:    b?.birth_weight    || "",
          baby_uid:        b?.baby_uid        || "",
          gender:          b?.gender || "",
          growth_status:   growth.growth_status || "",
          sga_centile:     growth.sga_centile || "",
          baby_name:       motherName ? `Baby of ${motherName}` : "",
          site_name:       siteName,
          date_of_birth:   b?.date_of_birth ? String(b.date_of_birth).slice(0, 10) : "",
        });
      } catch (err) { console.log("❌ No Form B data found", err); }

      // ── Form D: load saved postnatal-day1 record ──
      try {
        const dRes = await api.get(`/postnatal-day1/${enrollmentId}`);
        rowVersionRef.current = rowVersionOf(dRes.data);
        if (cancelled) return;
        const d = dRes?.data || {};

        const fromBool = (v) => v === true ? "Yes" : v === false ? "No" : "";
        const modeArray = d.mode_of_support
          ? d.mode_of_support.split(",").map(s => s.trim()).filter(Boolean)
          : [];
        const adverseTypeArray = d.adverse_type
          ? d.adverse_type.split(",").map(s => s.trim()).filter(Boolean)
          : [];

        setFormData(prev => ({
          ...prev,
          annual_number:   d.annual_number   || prev.annual_number,
          baby_name:       d.baby_name       || prev.baby_name,
          // NBS is a nurse-entered postnatal assessment — keep it.
          // USG/LMP carry-over is postnatal day 1 (Form B Q12), not screening.
          gestation_weeks: d.ga_method === "NBS" && d.gestation_weeks != null
            ? String(d.gestation_weeks)
            : (pd1Weeks !== "" ? pd1Weeks : prev.gestation_weeks),
          gestation_days: d.ga_method === "NBS" && d.gestation_days != null
            ? String(d.gestation_days)
            : (pd1Weeks !== "" ? pd1Days : prev.gestation_days),
          original_gestation_weeks: pd1Weeks !== "" ? pd1Weeks : prev.original_gestation_weeks,
          original_gestation_days:  pd1Weeks !== "" ? pd1Days : prev.original_gestation_days,
          ga_method:       d.ga_method       || "",
          gender:          d.gender          || prev.gender,
          growth_status:   d.growth_status   || prev.growth_status,
          sga_centile:     d.sga_centile     || prev.sga_centile,

          plastic_wrap:       fromBool(d.plastic_wrap),
          et_intubation:      fromBool(d.et_intubation),
          remained_intubated: fromBool(d.remained_intubated),
          labored_breathing:  fromBool(d.labored_breathing),

          surfactant_required:   fromBool(d.surfactant_required),
          surfactant_indication: d.surfactant_indication || "",
          lus_score:             d.lus_score     != null ? String(d.lus_score)     : "",
          cpap_cm:               d.cpap_cm       != null ? String(d.cpap_cm)       : "",
          fio2_percent:          d.fio2_percent  != null ? String(d.fio2_percent)  : "",
          surfactant_method:     d.surfactant_method    || "",
          surfactant_brand:      d.surfactant_brand     || "",
          surfactant_brand_other:d.surfactant_brand_other || "",
          surfactant_dose:       d.surfactant_dose != null ? String(d.surfactant_dose) : "",
          mode_of_support:       modeArray,
          premedication_given:   fromBool(d.premedication_given),
          premedication_drugs:   d.premedication_drugs || "",
          premedication_other:   d.premedication_other || "",

          lisa_catheter: d.lisa_catheter || "",
          lisa_catheter_type: d.lisa_catheter_type || "",
          lisa_catheter_other: d.lisa_catheter_other || "",
          device_assistance:  fromBool(d.device_assistance),
          // "Other" is saved as the typed device name (payload below): map a
          // name that is not a listed device back to Other + its text, or the
          // reopened form showed no choice (audit 2026-12-07).
          ...(d.device_type && !LISA_DEVICES.includes(d.device_type)
            ? { device_type: "Other", device_type_other: d.device_type_other || d.device_type }
            : { device_type: d.device_type || "", device_type_other: d.device_type_other || "" }),

          adverse_effects:    fromBool(d.adverse_effects),
          adverse_type:       adverseTypeArray,
          adverse_type_other: d.adverse_type_other || "",

          early_cpap:             fromBool(d.early_cpap),
          humidified_gas:         fromBool(d.humidified_gas),
          max_fio2_1hr:           d.max_fio2_1hr != null ? String(d.max_fio2_1hr) : "",
          intubation_after_resus: stayedIntubated({
            et_intubation: fromBool(d.et_intubation),
            remained_intubated: fromBool(d.remained_intubated),
          }) ? "Yes" : fromBool(d.intubation_after_resus),
          immediate_kmc:          fromBool(d.immediate_kmc),
          transferred_out_day1:   fromBool(d.transferred_out_day1),
          transferred_out_location: fromBool(d.transferred_out_day1) === "Yes"
            ? normalizeHelperLocation(d.transferred_out_location, {
                enrollmentId,
                site: siteName || prev.site_name,
              })
            : "",

          caffeine:            fromBool(d.caffeine) || (
            fromBool(d.caffeine_loading) === "Yes" ? "Yes"
            : fromBool(d.caffeine_loading) === "No" ? "No"
            : ""
          ),
          caffeine_dose:       d.caffeine_dose != null ? String(d.caffeine_dose) : "",
          caffeine_loading:    fromBool(d.caffeine_loading),
          caffeine_loading_abs:d.caffeine_loading_abs != null ? String(d.caffeine_loading_abs) : "",
          caffeine_maint_abs:  d.caffeine_maint_abs  != null ? String(d.caffeine_maint_abs)  : "",
          caffeine_date:       d.caffeine_date || "",
          caffeine_time:       d.caffeine_time || "",
          caffeine_maint_frequency: d.caffeine_maint_frequency === "BID" ? "BD" : (d.caffeine_maint_frequency || ""),

          completed_by: d.completed_by || "",
          designation:  d.designation  || "",
          date:         d.completion_date || "",
        }));

        setIsRecordSaved(true);
        setIsSaved(true);
        if (d.ga_method && d.ga_method !== "NBS") lastNonNbsMethodRef.current = d.ga_method;
        if (d.ga_method === "NBS") {
          loadedNbsGaRef.current = {
            weeks: d.gestation_weeks != null ? String(d.gestation_weeks) : "",
            days: d.gestation_days != null ? String(d.gestation_days) : "",
          };
        } else {
          loadedNbsGaRef.current = null;
          formBGrowthRef.current = {
            growth_status: d.growth_status || formBGrowthRef.current.growth_status,
            sga_centile: d.sga_centile || formBGrowthRef.current.sga_centile,
          };
        }
      } catch (err) {
        if (err?.response?.status !== 404)
          console.log("❌ Error loading Form D data", err);
      } finally {
        if (!cancelled) setIsDirty(false);
      }
    };
    loadData();
    return () => { cancelled = true; };
  }, [enrollmentId]);

  /* Intra-uterine growth: carry Form B when GA is unchanged. Recalculate live
     from INTERGROWTH-21st (same classifier as Form B field 14) only after a
     genuine NBS weeks/days edit — not when opening a saved NBS record. */
  useEffect(() => {
    if (formData.ga_method !== "NBS") return;
    const snap = loadedNbsGaRef.current;
    if (
      snap &&
      String(formData.gestation_weeks ?? "") === snap.weeks &&
      String(formData.gestation_days ?? "") === snap.days
    ) {
      return;
    }
    const next = growthFromIntergrowth(
      formData.birth_weight, formData.gestation_weeks, formData.gestation_days, formData.gender
    );
    if (next.unresolvable) {
      const currentKey = `${formData.growth_status}|${formData.sga_centile}`;
      const wasAuto = lastAutoGrowthRef.current && currentKey === lastAutoGrowthRef.current;
      if (wasAuto) {
        setFormData(p => ({ ...p, growth_status: "", sga_centile: "" }));
      }
      lastAutoGrowthRef.current = null;
      return;
    }
    const autoKey = `${next.growth_status}|${next.sga_centile}`;
    if (`${formData.growth_status}|${formData.sga_centile}` !== autoKey) {
      setFormData(p => ({ ...p, growth_status: next.growth_status, sga_centile: next.sga_centile }));
    }
    lastAutoGrowthRef.current = autoKey;
  }, [
    formData.birth_weight,
    formData.gender,
    formData.gestation_weeks,
    formData.gestation_days,
    formData.ga_method,
  ]);

  /* ── Online / Offline ── */
  useEffect(() => {
    const on  = () => setIsOnline(true);
    const off = () => setIsOnline(false);
    window.addEventListener("online",  on);
    window.addEventListener("offline", off);
    return () => { window.removeEventListener("online", on); window.removeEventListener("offline", off); };
  }, []);

  /* ── beforeunload ── */
  useEffect(() => {
    const h = e => { if (!isDirty) return; e.preventDefault(); e.returnValue = ""; };
    window.addEventListener("beforeunload", h);
    return () => window.removeEventListener("beforeunload", h);
  }, [isDirty]);

  /* ── Relative time helper ── */
  const relT = relativeTime;

  // Track whether a DB record exists (for PUT vs POST) separately from form lock
  const [isRecordSaved, setIsRecordSaved] = useState(false);

  /* ── Auto-save every 10s (only when dirty — never create empty shells) ── */
  const autoSave = useCallback(async () => {
    if (isSaved) return;
    if (!formData.enrollment_id || !navigator.onLine || !isDirty) return;
    setAutoSaveStatus("saving");
    try {
      const payload = buildAutoPayload();
      if (isRecordSaved) {
        await saveWithVersion(rowVersionRef, (cfg) => api.put(`/postnatal-day1/${formData.enrollment_id}`, payload, cfg));
      } else {
        await saveWithVersion(rowVersionRef, (cfg) => api.post("/postnatal-day1/", payload, cfg));
        setIsRecordSaved(true);
      }
      setAutoSaveStatus("saved");
      setLastSaved(new Date()); setIsDirty(false);
      setTimeout(() => setAutoSaveStatus("idle"), 2500);
    } catch {
      setAutoSaveStatus("error");
      setTimeout(() => setAutoSaveStatus("idle"), 3000);
    }
  }, [formData, isRecordSaved, isDirty, isSaved, isEditing]); // eslint-disable-line

  useEffect(() => {
    clearInterval(autoSaveTimer.current);
    autoSaveTimer.current = setInterval(autoSave, 10000);
    return () => clearInterval(autoSaveTimer.current);
  }, [autoSave]);

  /* ── Save for Later (skip validation, never locks form) ── */
  const saveForLater = async () => {
    setMessage("");
    try {
      const payload = buildAutoPayload();
      if (isRecordSaved) {
        await saveWithVersion(rowVersionRef, (cfg) => api.put(`/postnatal-day1/${formData.enrollment_id}`, payload, cfg));
      } else {
        await saveWithVersion(rowVersionRef, (cfg) => api.post("/postnatal-day1/", payload, cfg));
        setIsRecordSaved(true);
      }
      setLastSaved(new Date()); setIsDirty(false);
      setAutoSaveStatus("saved");
      setTimeout(() => setAutoSaveStatus("idle"), 2500);
      setMessage("💾 Draft saved — return any time to complete");
      setTimeout(() => setMessage(""), 3000);
    } catch (err) {
      setMessage("❌ Draft save failed — " + (err?.response?.data?.detail || err.message));
    }
  };

  useRegisterActiveFormSession(isDirty, saveForLater);

  const handlePrevious = async () => {
    if (isDirty) {
      try { await saveForLater(); } catch (err) { console.error("Save before back failed:", err); }
    }
    navigate(`/form-c/${enrollmentId}`);
  };

  /* ── Payload builder (shared by save, auto-save, save-for-later) ── */
  // Surfactant details are saved only while Surfactant = Yes (and each
  // sub-detail only while its own answer shows it): the form hides them but
  // kept the old answers, so Surfactant Yes -> No still saved the brand,
  // dose, method... (audit 2026-12-07). Stale values go on the next save.
  const surf = formData.surfactant_required === "Yes";
  const insure = surf && formData.surfactant_method === "InSurE";
  const premed = insure && formData.premedication_given === "Yes";
  const lisa = surf && formData.surfactant_method === "LISA";
  const device = lisa && formData.device_assistance === "Yes";
  const adverse = surf && formData.adverse_effects === "Yes";
  const buildAutoPayload = useCallback((forSave = false) => ({
    enrollment_id:      formData.enrollment_id,
    gestation_weeks:    num(formData.gestation_weeks),
    gestation_days:     num(formData.gestation_days),
    annual_number:      formData.annual_number,
    baby_name:          formData.baby_name,
    baby_uid:           formData.baby_uid,
    birth_weight:       num(formData.birth_weight),
    ga_method:          formData.ga_method || null,
    gender:             formData.gender || null,
    growth_status:      formData.growth_status || null,
    sga_centile:        formData.sga_centile || null,
    plastic_wrap:       yesNoToBool(formData.plastic_wrap),
    remained_intubated: formData.et_intubation === "Yes" ? yesNoToBool(formData.remained_intubated) : null,
    et_intubation:      yesNoToBool(formData.et_intubation),
    labored_breathing:  yesNoToBool(formData.labored_breathing),
    surfactant_required:   yesNoToBool(formData.surfactant_required),
    surfactant_indication: surf ? formData.surfactant_indication : null,
    lus_score: surf && ["LUS based", "Both"].includes(formData.surfactant_indication)
      && /^\d+$/.test(String(formData.lus_score)) && Number(formData.lus_score) >= 1 && Number(formData.lus_score) <= 18
      ? Number(formData.lus_score) : null,
    cpap_cm:     surf ? num(formData.cpap_cm) : null,
    fio2_percent: surf ? num(formData.fio2_percent) : null,
    surfactant_method: surf ? formData.surfactant_method : null,
    premedication_given: insure ? yesNoToBool(formData.premedication_given) : null,
    premedication_drugs: premed ? formData.premedication_drugs : null,
    premedication_other: premed ? formData.premedication_other : null,
    surfactant_brand:  surf ? formData.surfactant_brand : null,
    surfactant_dose:   surf ? num(formData.surfactant_dose) : null,
    adverse_effects:   surf ? yesNoToBool(formData.adverse_effects) : null,
    adverse_type:      adverse ? formData.adverse_type.join(", ") : null,
    early_cpap:        yesNoToBool(formData.early_cpap),
    humidified_gas:    yesNoToBool(formData.humidified_gas),
    max_fio2_1hr:      num(formData.max_fio2_1hr),
    surfactant_brand_other: surf && formData.surfactant_brand === "Other" ? formData.surfactant_brand_other : null,
    lisa_catheter: formData.lisa_catheter,
    lisa_catheter_type: lisa ? formData.lisa_catheter_type : null,
    lisa_catheter_other: lisa && formData.lisa_catheter_type === "Other" ? (formData.lisa_catheter_other || null) : null,
    device_assistance:  lisa ? yesNoToBool(formData.device_assistance) : null,
    device_type: !device ? null
      : formData.device_type === "Other" ? formData.device_type_other : formData.device_type,
    device_type_other: device && formData.device_type === "Other" ? (formData.device_type_other || null) : null,
    adverse_type_other:  adverse ? formData.adverse_type_other : null,
    mode_of_support:     formData.mode_of_support.join(", "),
    caffeine:            yesNoToBool(formData.caffeine),
    caffeine_dose:       num(formData.caffeine_dose),
    caffeine_loading:    yesNoToBool(formData.caffeine_loading),
    caffeine_loading_abs: num(formData.caffeine_loading_abs),
    caffeine_maint_abs:   num(formData.caffeine_maint_abs),
    caffeine_date:        formData.caffeine_date || null,
    caffeine_time:        formData.caffeine_time || null,
    caffeine_maint_frequency: formData.caffeine_maint_frequency || null,
    intubation_after_resus: yesNoToBool(formData.intubation_after_resus),
    immediate_kmc:          yesNoToBool(formData.immediate_kmc),
    transferred_out_day1:   yesNoToBool(formData.transferred_out_day1),
    transferred_out_location: formData.transferred_out_day1 === "Yes"
      ? (formData.transferred_out_location || null)
      : null,
    completed_by:  formData.completed_by,
    designation:   formData.designation,
    completion_date: formData.date || null,
    ...(forSave
      ? { is_complete: Object.keys(validateForm(formData)).length === 0 }
      : {}),
  }), [formData]); // eslint-disable-line

  /* ── Save logic: unchanged payload ── */
  // Popup for a >2-week NBS/original GA difference. Runs on BLUR (see
  // onBlur on the weeks/days inputs below), not on every keystroke — a
  // live per-keystroke check meant it fired mid-edit on every intermediate
  // digit while someone was retyping the number (e.g. backspacing "28" to
  // "2" then typing "8" back in), which is exactly what was happening.
  const checkGaDiffOnBlur = () => {
    if (formData.ga_method !== "NBS") return;
    const original = totalGestationDays(formData.original_gestation_weeks, formData.original_gestation_days);
    const entered = totalGestationDays(formData.gestation_weeks, formData.gestation_days);
    if (original === null || entered === null || Math.abs(entered - original) <= 14) return;
    if (gaDiffDismissedFor.current !== entered) setShowGaDiffModal(true);
  };

  const dismissGaDiffModal = () => {
    gaDiffDismissedFor.current = totalGestationDays(formData.gestation_weeks, formData.gestation_days);
    setShowGaDiffModal(false);
  };

  const handleSubmit = async (e) => {
    if (e && e.preventDefault) e.preventDefault();

    if (!formData.enrollment_id) {
      setMessage("❌ Enrollment ID missing. Cannot save form.");
      return false;
    }

    // Touch all fields to show all errors
    const allTouched = Object.fromEntries(Object.keys(RULES).map(k => [k, true]));
    setTouched(allTouched);

    // Validate
    const errs = validateForm(formData);
    const errList = Object.entries(errs).map(([k, msg]) => ({ field: k, msg }));
    if (errList.length > 0) {
      setSubmitErrors(errList);
      setTimeout(() => {
        if (firstErrRef.current)
          firstErrRef.current.scrollIntoView({ behavior: "smooth", block: "center" });
      }, 100);
      return false;
    }
    setSubmitErrors([]);

    if (etIntubationConflict && etCheckedRef.current !== formData.et_intubation) {
      if (!window.confirm(
        `9. ET intubation for resuscitation is ${formData.et_intubation}, but Form B `
        + `(29. Endotracheal intubation) is ${formBIntubation}.`
        + "\n\nOK = save as it is, Cancel = go back and check."
      )) {
        document.querySelector(".form-d-page .sequence-warn, .sequence-warn")?.scrollIntoView({ behavior: "smooth", block: "center" });
        return false;
      }
      etCheckedRef.current = formData.et_intubation;
    }

    if (surfMethodConflict && surfMethodCheckedRef.current !== surfMethodPair) {
      if (!window.confirm(
        `Check: ${surfMethodConflict}`
        + "\n\nOK = save as it is, Cancel = go back and check."
      )) {
        document.querySelector(".surf-method-warn")?.scrollIntoView({ behavior: "smooth", block: "center" });
        return false;
      }
      surfMethodCheckedRef.current = surfMethodPair;
    }

    // FIX: this used to be a full copy-pasted duplicate of buildAutoPayload()'s
    // object literal (50+ fields, hand-typed twice) — a maintainability risk
    // where editing one copy and forgetting the other would silently make
    // the "Save" button send different data than autosave. Now both paths
    // build the payload exactly one way.
    const payload = buildAutoPayload(true);
    try {
      if (isRecordSaved) {
        await saveWithVersion(rowVersionRef, (cfg) => api.put(`/postnatal-day1/${formData.enrollment_id}`, payload, cfg));
      } else {
        await saveWithVersion(rowVersionRef, (cfg) => api.post("/postnatal-day1/", payload, cfg));
        setIsRecordSaved(true);
      }
      const originalGa = totalGestationDays(formData.original_gestation_weeks, formData.original_gestation_days);
      const enteredGa = totalGestationDays(formData.gestation_weeks, formData.gestation_days);
      const useNbsGa = formData.ga_method === "NBS"
        && originalGa !== null
        && enteredGa !== null
        && Math.abs(enteredGa - originalGa) > 14;
      updatePatientData({
        completed_by: formData.completed_by,
        designation: formData.designation,
        gestation_weeks: useNbsGa ? formData.gestation_weeks : (formData.original_gestation_weeks || formData.gestation_weeks),
        gestation_days: useNbsGa ? formData.gestation_days : (formData.original_gestation_days || formData.gestation_days),
        gestation_source: useNbsGa ? "Form D NBS" : "Form B",
      });
      if (Object.keys(validateForm(formData)).length === 0) markFormCompleted("form_d");
      else unmarkFormCompleted("form_d");
      setMessage("✅ Form D saved successfully");
      setShowSaveSuccess(true);
      setIsSaved(true); setIsEditing(false);
      editBaselineRef.current = null;
      setLastSaved(new Date()); setIsDirty(false);
      setTimeout(() => setMessage(""), 3000);
      return true;
    } catch (err) {
      console.error("FormD save error:", err.response?.data || err);
      setMessage("❌ Error submitting Form D: " + (err?.response?.data?.detail || err.message));
      return false;
    }
  };

  const handleNext = async () => {
    const ok = await handleSubmit({ preventDefault: () => {} });
    // Only navigate if it saved (no errors, and any check confirmed)
    if (ok) {
      navigate(`/form-e/${formData.enrollment_id}`);
    }
  };

  const nurses = roster.map(r => r.full_name);
  const completedByOptions = completedByNameOptions(roster, formData.completed_by);
  const getDesignation = (name) => designationForCompletedBy(name, roster);
  const handleCompletedByChange = (e) => {
    const name = nameWithoutDr(e.target.value);
    touch("completed_by");
    setFormData(prev => ({ ...prev, completed_by: name, designation: getDesignation(name) }));
  };

  // 9 vs Form B 29: both answered and different (PI 2026-12-08)
  const etIntubationConflict = !!formBIntubation && !!formData.et_intubation
    && formData.et_intubation !== formBIntubation;

  // 9 (a) vs 11 (g) (PI 2026-12-08): a baby who remained intubated usually
  // gets surfactant through the ET tube, not LISA or InSurE; and
  // "Remained intubated" as the method needs 9 (a) = Yes.
  const surfMethodConflict = (() => {
    if (formData.surfactant_required !== "Yes") return "";
    const m = formData.surfactant_method;
    if (formData.remained_intubated === "Yes" && (m === "LISA" || m === "InSurE"))
      return `9 (a) says the baby remained intubated after resus, so surfactant is usually given through the ET tube (Remained intubated), not ${m}.`;
    if (m === "Remained intubated" && formData.et_intubation
        && !(formData.et_intubation === "Yes" && formData.remained_intubated === "Yes"))
      return "11 (g) Method is Remained intubated, but 9 / 9 (a) say the baby was not intubated or did not remain intubated.";
    return "";
  })();
  const surfMethodPair = `${formData.remained_intubated}|${formData.surfactant_method}`;

  // Shorthand for getting validation result for a field
  const vr = (name) => touched[name] ? validateField(name, formData[name], formData) : null;
  const isRequired = (name) => {
    const rule = RULES[name];
    if (!rule) return false;
    return typeof rule.required === "function" ? rule.required(formData) : rule.required;
  };

  // Compute overall form validity for save button state
  const formErrors = validateForm(formData);
  const hasErrors  = Object.keys(formErrors).length > 0;

  const FIELD_LABELS = {
    plastic_wrap: "Plastic Wrap", et_intubation: "ET Intubation",
    ga_method: "Is Gestational Age > 2 weeks different by NBS?", gender: "Gender",
    growth_status: "Intra-uterine Growth Status", sga_centile: "SGA Centile",
    labored_breathing: "Labored Breathing", remained_intubated: "Remained Intubated",
    surfactant_required: "Surfactant Administered", surfactant_indication: "Surfactant Indication",
    lus_score: "LUS score",
    surfactant_method: "Surfactant Method", surfactant_brand: "Surfactant Brand",
    premedication_given: "Premedication Given",
    premedication_drugs: "Premedication Drugs",
    premedication_other: "Premedication Other",
    surfactant_brand_other: "Brand Name", surfactant_dose: "Surfactant Dose",
    cpap_cm: "MAP", fio2_percent: "FiO₂ at Administration",
    adverse_effects: "Adverse Effects", adverse_type: "Adverse Effect Type",
    adverse_type_other: "Adverse Effect — Specify",
    lisa_catheter_type: "LISA Catheter Type", lisa_catheter_other: "LISA Catheter Other",
    device_assistance: "Device Assistance",
    device_type: "Device Type", device_type_other: "Device Type — Specify",
    early_cpap: "Early / DR-CPAP", humidified_gas: "Humidified Gas",
    intubation_after_resus: "Intubation After Resuscitation",
    max_fio2_1hr: "Maximum FiO₂ in first hour after birth",
    caffeine: "Caffeine",
    caffeine_loading: "Loading Dose of Caffeine",
    caffeine_loading_abs: "Caffeine Loading Dose",
    caffeine_maint_abs: "Caffeine Maintenance Dose",
    caffeine_date: "Caffeine Administration Date",
    caffeine_maint_frequency: "Caffeine Maintenance Frequency",
    immediate_kmc: "Immediate KMC",
    transferred_out_day1: "Transferred out on 1st day",
    transferred_out_location: "Location",
    completed_by: "Completed By",
    date: "Completion Date",
  };

  /* ════════════════ RENDER ════════════════ */
  return (
    <>
      {/* Offline banner */}
      {!isOnline && (
        <div className="offline-banner">
          <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            <line x1="1" y1="1" x2="23" y2="23"/>
            <path d="M16.72 11.06A10.94 10.94 0 0 1 19 12.55M5 12.55a10.94 10.94 0 0 1 5.17-2.39M10.71 5.05A16 16 0 0 1 22.56 9M1.42 9a15.91 15.91 0 0 1 4.7-2.88M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01"/>
          </svg>
          You are offline — changes will auto-save when connection returns.
        </div>
      )}

      {isSaved && isEditing && (
        <div className="editing-mode-banner">
          <span className="editing-mode-dot" />
          Editing mode — use Save or Done Editing to discard changes (no auto-save)
        </div>
      )}

      {/* ── Error Summary (on save attempt) ── */}
      {submitErrors.length > 0 && (
        <div className="fv-summary" ref={firstErrRef}>
          <div className="fv-summary__title">
            <AlertCircle size={16} /> Please correct the following issues:
          </div>
          <ul className="fv-summary__list">
            {submitErrors.map(({ field, msg }) => (
              <li key={field}>
                <strong>{FIELD_LABELS[field] || field}:</strong> {msg}
              </li>
            ))}
          </ul>
        </div>
      )}

      <form
        className="screening-form form-d-page"
        onSubmit={handleSubmit}
      >
        <fieldset>
          <div className="form-inner">

            {/* HEADER */}
            <div className="form-header-action-row">
              <div className="form-header-title-area">
                <div className="form-breadcrumb"><Home size={12} /> FORM D</div>
                <h2 className="form-main-title">Day 1 of Postnatal Life</h2>
                <p className="form-main-subtitle">Fill for randomized subjects</p>
              </div>
              <div className="form-header-meta-area">
                {isSaved && <button type="button" className="btn-print-form" onClick={() => printPatientPdf(pdfScreeningId)}>🖨️ Print</button>}
                {isSaved && (
                  <button type="button"
                    className={`btn-edit-form-header${isEditing ? " editing-active" : ""}`}
                    onClick={() => {
                      if (!isEditing) {
                        editBaselineRef.current = cloneFormSnapshot(formData);
                        setIsEditing(true);
                        return;
                      }
                      if (isDirty && editBaselineRef.current) {
                        setFormData(editBaselineRef.current);
                        setIsDirty(false);
                      } else {
                        setIsDirty(false);
                      }
                      editBaselineRef.current = null;
                      setIsEditing(false);
                    }}>
                    {isEditing ? "✓ Done Editing" : "Edit Form"}
                  </button>
                )}
                <div className="screening-id-badge">
                  <span className="id-label">Enrollment ID</span>
                  <span className="id-val">{formData.enrollment_id || "—"}</span>
                </div>
              </div>
            </div>
            <FieldLogicLegend />

            {/* ═══ CARD 1 — IDENTIFICATION ═══ */}
            <div className="form-section card-section">
              <div className="form-section-header">
                <div className="section-title-left"><User size={18} className="section-header-icon" /><h3>D1 · Identification</h3></div>
              </div>
              <div className="form-section-body">
                <div className="form-grid-2">
                  <div className="form-group">
                    <label>1. Enrollment ID</label>
                    <input value={formData.enrollment_id || "—"} readOnly className="readonly-input" />
                  </div>
                  <div className="form-group">
                    <label>2. {formDSecondIdLabel(formData.site_name)} <FieldLogicBadge type="carried" title={formDSecondIdBadgeTitle(formData.site_name)} /></label>
                    <input value={formData.annual_number || ""} readOnly className="readonly-input" />
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-group">
                    <label>3. Baby's UID <FieldLogicBadge type="carried" title="Auto from Form B baby UID — Birth & Resuscitation" /></label>
                    <input value={formData.baby_uid || ""} readOnly className="readonly-input" />
                  </div>
                  <div className="form-group">
                    <label>4. Birth Weight <FieldLogicBadge type="carried" title="From Form B — Birth & Resuscitation" /></label>
                    <div style={{ position:"relative" }}>
                      <input value={formData.birth_weight || ""} readOnly className="readonly-input" style={{ paddingRight:52 }} />
                      <span style={{ position:"absolute",right:12,top:"50%",transform:"translateY(-50%)",fontSize:12,color:"#64748b",fontWeight:600 }}>grams</span>
                    </div>
                  </div>
                </div>

                <div className="form-grid-2">
                  <FieldWrap
                    name="ga_method"
                    className="fd-field-span-2"
                    formData={formData}
                    touched={touched}
                    required={isRequired("ga_method")}
                    label={(
                      <>
                        5. Is Gestational Age &gt; 2 weeks different by NBS?
                        {" "}
                        <FieldLogicBadge type="conditional" title="Yes reveals editable NBS weeks/days; No keeps postnatal day 1 GA" />
                      </>
                    )}
                  >
                    <SegmentedToggle
                      name="ga_method"
                      value={formData.ga_method === "NBS" ? "Yes" : formData.ga_method ? "No" : ""}
                      options={["Yes","No"]}
                      onChange={(_, v) => {
                        const current = formData.ga_method === "NBS" ? "Yes" : formData.ga_method ? "No" : "";
                        if (v === current) return;
                        touch("ga_method");
                        if (!isSaved || isEditing) setIsDirty(true);
                        loadedNbsGaRef.current = null;
                        if (v === "Yes") {
                          setFormData(p => ({ ...p, ga_method: "NBS" }));
                          return;
                        }
                        if (formData.ga_method && formData.ga_method !== "NBS") {
                          lastNonNbsMethodRef.current = formData.ga_method;
                        }
                        const carried = formBGrowthRef.current;
                        lastAutoGrowthRef.current = null;
                        setFormData(p => ({
                          ...p,
                          ga_method: lastNonNbsMethodRef.current || "USG",
                          gestation_weeks: p.original_gestation_weeks,
                          gestation_days: p.original_gestation_days,
                          growth_status: carried.growth_status,
                          sga_centile: carried.sga_centile,
                        }));
                      }}
                      disabled={!isFieldEditable}
                    />
                    {formData.ga_method && formData.ga_method !== "NBS" && (
                      <div className="form-grid-2 ga-weeks-days-row" style={{ marginTop: 8 }}>
                        <div className="form-group">
                          <label>{withCrfSubnum("5 (a) Weeks")} <FieldLogicBadge type="carried" title="From Form B — postnatal day 1 / gestation at randomization" /></label>
                          <input value={formData.gestation_weeks || ""} readOnly className="readonly-input" />
                        </div>
                        <div className="form-group">
                          <label>{withCrfSubnum("5 (b) Days")} <FieldLogicBadge type="carried" title="From Form B — postnatal day 1 / gestation at randomization" /></label>
                          <input value={formData.gestation_days || ""} readOnly className="readonly-input" />
                        </div>
                      </div>
                    )}
                    {formData.ga_method === "NBS" && (
                      <>
                        <div className="fv-msg" style={{ marginTop: 8, color: "#64748b", fontSize: 12 }}>
                          Enter newborn (NBS) gestational age. This value will be the final GA carried forward to subsequent forms when it differs from postnatal day 1 GA by more than 2 weeks.
                        </div>
                        <div className="form-grid-2 ga-weeks-days-row" style={{ marginTop: 8 }}>
                          <FieldWrap name="gestation_weeks"
                            formData={formData} touched={touched}
                            label="5 (a) Weeks" required={isRequired("gestation_weeks")}>
                            <input type="number" name="gestation_weeks" value={formData.gestation_weeks || ""}
                              min="18" max="42" readOnly={!isFieldEditable}
                              className={`emr-input${vr("gestation_weeks")?.level === "error" ? " fv-input-error" : vr("gestation_weeks")?.level === "ok" ? " fv-input-ok" : ""}`}
                              onChange={e => {
                                touch("gestation_weeks");
                                const v = e.target.value;
                                if (v === "" || (/^\d{0,2}$/.test(v) && Number(v) <= 42)) {
                                  loadedNbsGaRef.current = null;
                                  setFormData(p => ({ ...p, gestation_weeks: v }));
                                }
                              }}
                              onBlur={checkGaDiffOnBlur} />
                          </FieldWrap>
                          <FieldWrap name="gestation_days"
                            formData={formData} touched={touched}
                            label="5 (b) Days" required={isRequired("gestation_days")}>
                            <input type="number" name="gestation_days" value={formData.gestation_days || ""}
                              min="0" max="6" readOnly={!isFieldEditable}
                              className={`emr-input${vr("gestation_days")?.level === "error" ? " fv-input-error" : vr("gestation_days")?.level === "ok" ? " fv-input-ok" : ""}`}
                              onChange={e => {
                                touch("gestation_days");
                                const v = e.target.value;
                                if (v === "" || (/^\d$/.test(v) && Number(v) <= 6)) {
                                  loadedNbsGaRef.current = null;
                                  setFormData(p => ({ ...p, gestation_days: v }));
                                }
                              }}
                              onBlur={checkGaDiffOnBlur} />
                          </FieldWrap>
                        </div>
                        {(() => {
                          const original = totalGestationDays(formData.original_gestation_weeks, formData.original_gestation_days);
                          const entered = totalGestationDays(formData.gestation_weeks, formData.gestation_days);
                          if (original === null || entered === null || Math.abs(entered - original) <= 14) return null;
                          return (
                            <div className="fv-msg fv-msg-warn" style={{ marginTop: 8 }}>
                              Difference is more than 2 weeks from postnatal day 1 GA. This NBS GA will auto-fill subsequent forms.
                            </div>
                          );
                        })()}
                      </>
                    )}
                  </FieldWrap>
                </div>
                <div className="form-grid-2">
                  <div className="form-group">
                    <label>6. Gender <span className="field-note">(from Form B)</span></label>
                    <input value={formData.gender || ""} readOnly className="readonly-input" placeholder="Auto-filled" />
                  </div>
                </div>
                <div className="form-grid-2">
                  {(() => {
                    const ig = growthFromIntergrowth(
                      formData.birth_weight, formData.gestation_weeks, formData.gestation_days, formData.gender
                    );
                    const nbsUnresolvable = formData.ga_method === "NBS" && ig.unresolvable;
                    const showManual = nbsUnresolvable;
                    return (
                      <>
                        <div className="form-group">
                          <label>7. Intra-uterine Growth Status {showManual ? null : formData.ga_method === "NBS"
                            ? <FieldLogicBadge type="auto" title="Recalculated from birth weight, gender and NBS GA — INTERGROWTH-21st" />
                            : <FieldLogicBadge type="carried" title="From Form B intrauterine growth / INTERGROWTH-21st" />}</label>
                          {showManual ? (
                            <SegmentedToggle name="growth_status" value={formData.growth_status}
                              options={["SGA","AGA","LGA"]}
                              onChange={(n,v) => { touch(n); setFormData(p => ({ ...p, growth_status: v, sga_centile: v !== "SGA" ? "" : p.sga_centile })); }}
                              disabled={!isFieldEditable}/>
                          ) : (
                            <input value={formData.growth_status || ""} readOnly className="readonly-input" placeholder="Auto-calculated" />
                          )}
                          {nbsUnresolvable && (
                            <div className="fv-msg" style={{ marginTop: 6, color: "#64748b", fontSize: 12 }}>
                              {INTERGROWTH_MANUAL_HINT}
                            </div>
                          )}
                        </div>
                        {(formData.growth_status === "SGA" || showManual) && (
                          <div className="form-group">
                            <label>{withCrfSubnum("7 (a) If SGA")} {showManual ? null : formData.ga_method === "NBS"
                              ? <FieldLogicBadge type="auto" title="Recalculated from birth weight, gender and NBS GA — INTERGROWTH-21st" />
                              : <FieldLogicBadge type="carried" title="From Form B intrauterine growth / INTERGROWTH-21st" />}</label>
                            {showManual ? (
                              formData.growth_status === "SGA" ? (
                                <SegmentedToggle name="sga_centile" value={formData.sga_centile}
                                  options={[{label:"< 10th centile", value:"<10th"},{label:"< 3rd centile", value:"<3rd"}]}
                                  onChange={(n,v) => { touch(n); setFormData(p => ({ ...p, [n]: v })); }}
                                  disabled={!isFieldEditable}/>
                              ) : null
                            ) : formData.growth_status === "SGA" ? (
                              <input
                                value={formData.sga_centile === "<3rd" ? "< 3rd centile" : formData.sga_centile === "<10th" ? "< 10th centile" : (formData.sga_centile || "")}
                                readOnly className="readonly-input" placeholder="Auto-calculated" />
                            ) : null}
                          </div>
                        )}
                      </>
                    );
                  })()}
                </div>
              </div>
            </div>

            {/* ═══ CARD 2 — GOLDEN HOUR ═══ */}
            <div className="form-section card-section">
              <div className="form-section-header">
                <div className="section-title-left"><Baby size={18} className="section-header-icon" /><h3>D2 · Golden Hour</h3></div>
              </div>
              <div className="form-section-body">
                <div className="form-grid-2">
                  <FieldWrap name="plastic_wrap"
                    formData={formData} touched={touched}
                    label="8. Plastic wrap / bag at birth" required={isRequired("plastic_wrap")}>
                    <SegmentedToggle name="plastic_wrap" value={formData.plastic_wrap}
                      options={["Yes","No"]} onChange={handleToggle}
                      disabled={!isFieldEditable} />
                  </FieldWrap>
                  <FieldWrap name="et_intubation"
                    formData={formData} touched={touched}
                    label="9. ET intubation for resuscitation" required={isRequired("et_intubation")}>
                    <SegmentedToggle name="et_intubation" value={formData.et_intubation}
                      options={["Yes","No"]} onChange={handleToggle}
                      disabled={!isFieldEditable} />
                    {etIntubationConflict && (
                      <div className="sequence-warn">
                        Check: Form B (29. Endotracheal intubation) is {formBIntubation}, but this is {formData.et_intubation}.
                        Correct one of them, or Save will ask you to confirm.
                      </div>
                    )}
                  </FieldWrap>
                </div>
                <div className="form-grid-2">
                  {formData.et_intubation === "Yes" && (
                    <FieldWrap name="remained_intubated"
                    formData={formData} touched={touched}
                      label="9 (a) If yes, Remained intubated after resus" required={isRequired("remained_intubated")}>
                      <SegmentedToggle name="remained_intubated" value={formData.remained_intubated}
                        options={["Yes","No"]} onChange={handleToggle}
                        disabled={!isFieldEditable} />
                    </FieldWrap>
                  )}
                  <FieldWrap name="labored_breathing"
                    formData={formData} touched={touched}
                    label="10. Labored breathing after resus" required={isRequired("labored_breathing")}>
                    <SegmentedToggle name="labored_breathing" value={formData.labored_breathing}
                      options={["Yes","No"]} onChange={handleToggle}
                      disabled={!isFieldEditable} />
                  </FieldWrap>
                </div>
              </div>
            </div>

            {/* ═══ CARD 3 — SURFACTANT ═══ */}
            <div className="form-section card-section">
              <div className="form-section-header">
                <div className="section-title-left"><Droplets size={18} className="section-header-icon" /><h3>D3 · Surfactant Administration</h3></div>
              </div>
              <div className="form-section-body">
                <div className="form-grid-2">
                  <FieldWrap name="surfactant_required"
                    formData={formData} touched={touched}
                    label="11. Surfactant Administered" required>
                    <SegmentedToggle name="surfactant_required" value={formData.surfactant_required}
                      options={["Yes","No"]} onChange={handleToggle}
                      disabled={!isFieldEditable} />
                  </FieldWrap>
                  <div />
                </div>

                {formData.surfactant_required === "Yes" && (
                  <div className="followup-box">

                    {/* ── Row 1: Indication ── */}
                    <div className="obstetric-subcard">
                      <div className="obstetric-subcard__title">Indication</div>
                      <FieldWrap name="surfactant_indication"
                    formData={formData} touched={touched}
                        label="11 (a) Indication" required={isRequired("surfactant_indication")}>
                        <SegmentedToggle name="surfactant_indication" value={formData.surfactant_indication}
                          options={[
                            { label: "FiO₂ & pressure based", value: "FiO2 & pressure based" },
                            { label: "LUS based",              value: "LUS based" },
                            { label: "Both",                   value: "Both" },
                          ]}
                          onChange={handleToggle} disabled={!isFieldEditable} />
                      </FieldWrap>
                      {["LUS based", "Both"].includes(formData.surfactant_indication) && (
                        <FieldWrap name="lus_score"
                          formData={formData} touched={touched}
                          label="11 (a)(i) LUS score (1–18)" required={isRequired("lus_score")}>
                          <input type="text" name="lus_score" inputMode="numeric" maxLength={2}
                            placeholder="1–18" value={formData.lus_score || ""}
                            readOnly={!isFieldEditable}
                            className={vr("lus_score")?.level === "error" ? "input-error" : ""}
                            onChange={e => {
                              touch("lus_score");
                              const v = e.target.value;
                              if (v === "" || /^\d{1,2}$/.test(v)) setFormData(p => ({ ...p, lus_score: v }));
                            }}
                            onBlur={() => touch("lus_score")}/>
                        </FieldWrap>
                      )}
                    </div>

                    {/* ── Row 2: Pressure + FiO₂ (side by side like CRF) ── */}
                    <div className="obstetric-subcard">
                      <div className="obstetric-subcard__title">Administration Parameters</div>
                      <div className="form-grid-2">
                        <FieldWrap name="cpap_cm"
                    formData={formData} touched={touched}
                          label="11 (b) Pressure (MAP/CPAP)" required={isRequired("cpap_cm")}>
                          <UnitInput name="cpap_cm" value={formData.cpap_cm} unit="cmH₂O"
                            readOnly={!isFieldEditable}
                            error={vr("cpap_cm")?.level === "error"}
                            warn={vr("cpap_cm")?.level === "warn"}
                            onChange={e => {
                              touch("cpap_cm");
                              const v = e.target.value;
                              if (v === "" || (/^\d+$/.test(v) && Number(v) <= 20))
                                setFormData(p => ({ ...p, cpap_cm: v }));
                            }}
                            onBlur={e => {
                              touch("cpap_cm");
                              let v = Number(e.target.value);
                              if (v > 20) v = 20; if (v < 0) v = 0;
                              setFormData(p => ({ ...p, cpap_cm: v }));
                            }} />
                        </FieldWrap>
                        <FieldWrap name="fio2_percent"
                    formData={formData} touched={touched}
                          label="11 (c) FiO₂ at administration" required={isRequired("fio2_percent")}>
                          <UnitInput name="fio2_percent" value={formData.fio2_percent} unit="%"
                            readOnly={!isFieldEditable}
                            error={vr("fio2_percent")?.level === "error"}
                            warn={vr("fio2_percent")?.level === "warn"}
                            onChange={e => {
                              touch("fio2_percent");
                              const v = e.target.value;
                              if (v === "" || (/^\d+$/.test(v) && Number(v) <= 100))
                                setFormData(p => ({ ...p, fio2_percent: v }));
                            }}
                            onBlur={e => {
                              touch("fio2_percent");
                              let v = Number(e.target.value);
                              if (v > 100) v = 100; if (v < 0) v = 0;
                              setFormData(p => ({ ...p, fio2_percent: v }));
                            }} />
                        </FieldWrap>
                      </div>
                    </div>

                    {/* ── Row 3: Brand + Dose (side by side like CRF) ── */}
                    <div className="obstetric-subcard">
                      <div className="obstetric-subcard__title">Surfactant Details</div>
                      <div className="form-grid-2">
                        <FieldWrap name="surfactant_brand"
                    formData={formData} touched={touched}
                          label="11 (d) Brand" required={isRequired("surfactant_brand")}>
                          <div className="rx-horizontal-group">
                            {["Survanta","Curosurf","Neosurf","Other"].map(brand => (
                              <button key={brand} type="button"
                                className={`rx-horizontal-btn${formData.surfactant_brand === brand ? " active" : ""}`}
                                onClick={() => { if (!isFieldEditable) return; touch("surfactant_brand"); setFormData(p => ({ ...p, surfactant_brand: brand })); }}
                                disabled={!isFieldEditable}>{brand}</button>
                            ))}
                          </div>
                          {formData.surfactant_brand === "Other" && (
                            <div style={{ marginTop:8 }}>
                              <FieldWrap name="surfactant_brand_other"
                    formData={formData} touched={touched}
                                label="11 (e) Specify brand" required={isRequired("surfactant_brand_other")}>
                                <input type="text" name="surfactant_brand_other"
                                  value={formData.surfactant_brand_other || ""}
                                  readOnly={!isFieldEditable}
                                  className={`emr-input${vr("surfactant_brand_other")?.level === "error" ? " fv-input-error" : vr("surfactant_brand_other")?.level === "ok" ? " fv-input-ok" : ""}`}
                                  onChange={e => { touch("surfactant_brand_other"); const v = e.target.value; if (/^[A-Za-z\s]*$/.test(v)) setFormData(p => ({ ...p, surfactant_brand_other: v })); }}
                                  placeholder="Enter brand name" />
                              </FieldWrap>
                            </div>
                          )}
                        </FieldWrap>
                        <FieldWrap name="surfactant_dose"
                    formData={formData} touched={touched}
                          label="11 (f) Dose" required={isRequired("surfactant_dose")}>
                          <UnitInput name="surfactant_dose" value={formData.surfactant_dose} unit="mg/kg"
                            readOnly={!isFieldEditable}
                            error={vr("surfactant_dose")?.level === "error"}
                            warn={vr("surfactant_dose")?.level === "warn"}
                            onChange={e => { touch("surfactant_dose"); handleChange(e); }} />
                        </FieldWrap>
                      </div>
                    </div>

                    {/* ── Row 4: Method of administration ── */}
                    <div className="obstetric-subcard">
                      <div className="obstetric-subcard__title">Method of Administration</div>
                      <FieldWrap name="surfactant_method"
                    formData={formData} touched={touched}
                        label="11 (g) Method of admn" required={isRequired("surfactant_method")}>
                        <SegmentedToggle name="surfactant_method" value={formData.surfactant_method}
                          options={["InSurE","LISA","Remained intubated"]}
                          onChange={handleToggle} disabled={!isFieldEditable} />
                        {surfMethodConflict && (
                          <div className="sequence-warn surf-method-warn">
                            Check: {surfMethodConflict} Correct one of them, or Save will ask you to confirm.
                          </div>
                        )}
                      </FieldWrap>
                    </div>

                    {/* ── Row 5: If LISA — Catheter type (from CRF: Infant feeding tube / LISA catheter / Other) ── */}
                    {formData.surfactant_method === "InSurE" && (
                      <div className="obstetric-subcard">
                        <div className="obstetric-subcard__title">InSurE Premedication</div>
                        <FieldWrap name="premedication_given"
                    formData={formData} touched={touched}
                          label="11 (h) If InSurE, premedication given" required={isRequired("premedication_given")}>
                          <SegmentedToggle name="premedication_given" value={formData.premedication_given}
                            options={["Yes","No"]}
                            onChange={handleToggle} disabled={!isFieldEditable} />
                        </FieldWrap>
                        {formData.premedication_given === "Yes" && (
                          <div style={{ marginTop:12 }}>
                            <div style={{ fontSize:12, fontWeight:600, color:"#475569", marginBottom:8 }}>
                              11 (i) Drugs used <span style={{ fontSize:11, fontWeight:400, color:"#94a3b8" }}>(select all that apply)</span>
                              {isRequired("premedication_drugs") && <span className="required"> *</span>}
                            </div>
                            <div className="rx-horizontal-group" style={{ flexWrap:"wrap", gap: 8 }}>
                              {["Atropine","Morphine","Others"].map(drug => {
                                const selected = formData.premedication_drugs?.split(",").map(s => s.trim()).includes(drug);
                                return (
                                  <button key={drug} type="button"
                                    className={`rx-horizontal-btn${selected ? " active" : ""}`}
                                    onClick={() => {
                                      if (!isFieldEditable) return;
                                      touch("premedication_drugs");
                                      setFormData(p => ({ ...p, premedication_drugs: toggleListValue(p.premedication_drugs, drug) }));
                                    }}
                                    disabled={!isFieldEditable}>{drug}</button>
                                );
                              })}
                            </div>
                            {touched.premedication_drugs && vr("premedication_drugs")?.level === "error" && (
                              <div className="fv-msg fv-msg-error">{vr("premedication_drugs").msg}</div>
                            )}
                            {formData.premedication_drugs?.split(",").map(s => s.trim()).includes("Others") && (
                              <div style={{ marginTop:10 }}>
                                <FieldWrap name="premedication_other"
                    formData={formData} touched={touched}
                                  label="11 (j) Specify other drug" required={isRequired("premedication_other")}>
                                  <input type="text" name="premedication_other"
                                    value={formData.premedication_other || ""}
                                    readOnly={!isFieldEditable}
                                    className={`emr-input${vr("premedication_other")?.level === "error" ? " fv-input-error" : vr("premedication_other")?.level === "ok" ? " fv-input-ok" : ""}`}
                                    onChange={e => { touch("premedication_other"); const v = e.target.value; if (/^[A-Za-z\s]*$/.test(v)) setFormData(p => ({ ...p, premedication_other: v })); }}
                                    placeholder="Enter other drug" />
                                </FieldWrap>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}

                    {formData.surfactant_method === "LISA" && (
                      <div className="obstetric-subcard">
                        <div className="obstetric-subcard__title">LISA Details</div>
                        <FieldWrap name="lisa_catheter_type"
                    formData={formData} touched={touched}
                          label="11 (k) If LISA, Catheter type" required={isRequired("lisa_catheter_type")}>
                          <SegmentedToggle name="lisa_catheter_type" value={formData.lisa_catheter_type}
                            options={["Infant feeding tube","LISA catheter","Other"]}
                            onChange={handleToggle} disabled={!isFieldEditable} />
                        </FieldWrap>
                        {formData.lisa_catheter_type === "Other" && (
                          <div style={{ marginTop:10 }}>
                            <FieldWrap name="lisa_catheter_other"
                    formData={formData} touched={touched}
                              label="11 (l) Specify catheter type" required={isRequired("lisa_catheter_other")}>
                              <input type="text" name="lisa_catheter_other"
                                value={formData.lisa_catheter_other || ""}
                                readOnly={!isFieldEditable}
                                className={`emr-input${vr("lisa_catheter_other")?.level === "error" ? " fv-input-error" : vr("lisa_catheter_other")?.level === "ok" ? " fv-input-ok" : ""}`}
                                onChange={e => { touch("lisa_catheter_other"); const v = e.target.value; if (/^[A-Za-z\s]*$/.test(v)) setFormData(p => ({ ...p, lisa_catheter_other: v })); }}
                                placeholder="Enter catheter type" />
                            </FieldWrap>
                          </div>
                        )}

                        {/* ── Row 6: Device assistance + Type (FOL / VL / Magill / Other) ── */}
                        <div style={{ marginTop:14 }}>
                          <FieldWrap name="device_assistance"
                    formData={formData} touched={touched}
                            label="11 (m) Device assistance" required={isRequired("device_assistance")}>
                            <SegmentedToggle name="device_assistance" value={formData.device_assistance}
                              options={["Yes","No"]}
                              onChange={handleToggle} disabled={!isFieldEditable} />
                          </FieldWrap>
                          {formData.device_assistance === "Yes" && (
                            <div style={{ marginTop:10 }}>
                              <FieldWrap name="device_type"
                    formData={formData} touched={touched}
                                label="11 (n) Type" required={isRequired("device_type")}>
                                <SegmentedToggle name="device_type" value={formData.device_type}
                                  options={LISA_DEVICES.map((v) => ({ value: v, label: LISA_DEVICE_LABELS[v] }))}
                                  onChange={handleToggle} disabled={!isFieldEditable} />
                              </FieldWrap>
                              {formData.device_type === "Other" && (
                                <div style={{ marginTop:8 }}>
                                  <FieldWrap name="device_type_other"
                    formData={formData} touched={touched}
                                    label="11 (o) Specify device type" required={isRequired("device_type_other")}>
                                    <input type="text" name="device_type_other"
                                      value={formData.device_type_other || ""}
                                      readOnly={!isFieldEditable}
                                      className={`emr-input${vr("device_type_other")?.level === "error" ? " fv-input-error" : vr("device_type_other")?.level === "ok" ? " fv-input-ok" : ""}`}
                                      onChange={e => { touch("device_type_other"); const v = e.target.value; if (/^[A-Za-z\s]*$/.test(v)) setFormData(p => ({ ...p, device_type_other: v })); }}
                                      placeholder="Enter device type" />
                                  </FieldWrap>
                                </div>
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    )}

                    {/* ── Row 7: Adverse Effects — matches CRF exactly ── */}
                    <div className="obstetric-subcard">
                      <div className="obstetric-subcard__title">Adverse Effects</div>
                      <FieldWrap name="adverse_effects"
                    formData={formData} touched={touched}
                        label="11 (p) Adverse effects" required={isRequired("adverse_effects")}>
                        <SegmentedToggle name="adverse_effects" value={formData.adverse_effects}
                          options={["Yes","No"]} onChange={handleToggle}
                          disabled={!isFieldEditable} />
                      </FieldWrap>
                      {formData.adverse_effects === "Yes" && (
                        <div style={{ marginTop:12 }}>
                          <div style={{ fontSize:12, fontWeight:600, color:"#475569", marginBottom:8 }}>
                            11 (q) Type <span style={{ fontSize:11, fontWeight:400, color:"#94a3b8" }}>(select all that apply)</span>
                            {isRequired("adverse_type") && <span className="required"> *</span>}
                          </div>
                          {/* CRF adverse types: Bradycardia, Desaturation, Regurgitation of surfactant,
                              Asymmetric surfactant instillation, Other */}
                          <div className="rx-horizontal-group" style={{ flexWrap:"wrap", gap: 8 }}>
                            {[
                              "Bradycardia",
                              "Desaturation",
                              "Regurgitation of surfactant",
                              "Asymmetric surfactant instillation",
                              "Other",
                            ].map(type => (
                              <button key={type} type="button"
                                className={`rx-horizontal-btn${formData.adverse_type.includes(type) ? " active" : ""}`}
                                style={{ whiteSpace: "normal", textAlign: "center", minWidth: 80, height: "auto", minHeight: 36, lineHeight: 1.3, padding: "6px 14px" }}
                                onClick={() => { if (!isFieldEditable) return; touch("adverse_type"); handleAdverseTypeChange(type); }}
                                disabled={!isFieldEditable}>{type}</button>
                            ))}
                          </div>
                          {touched.adverse_type && vr("adverse_type")?.level === "error" && (
                            <div className="fv-msg fv-msg-error">{vr("adverse_type").msg}</div>
                          )}
                          {formData.adverse_type.includes("Other") && (
                            <div style={{ marginTop:10 }}>
                              <FieldWrap name="adverse_type_other"
                    formData={formData} touched={touched}
                                label="11 (r) Specify adverse effect" required={isRequired("adverse_type_other")}>
                                <input type="text" name="adverse_type_other"
                                  value={formData.adverse_type_other || ""}
                                  readOnly={!isFieldEditable}
                                  className={`emr-input${vr("adverse_type_other")?.level === "error" ? " fv-input-error" : vr("adverse_type_other")?.level === "ok" ? " fv-input-ok" : ""}`}
                                  onChange={e => { touch("adverse_type_other"); const v = e.target.value; if (/^[A-Za-z\s]*$/.test(v)) setFormData(p => ({ ...p, adverse_type_other: v })); }}
                                  placeholder="Enter adverse effect" />
                              </FieldWrap>
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                  </div>
                )}
              </div>
            </div>

            {/* ═══ CARD 4 — EARLY RESPIRATORY SUPPORT ═══ */}
            <div className="form-section card-section">
              <div className="form-section-header">
                <div className="section-title-left"><Wind size={18} className="section-header-icon" /><h3>D4 · Early Respiratory Support</h3></div>
              </div>
              <div className="form-section-body">
                <div className="form-grid-2">
                  <FieldWrap name="early_cpap"
                    formData={formData} touched={touched}
                    label="12. Early / DR-CPAP" required>
                    <SegmentedToggle name="early_cpap" value={formData.early_cpap}
                      options={["Yes","No"]} onChange={handleToggle}
                      disabled={!isFieldEditable} />
                  </FieldWrap>
                  <FieldWrap name="humidified_gas"
                    formData={formData} touched={touched}
                    label="13. Humidified gas with CPAP" required>
                    <SegmentedToggle name="humidified_gas" value={formData.humidified_gas}
                      options={["Yes","No"]} onChange={handleToggle}
                      disabled={!isFieldEditable} />
                  </FieldWrap>
                </div>
                <div className="form-grid-2">
                  <FieldWrap name="max_fio2_1hr"
                    formData={formData} touched={touched}
                    label="14. Maximum FiO₂ in first hour after birth" required>
                    <UnitInput name="max_fio2_1hr" value={formData.max_fio2_1hr} unit="%"
                      readOnly={!isFieldEditable}
                      error={vr("max_fio2_1hr")?.level === "error"}
                      warn={vr("max_fio2_1hr")?.level === "warn"}
                      onChange={e => {
                        touch("max_fio2_1hr");
                        const v = e.target.value;
                        if (v === "" || (/^\d+$/.test(v) && Number(v) <= 100))
                          setFormData(p => ({ ...p, max_fio2_1hr: v }));
                      }}
                      onBlur={e => {
                        touch("max_fio2_1hr");
                        let v = Number(e.target.value);
                        if (v > 100) v = 100; if (v < 0) v = 0;
                        setFormData(p => ({ ...p, max_fio2_1hr: v }));
                      }} />
                  </FieldWrap>
                  <FieldWrap name="intubation_after_resus"
                    formData={formData} touched={touched}
                    label={<>15. Required intubation after resuscitation {stayedIntubated(formData)
                      && <FieldLogicBadge type="carried" title="Yes because 9 (a) says the baby remained intubated after resus" />}</>} required>
                    <SegmentedToggle name="intubation_after_resus" value={formData.intubation_after_resus}
                      options={["Yes","No"]} onChange={handleToggle}
                      disabled={!isFieldEditable || stayedIntubated(formData)} />
                    {stayedIntubated(formData) && (
                      <div className="field-hint" style={{ fontSize: 12, color: "#64748b", marginTop: 4 }}>
                        Filled from 9 (a) Remained intubated after resus. Change 9 (a) to change this.
                      </div>
                    )}
                  </FieldWrap>
                </div>

                {/* Caffeine Card */}
                <div className="obstetric-subcard" style={{ marginTop:16 }}>
                  <div className="obstetric-subcard__title">Caffeine Therapy</div>
                  <div className="form-grid-2">
                    <FieldWrap name="caffeine"
                    formData={formData} touched={touched}
                      label={<>16. Caffeine <FieldLogicBadge type="conditional" title="Yes reveals loading dose and maintenance block" /></>} required>
                      <SegmentedToggle name="caffeine" value={formData.caffeine}
                        options={["Yes","No"]} onChange={handleToggle}
                        disabled={!isFieldEditable} />
                    </FieldWrap>
                    <div />
                  </div>
                  {formData.caffeine === "Yes" && (
                  <>
                  <div className="form-grid-2" style={{ marginTop:12 }}>
                    <FieldWrap name="caffeine_loading"
                    formData={formData} touched={touched}
                      label={<>16 (<span className="crf-subnum">a</span>) Loading Dose of Caffeine <FieldLogicBadge type="conditional" title="Yes reveals loading dose fields and the maintenance-dose block" /></>} required={isRequired("caffeine_loading")}>
                      <SegmentedToggle name="caffeine_loading" value={formData.caffeine_loading}
                        options={["Yes","No"]} onChange={handleToggle}
                        disabled={!isFieldEditable} />
                    </FieldWrap>
                    <div />
                  </div>
                  {formData.caffeine_loading === "Yes" && (
                    <>
                    <div className="form-grid-2" style={{ marginTop:12 }}>
                      <FieldWrap name="caffeine_loading_abs"
                    formData={formData} touched={touched}
                        label="16 (b) Absolute Dose" required={isRequired("caffeine_loading_abs")}>
                        <UnitInput name="caffeine_loading_abs" value={formData.caffeine_loading_abs} unit="mg"
                          readOnly={!isFieldEditable}
                          error={vr("caffeine_loading_abs")?.level === "error"}
                          warn={vr("caffeine_loading_abs")?.level === "warn"}
                          onChange={e => { touch("caffeine_loading_abs"); handleChange(e); }} />
                      </FieldWrap>
                      <div className="form-group">
                        <label>16 (<span className="crf-subnum">c</span>) Dose (in mg/kg) <FieldLogicBadge type="auto" title="Loading is a single dose: absolute mg ÷ birth weight kg. Typical 20 mg/kg." /></label>
                        <div style={{ position:"relative" }}>
                          <input value={formatCaffeineMgPerKg(formData.caffeine_loading_abs, formData.birth_weight)}
                            readOnly className="readonly-input" style={{ paddingRight:72 }} />
                          <span style={{ position:"absolute",right:10,top:"50%",transform:"translateY(-50%)",fontSize:11,color:"#94a3b8",fontWeight:600 }}>mg/kg</span>
                        </div>
                        {typicalCaffeineLoadingMg(formData.birth_weight) != null && (
                          <div className="field-note">Typical loading 20 mg/kg = {typicalCaffeineLoadingMg(formData.birth_weight).toFixed(1)} mg</div>
                        )}
                      </div>
                    </div>
                    <div className="form-grid-2" style={{ marginTop:12 }}>
                      <FieldWrap name="caffeine_date"
                    formData={formData} touched={touched} label="16 (d) Date of Administration (DD/MM/YYYY)" required={isRequired("caffeine_date")}>
                        <DatePicker
                          selected={formData.caffeine_date ? parseDateOnly(formData.caffeine_date) : null}
                          onChange={date => {
                            touch("caffeine_date");
                            setFormData(p => ({ ...p, caffeine_date: date ? toDateOnlyValue(date) : "" }));
                          }}
                          minDate={dobOnwardMinDate(formData.date_of_birth)}
                          maxDate={dobOnwardMaxDate()}
                          dateFormat="dd/MM/yyyy"
                          placeholderText={formData.date_of_birth ? "Select date" : "Date of birth required"}
                          disabled={!formData.date_of_birth}
                          readOnly={!isFieldEditable || !formData.date_of_birth} />
                      </FieldWrap>
                      <div />
                    </div>
                    </>
                  )}
                  {formData.caffeine_loading === "Yes" && (
                  <div style={{ borderTop:"1px solid #e2e8f0", marginTop:16, paddingTop:16 }}>
                    {/* TODO (FYI): cumulative caffeine-dose tracker belongs on a Helper Form, not here. */}
                    <div style={{ fontSize:11,fontWeight:700,letterSpacing:"0.05em",textTransform:"uppercase",color:"#94a3b8",marginBottom:12 }}>
                      Maintenance Dose of Caffeine
                    </div>
                    <div className="form-grid-2">
                      <FieldWrap name="caffeine_maint_abs"
                    formData={formData} touched={touched}
                        label="16 (e) Maintenance Absolute Dose" required={isRequired("caffeine_maint_abs")}>
                        <UnitInput name="caffeine_maint_abs" value={formData.caffeine_maint_abs} unit="mg"
                          readOnly={!isFieldEditable}
                          error={vr("caffeine_maint_abs")?.level === "error"}
                          warn={vr("caffeine_maint_abs")?.level === "warn"}
                          onChange={e => { touch("caffeine_maint_abs"); handleChange(e); }} />
                      </FieldWrap>
                      <div className="form-group">
                        <label>16 (<span className="crf-subnum">f</span>) Dose (in mg/kg) <FieldLogicBadge type="auto" title="Absolute mg ÷ birth weight kg." /></label>
                        <div style={{ position:"relative" }}>
                          <input value={formatCaffeineMgPerKg(formData.caffeine_maint_abs, formData.birth_weight)}
                            readOnly className="readonly-input" style={{ paddingRight:72 }} />
                          <span style={{ position:"absolute",right:10,top:"50%",transform:"translateY(-50%)",fontSize:11,color:"#94a3b8",fontWeight:600 }}>mg/kg</span>
                        </div>
                      </div>
                    </div>
                    <div className="form-grid-2" style={{ marginTop:12 }}>
                      <FieldWrap name="caffeine_maint_frequency"
                    formData={formData} touched={touched}
                        label="16 (g) Maintenance frequency" required={isRequired("caffeine_maint_frequency")}>
                        <SegmentedToggle name="caffeine_maint_frequency" value={formData.caffeine_maint_frequency}
                          options={["OD","BD","TID","QID"]} onChange={handleToggle}
                          disabled={!isFieldEditable} />
                      </FieldWrap>
                      <div />
                    </div>
                  </div>
                  )}
                  </>
                  )}
                </div>
                {/* Field 17 — Immediate KMC */}
                <div className="obstetric-subcard" style={{ marginTop:16 }}>
                  <div className="obstetric-subcard__title">Kangaroo Mother Care</div>
                  <div className="form-grid-2">
                    <FieldWrap name="immediate_kmc"
                    formData={formData} touched={touched}
                      label="17. Immediate KMC" required={true}>
                      <SegmentedToggle name="immediate_kmc" value={formData.immediate_kmc}
                        options={["Yes","No"]} onChange={handleToggle}
                        disabled={!isFieldEditable} />
                    </FieldWrap>
                    <div/>
                  </div>
                </div>
                <div className="obstetric-subcard" style={{ marginTop:16 }}>
                  <div className="obstetric-subcard__title">Transfer</div>
                  <div className="form-grid-2">
                    <FieldWrap name="transferred_out_day1"
                    formData={formData} touched={touched}
                      label="18. Transferred out on 1st day?" required={true}>
                      <SegmentedToggle name="transferred_out_day1" value={formData.transferred_out_day1}
                        options={["Yes","No"]} onChange={handleToggle}
                        disabled={!isFieldEditable} />
                    </FieldWrap>
                    <div/>
                  </div>
                  {formData.transferred_out_day1 === "Yes" && (
                    <FieldWrap name="transferred_out_location"
                    formData={formData} touched={touched}
                      label="18 (a) Location" required={true}>
                      <div className="fd-location-pills">
                        {helperLocationOptions({
                          noDR: true,
                          enrollmentId: formData.enrollment_id,
                          site: formData.site_name,
                          selected: formData.transferred_out_location
                            ? [formData.transferred_out_location]
                            : [],
                        }).map(opt => (
                          <button
                            key={opt}
                            type="button"
                            className={`fd-location-pill${formData.transferred_out_location === opt ? " fd-location-pill--on" : ""}`}
                            disabled={!isFieldEditable}
                            onClick={() => handleToggle("transferred_out_location", opt)}
                          >
                            {locationLabel(opt, { enrollmentId: formData.enrollment_id, site: formData.site_name })}
                          </button>
                        ))}
                      </div>
                    </FieldWrap>
                  )}
                </div>
              </div>
            </div>

            {/* ═══ CARD 5 — COMPLETION ═══ */}
            <div className="form-section card-section">
              <div className="form-section-header">
                <div className="section-title-left"><CheckSquare size={18} className="section-header-icon" /><h3>Completion Details</h3></div>
              </div>
              <div className="form-section-body">
                <div className="form-grid-2">
                  <FieldWrap name="completed_by"
                    formData={formData} touched={touched}
                    label="Completed by" required>
                    <select name="completed_by" value={nameWithoutDr(formData.completed_by) || ""}
                      onChange={handleCompletedByChange} disabled={!isFieldEditable}
                      className={`emr-select${vr("completed_by")?.level === "error" ? " fv-input-error" : vr("completed_by")?.level === "ok" ? " fv-input-ok" : ""}`}
                      required>
                      <option value="">-- Select Nurse --</option>
                      {completedByOptions.map(n => <option key={n} value={n}>{n}</option>)}
                    </select>
                    {rosterReady && nurses.length === 0 && (
                      <div className="field-note" style={{ marginTop: 4 }}>
                        No staff found for your site — contact your admin
                      </div>
                    )}
                  </FieldWrap>
                  <div className="form-group">
                    <label>Designation</label>
                    <input name="designation" value={formData.designation || ""}
                      readOnly className="readonly-input" placeholder="Auto-filled" />
                  </div>
                </div>
                <div className="form-grid-2">
                  <FieldWrap name="date"
                    formData={formData} touched={touched} label="Date (DD/MM/YYYY)" required={isRequired("date")}>
                    <DatePicker
                      selected={formData.date ? parseDateOnly(formData.date) : null}
                      onChange={date => {
                        touch("date");
                        setFormData(p => ({ ...p, date: date ? toDateOnlyValue(date) : "" }));
                      }}
                      minDate={dobOnwardMinDate(formData.date_of_birth)}
                      maxDate={dobOnwardMaxDate()}
                      dateFormat="dd/MM/yyyy"
                      placeholderText={formData.date_of_birth ? "Select date" : "Date of birth required"}
                      disabled={!formData.date_of_birth}
                      readOnly={!isFieldEditable || !formData.date_of_birth} />
                  </FieldWrap>
                  <div />
                </div>
              </div>
            </div>

            <NotesBox formKey={`form_d_${enrollmentId || formData.enrollment_id || "new"}`}/>

            {message && (
              <div className={`form-message${message.startsWith("✅") ? " form-message--success" : " form-message--error"}`}>
                {message}
              </div>
            )}
          </div>
        </fieldset>
      </form>

      {/* STICKY FOOTER */}
      <div className="form-navigation">
        <button type="button" className="btn btn-secondary btn-outline" onClick={handlePrevious}>
          <ArrowLeft size={15} /> Maternal Details
        </button>
        <button type="button"
          className={`btn btn-save btn-outline-blue${hasErrors && Object.keys(touched).length > 0 ? " btn-disabled-hint" : ""}`}
          onClick={handleSubmit}
          title={hasErrors ? "Complete required fields to save" : "Save form"}>
          <Save size={15} /> Save
        </button>
        <button type="button" className="btn btn-draft" onClick={saveForLater}>
          <Save size={15} /> Save for Later
        </button>

        {/* Auto-save indicator */}
        <div className="autosave-indicator">
          {lastSaved && autoSaveStatus === "idle" && (
            <span className="last-saved-txt">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
              Saved {relT(lastSaved)}
            </span>
          )}
          {isDirty && autoSaveStatus === "idle" && !lastSaved && (
            <span className="unsaved-dot-pill"><span className="unsaved-dot"/>Unsaved changes</span>
          )}
          {autoSaveStatus === "saving" && (
            <span className="autosave-pill autosave-pill--saving">
              <span className="autosave-dot autosave-dot--spin"/>Auto-saving…
            </span>
          )}
          {autoSaveStatus === "saved" && (
            <span className="autosave-pill autosave-pill--saved">
              <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round"><polyline points="20 6 9 17 4 12"/></svg>
              Auto-saved
            </span>
          )}
          {autoSaveStatus === "error" && (
            <span className="autosave-pill autosave-pill--error">Auto-save failed</span>
          )}
        </div>
        <div className="footer-step-indicator">
          <span className="step-text">STEP 4 OF 17</span>
          <div className="step-progress-line">
            <div className="progress-segment active" />
            <div className="progress-segment active" />
            <div className="progress-segment active" />
            <div className="progress-segment active" />
            <div className="progress-segment" />
          </div>
        </div>
        <button type="button" className="btn btn-primary" onClick={handleNext} disabled={!isSaved}>
          Admission <ArrowRight size={15} />
        </button>
      </div>

      {showGaDiffModal && (
        <div className="modal-overlay" onClick={dismissGaDiffModal}>
          <div className="modal-box" onClick={e => e.stopPropagation()}>
            <div className="modal-icon">⚠️</div>
            <div className="modal-title">Gestational age differs by more than 2 weeks</div>
            <p className="modal-subtext">
              The newborn (NBS) assessment — <strong>{formData.gestation_weeks}w {formData.gestation_days}d</strong> —
              differs from postnatal day 1 gestational age — <strong>{formData.original_gestation_weeks}w {formData.original_gestation_days}d</strong> —
              by more than 2 weeks. This NBS-based gestational age will now be used on subsequent forms.
            </p>
            <button type="button" className="modal-btn" onClick={dismissGaDiffModal}>
              OK, understood
            </button>
          </div>
        </div>
      )}
      <SaveSuccessModal
        open={showSaveSuccess}
        onClose={() => setShowSaveSuccess(false)}
        message="Form D has been saved successfully."
      />
    </>
  );
}
