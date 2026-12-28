import React, { useState, useEffect, useCallback, useRef } from "react";
import { useParams, useNavigate } from "react-router-dom";
import api from "./api/axios";
import { NO_SAVED_FORM, rowVersionOf, withRowVersion } from "./utils/rowVersion";
import "./styles/global.css";
import "./styles/FormA.css";
import "./styles/RespCVNeuro.css";
import { usePatient } from "./context/PatientContext";
import { useAuth } from "./context/AuthContext";
import { useFormProgress } from "./context/FormProgressContext";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import NotesBox from "./components/NotesBox";
import PrintSummaryB from "./components/PrintSummaryB";
import { printPatientPdf } from "./utils/printPatientPdf";
import SaveSuccessModal from "./components/SaveSuccessModal";
import { useRegisterActiveFormSession } from "./context/ActiveFormSessionContext";
import { relativeTime, toDateOnlyValue, parseDateOnly, normalizeClockTimeHms } from "./utils/datetime";
import { babyIdLabel, isUsableEnrollmentId, nrEnrollmentId } from "./utils/enrollmentId";
import { isGaGe32Excluded, lockEnrollmentGaGe32 } from "./utils/enrollmentPath";
import {
  calculateVeryPretermBirthWeightCentile,
  isLegacyBracketCentileFieldValue,
} from "./data/intergrowthVeryPreterm";
import {
  randomisationDateError,
  randomisationDateMaxYmd,
  isBirthDateTimeInFuture,
  isBirthBeforeScreening,
  birthClockPick,
  screeningClockLabel,
  maxBirthClockHms,
} from "./utils/clinicalDateBounds";
import {
  ArrowLeft, ArrowRight, Save, Home, User, Baby, Pencil,
  Heart, Activity, BarChart2, Droplets, AlertTriangle, Shuffle, Ban, Check, Info,
} from "lucide-react";
import ModernTimeInput from "./components/ModernTimeInput";
import FieldLogicBadge, { FieldLogicLegend } from "./components/FieldLogicBadge";
import { withClearedFields } from "./utils/formBClearedFields";
import { clampBeforeBirth, cordClampMessage, deferredClampNote, initialStepsNote, ppvEffortsNote, NOT_DONE_REASONS, ND_FOREGO, ND_STILLBIRTH, ND_OTHER, ND_FOREGO_NOTE, ND_OTHER_NOTE, ND_STILLBIRTH_NOTE, ppvTotalNote, spo2TimeNote } from "./utils/formBTimeChecks";

/* ── Safe localStorage helpers ──
   localStorage.setItem coerces its value with String(), so
   localStorage.setItem(key, undefined) silently stores the literal
   string "undefined" — which then reads back as truthy and causes
   requests like PUT /birth-resuscitation/undefined. These helpers
   guard against writing a non-value and against trusting a
   previously-corrupted "undefined"/"null" string on read. */
const getStoredId = (key) => {
  const v = localStorage.getItem(key);
  return v && v !== "undefined" && v !== "null" ? v : null;
};
const setStoredId = (key, value) => {
  if (value === undefined || value === null) return;
  // Never persist the Form B typing stub ("01-") as the case enrollment ID.
  if (key === "current_enrollment_id" && !isUsableEnrollmentId(value)) return;
  localStorage.setItem(key, value);
  // Same-tab listeners (Sidebar / FormProgress) only see custom events —
  // native `storage` does not fire in the writing tab.
  if (key === "current_enrollment_id" || key === "current_screening_id") {
    window.dispatchEvent(new Event("storage"));
  }
};
const clearStoredId = (key) => {
  localStorage.removeItem(key);
  if (key === "current_enrollment_id" || key === "current_screening_id") {
    window.dispatchEvent(new Event("storage"));
  }
};

/** Display value when resuscitation failed — not applicable times / blender Q47. */
const RESUS_FAILURE_NA = "NA";
const isResusFailureNa = (v) => String(v ?? "").trim().toUpperCase() === RESUS_FAILURE_NA;

/* ── Inline SVG icon ── */
const Ic = ({ d, s = 15 }) => (
  <svg width={s} height={s} viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
    <path d={d}/>
  </svg>
);

/* ── Yes/No toggle identical to Form A ── */
// FIX: this was a stripped-down copy that rendered different class names
// than the ones FormA.css actually styles (yn-active-yes/yn-active-no
// instead of yn-active, and no yn-pos-N wrapper or yn-thumb div at all) —
// so toggle buttons here showed NO visual feedback whatsoever for which
// option was selected: no background highlight, no active text color,
// nothing. Now identical to ScreeningForm.jsx's working version.
function LetterToggle({
  label, name, value, onChange, disabled = false,
  letters = ["A", "B", "C", "D"],
}) {
  const fire = (val) => {
    if (disabled) return;
    onChange({ target: { name, value: val } });
  };
  return (
    <div className={`yes-no-toggle letter-toggle${disabled ? " yn-disabled" : ""}`}>
      <span className="yes-no-label">{label}</span>
      <div className="letter-toggle-group" role="group" aria-label={typeof label === "string" ? label : "Blender Unit ID"}>
        {letters.map((letter) => (
          <button
            key={letter}
            type="button"
            disabled={disabled}
            className={`letter-toggle-btn${value === letter ? " is-active" : ""}`}
            onClick={() => fire(letter)}
          >
            {letter}
          </button>
        ))}
      </div>
    </div>
  );
}

function YesNoToggle({
  label, name, value, onChange, disabled = false,
  yesLabel = "Yes", noLabel = "No", yesDisabled = false, yesTitle,
  thirdValue, thirdLabel,
}) {
  const fire = (val) => {
    if (disabled || (val === "Yes" && yesDisabled)) return;
    onChange({ target: { name, value: val } });
  };
  // 0 = neither selected yet (no slide position), 1 = Yes, 2 = No, 3 = third button
  const pos = value === "Yes" ? 1 : value === "No" ? 2 : (thirdLabel && value === thirdValue) ? 3 : 0;
  // a third button (22 Not done, 21 Not known) needs the wide three-way layout
  const wide = yesLabel !== "Yes" || noLabel !== "No" || !!thirdLabel;
  return (
    <div className={`yes-no-toggle${disabled ? " yn-disabled" : ""}`}>
      <span className="yes-no-label">{label}</span>
      <div className={`yes-no-buttons yn-pos-${pos}${wide ? " yn-wide" : ""}${thirdLabel ? " yn-three" : ""}`}>
        <div className="yn-thumb" aria-hidden="true" />
        <button type="button"
          className={`yn-btn yn-yes${value === "Yes" ? " yn-active" : ""}`}
          onClick={() => fire("Yes")} disabled={disabled || yesDisabled}
          title={yesDisabled ? yesTitle : undefined}
          style={yesDisabled ? { opacity: 0.35, cursor: "not-allowed" } : undefined}>{yesLabel}</button>
        <button type="button"
          className={`yn-btn yn-no${value === "No" ? " yn-active" : ""}`}
          onClick={() => fire("No")} disabled={disabled}>{noLabel}</button>
        {thirdLabel && (
          <button type="button"
            className={`yn-btn yn-third${value === thirdValue ? " yn-active" : ""}`}
            onClick={() => fire(thirdValue)} disabled={disabled}>{thirdLabel}</button>
        )}
      </div>
    </div>
  );
}

/* CRF v1.25+ delivery indications (select all that apply) — full labels on form */
const CRF_INDICATION_LEGACY = {
  pPROM: "Preterm Premature Rupture of Membranes (pPROM)",
  PPROM: "Preterm Premature Rupture of Membranes (pPROM)",
  PTL: "Preterm Labor (PTL)",
  APH: "Antepartum Hemorrhage (APH)",
  PIH: "Pregnancy-Induced Hypertension (PIH)",
  "PE/Imminent Eclampsia": "Preeclampsia / Imminent Eclampsia (PE)",
};
const CRF_INDICATIONS = [
  "Preterm Premature Rupture of Membranes (pPROM)",
  "Preterm Labor (PTL)",
  "Antepartum Hemorrhage (APH)",
  "Placenta Previa",
  "Pregnancy-Induced Hypertension (PIH)",
  "Preeclampsia / Imminent Eclampsia (PE)",
  "Other",
];
const normalizeIndicationForDelivery = (raw) => {
  const list = Array.isArray(raw)
    ? raw
    : typeof raw === "string"
      ? raw.split(",").map(v => v.trim()).filter(Boolean)
      : [];
  return list.map(v => CRF_INDICATION_LEGACY[v] || v);
};

/* CRF Q60 — reasons the TRIAL blender was interrupted before 30 minutes. */
const BLENDER_INTERRUPT_REASONS = [
  "Blender stopped working abruptly",
  "To decide need for Surfactant",
  "To decide need for Intubation",
  "For transfer to NICU (have to switch to routine blender)",
  "Reached 21% or 100% FiO2",
];
const BLENDER_ABRUPT_REASON = "Blender stopped working abruptly";
// Old option text from before the 2026-09 CRF wording update — still present in
// records saved earlier, rewritten to the current option so they keep matching
// the right checkbox instead of showing up unchecked.
const BLENDER_INTERRUPT_REASON_LEGACY_ALIASES = {
  "Blender stopped abruptly": "Blender stopped working abruptly",
  "Surfactant decision": "To decide need for Surfactant",
  "Intubation": "To decide need for Intubation",
  "Early transfer": "For transfer to NICU (have to switch to routine blender)",
  "FiO₂ – 21 or 100%": "Reached 21% or 100% FiO2",
};
const parseBlenderInterruptReasons = (raw) => {
  const alias = v => BLENDER_INTERRUPT_REASON_LEGACY_ALIASES[v] || v;
  if (Array.isArray(raw)) return raw.map(v => alias(String(v).trim())).filter(Boolean);
  if (typeof raw === "string" && raw.trim()) {
    return raw.split(",").map(v => alias(v.trim())).filter(Boolean);
  }
  return [];
};

const padDur = n => String(n).padStart(2, "0");
/** Enrollment IDs are `{site}-{A|B|C|D}-{serial}` — the letter is the blender unit. */
const blenderLetterFromEnrollmentId = (v) => {
  const letter = String(v || "").trim().toUpperCase().split("-")[1];
  return ["A", "B", "C", "D"].includes(letter) ? letter : "";
};
const parseDurationParts = (value, mode) => {
  const parts = String(value || "").split(":");
  const num = (v, max = 99) => {
    if (v === "" || v === undefined) return "";
    const n = Number(v);
    if (Number.isNaN(n)) return "";
    return padDur(Math.min(max, Math.max(0, n)));
  };
  if (mode === "hms") {
    return { hh: num(parts[0], 999), mm: num(parts[1], 59), ss: num(parts[2], 59) };
  }
  return { mm: num(parts[0], 999), ss: num(parts[1], 59) };
};
const formatDurationMs = value => {
  const { mm, ss } = parseDurationParts(value, "ms");
  if (!mm && !ss) return "";
  return `${mm || "00"}:${ss || "00"}`;
};
const EXIT_REASON_OPTIONS = [
  "Responded to resuscitation",
  "Required override to 100% O2 or CC",
  "Other",
];

/** Calendar date only from Form A screening_datetime (ISO or DD/MM/YYYY).
 *  Avoids `new Date(iso-Z)` shifting the day, so Q12 elapsed days match mobile. */
const calendarDateFromDatetime = (raw) => {
  const s = String(raw || "").trim();
  if (!s) return null;
  const iso = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (iso) return new Date(`${iso[1]}-${iso[2]}-${iso[3]}T00:00:00`);
  const dmy = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{2,4})/);
  if (dmy) {
    const d = String(dmy[1]).padStart(2, "0");
    const mo = String(dmy[2]).padStart(2, "0");
    let y = dmy[3];
    if (y.length === 2) y = `20${y}`;
    return new Date(`${y}-${mo}-${d}T00:00:00`);
  }
  const dt = new Date(s);
  if (isNaN(dt)) return null;
  return new Date(dt.getFullYear(), dt.getMonth(), dt.getDate());
};
const normalizeTimeForInput = value => normalizeClockTimeHms(value);

/** Clock time HH:MM[:SS] → seconds since midnight (null if unusable). */
const clockTimeToSeconds = value => {
  const normalized = normalizeTimeForInput(value);
  if (!normalized) return null;
  const m = normalized.match(/^(\d{2}):(\d{2}):(\d{2})$/);
  if (!m) return null;
  const hours = Number(m[1]);
  const minutes = Number(m[2]);
  const seconds = Number(m[3]);
  if ([hours, minutes, seconds].some(n => Number.isNaN(n))) return null;
  if (hours > 23 || minutes > 59 || seconds > 59) return null;
  return hours * 3600 + minutes * 60 + seconds;
};

/** Elapsed cord-clamp seconds from birth clock → clamp clock (wrap past midnight). */
const cordClampElapsedSeconds = (timeOfBirth, cordClampedAt) => {
  const birth = clockTimeToSeconds(timeOfBirth);
  const clamp = clockTimeToSeconds(cordClampedAt);
  if (birth === null || clamp === null) return null;
  let elapsed = clamp - birth;
  if (elapsed < 0) elapsed += 86400;
  return elapsed;
};

function DurationField({ mode, value, onChange, disabled, placeholder, hasError }) {
  const parts = parseDurationParts(value, mode);
  if (mode === "hms") {
    return (
      <ModernTimeInput
        format="hms"
        hour={parts.hh}
        minute={parts.mm}
        second={parts.ss}
        placeholder={placeholder || "HH:MM:SS"}
        disabled={disabled}
        hasError={hasError}
        onChange={(h, m, s) => onChange(`${padDur(h)}:${padDur(m)}:${padDur(s)}`)}
      />
    );
  }
  return (
    <ModernTimeInput
      format="ms"
      variant="clock"
      minute={parts.mm}
      second={parts.ss}
      placeholder={placeholder || "MM:SS"}
      disabled={disabled}
      hasError={hasError}
      onChange={(_, m, s) => onChange(`${padDur(m)}:${padDur(s)}`)}
    />
  );
}

/* ── Intervention select cell ── */
function IntvCell({ value, disabled, onChange }) {

  return (
    <select value={value || ""} disabled={disabled} onChange={e => onChange(e.target.value)}
      style={{ width:54, padding:"4px 2px", fontSize:11, borderRadius:5,
               border:"1px solid #e5e7eb", textAlign:"center", fontFamily:"inherit" }}>
      <option value="">—</option>
      <option value="Yes">Y</option>
      <option value="No">N</option>
      <option value="NR">NR</option>
    </select>
  );
}

export default function BirthResuscitationForm() {
  const navigate = useNavigate();
  const { markFormCompleted, unmarkFormCompleted, fetchProgress } = useFormProgress();
  const { screeningId, babyNumber: babyParam } = useParams();
  /* Twins / triplets (PI 2026-10-29): /form-b/<screening>/<baby n>; the old
     /form-b/<screening> address is baby 1. App.js remounts this page per
     baby, so one baby's answers never carry over to the next. */
  const babyNumber = Math.min(6, Math.max(1, parseInt(babyParam, 10) || 1));
  const babyNumberRef = useRef(babyNumber);
  babyNumberRef.current = babyNumber;
  const nrId = (sid) => nrEnrollmentId(sid, babyNumberRef.current);
  const [babies, setBabies] = useState([]);   // every Form B of this mother
  // Form A pregnancy follow-up says stillbirth: no Form B (PI 2026-12-01)
  const [stillbirthOnFormA, setStillbirthOnFormA] = useState(null);
  // what the Log of All Births / the pregnancy (Gestation Log -> Form A) say
  const [babyCounts, setBabyCounts] = useState({ log: null, pregnancy: null });
  const [confirmedEnrollmentId, setConfirmedEnrollmentId] = useState(null);
  const { updatePatientData } = usePatient();
  const { user } = useAuth();

  /* ── State ── */
  const [errors,           setErrors]           = useState({});
  const [isSaved,          setIsSaved]          = useState(false);
  const [isEditing,        setIsEditing]        = useState(false);
  const [isFormBLoaded,    setIsFormBLoaded]    = useState(false);
  const [message,          setMessage]          = useState("");
  const [missingFields,    setMissingFields]    = useState([]);
  const [showMissingModal, setShowMissingModal] = useState(false);
  const [autoSaveStatus,   setAutoSaveStatus]   = useState("idle");
  const [lastSaved,        setLastSaved]        = useState(null);
  const [isDirty,          setIsDirty]          = useState(false);
  const [isOnline,         setIsOnline]         = useState(navigator.onLine);
  const [offlineQueue,    setOfflineQueue]     = useState(false);
  const [showDraftModal,  setShowDraftModal]   = useState(false);
  const [showSaveSuccess, setShowSaveSuccess]  = useState(false);
  const [siteName,        setSiteName]          = useState("");
  const [piName,          setPiName]            = useState("");
  const [babyUidDuplicateWarn, setBabyUidDuplicateWarn] = useState("");
  const [enrollmentDuplicateWarn, setEnrollmentDuplicateWarn] = useState("");
  // Not next in its blender series (PI 2026-12-08): asked to check, not blocked.
  const [enrollmentSequenceWarn, setEnrollmentSequenceWarn] = useState("");
  const sequenceCheckedRef = useRef("");  // the ID the nurse said is right
  const timeCheckedRef = useRef("");      // B5 time notes already confirmed on Save
  // While the number is still being typed: the next one for this blender.
  const [enrollmentNextHint, setEnrollmentNextHint] = useState(null);
  const SITE_ID_MAP = {
    PGIMER: "01", GMCH: "02", IOG: "03", AFMC: "04", "GMCH-A": "05", AMC: "06",
  };
  const siteCode = SITE_ID_MAP[siteName] || "00";
  /** Format enrollment ID as `{site}-{A|B|C|D}-{###}` with site autofilled. */
  const formatEnrollmentId = (raw, site = siteCode) => {
    const site2 = String(site || "00").padStart(2, "0").slice(0, 2);
    let cleaned = String(raw || "").toUpperCase().replace(/[^A-D0-9]/g, "");
    if (cleaned.startsWith(site2)) cleaned = cleaned.slice(2);
    else if (/^\d{2}/.test(cleaned)) cleaned = cleaned.slice(2);
    let letter = "";
    let nums = "";
    for (const ch of cleaned) {
      if (!letter && /[A-D]/.test(ch)) letter = ch;
      else if (letter && /[0-9]/.test(ch) && nums.length < 3) nums += ch;
    }
    if (!letter) return `${site2}-`;
    if (!nums) return `${site2}-${letter}-`;
    return `${site2}-${letter}-${nums}`;
  };
  const isCompleteEnrollmentId = (v) => /^\d{2}-[A-D]-\d{3}$/.test(String(v || "").trim());
  const autoSaveTimer   = useRef(null);
  const lastSavedTimer = useRef(null);
  const isInitialRender = useRef(true);
  const formDataRef = useRef(null);
  /** Snapshot when entering Edit on a saved form — restored on Done Editing. */
  const editBaselineRef = useRef(null);
  const buildPayloadRef = useRef(null);
  // The record as the server last returned it (load or save). A field it
  // holds that the form now sends empty goes in cleared_fields, so the server
  // removes it: it otherwise skips empty values (audit 2026-12-07: a cleared
  // SpO2 or a stale transfusion method came back after reload).
  // Saved copy this page holds; sent with every save (utils/rowVersion.js).
  const rowVersionRef = useRef(NO_SAVED_FORM);
  const serverRecordRef = useRef(null);
  const isFormBLoadedRef = useRef(false);
  const autoSaveRef = useRef(null);
  const offlineQueueRef = useRef(false);
  /* True only after GET /birth-resuscitation succeeded — so autosave knows
     whether to PUT an existing row or POST a new one. */
  const hasBirthRecordRef = useRef(false);
  const isFieldEditable = !isSaved || isEditing;
  const isPgiSite = siteName === "PGIMER";
  const requiredMark = <span className="required">*</span>;
  const BABY_ADMISSION_RULES = {
    PGIMER: { label: "8. Baby Admission No.", placeholder: "Not assigned yet", min: 10, max: 10 },
    "GMCH-A": { label: "8. MRD Number for Baby", placeholder: "Not assigned yet", min: 4, max: 6 },
    AMC: { label: "8. Baby Admission No. (NICU only)", placeholder: "Not assigned yet", min: 11, max: 11 },
    GMCH: { label: "8. Baby Admission No.", placeholder: "Not assigned yet", min: 9, max: 11 },
    IOG: { label: "8. Baby MRD No. (same as UID)", placeholder: "Not assigned yet", min: 4, max: 6 },
  };
  const babyAdmissionRule = BABY_ADMISSION_RULES[siteName] || {
    label: "8. Baby Admission No.",
    placeholder: "Not assigned yet",
    min: 0,
    max: 15,
  };
  const babyAdmissionLabel = babyAdmissionRule.label;

  // "Baby Annual No." means something different per site — not just a
  // REDCap-only PGIMER field. GMCH-A has no equivalent number at all;
  // AMC's is really the delivery room logbook serial; IOG's is the SNCU
  // number. Sites with no entry here (GMCH-A, GMCH) don't show the field.
  const BABY_ANNUAL_RULES = {
    PGIMER: { label: "9. Baby Annual No.", placeholder: "4-digit annual number", min: 4, max: 4, numeric: true },
    AMC:    { label: "9. Delivery Room Logbook Serial No.", placeholder: "Logbook serial number", min: 0, max: 20, numeric: false },
    IOG:    { label: "9. SNCU No.", placeholder: "4-digit SNCU number", min: 4, max: 4, numeric: true },
  };
  const babyAnnualRule = BABY_ANNUAL_RULES[siteName] || null;

  const normalizeBabyAnnualInput = (raw) => {
    if (!babyAnnualRule) return raw;
    let v = String(raw ?? "");
    if (babyAnnualRule.numeric) {
      v = v.replace(/\D/g, "");
      if (babyAnnualRule.max) v = v.slice(0, babyAnnualRule.max);
    } else if (babyAnnualRule.max) {
      v = v.slice(0, babyAnnualRule.max);
    }
    return v;
  };

  const BLANK = {
    /* B1 */
    screening_id:"", enrollment_id:"", screening_datetime:"", number_of_babies:"1",
    mother_name_first:"", mother_name_surname:"", maternal_uid:"",
    contact_mother:"", contact_husband:"",
    baby_uid:"", baby_admission_no:"", baby_annual_no:"",
    /* B2 */
    date_of_birth:"", time_of_birth:"",
    gestation_weeks:"", gestation_days:"",
    gestation_rand_weeks:"", gestation_rand_days:"",  // auto-calc from DOB
    birth_weight:"", intrauterine_centile:"", gender:"", designated_gender:"",
    delivery_mode:"", vaginal_delivery_type:"", lscs_type:"",
    indication_for_delivery:[], indication_for_delivery_other:"",
    indication_edf_detail:"", fetal_indication_detail:"", obstetric_indication_detail:"",
    maternal_complication:"",
    /* B3 — hr_below_100 is CRF Q21 (HR < 100); stored inverted as hr_above_100 */
    poor_resp_efforts:"", poor_muscle_tone:"", hr_below_100:"",
    initial_steps:"", initial_steps_not_done_reason:"", initial_steps_not_done_other:"",
    initial_steps_not_required_reason:"", required_resuscitation:"",
    randomised:"", randomisation_date:"", strata:"", blender_letter:"",
    enrollment_reason_not_randomized:"", enrollment_reason_not_randomized_other:"",
    /* Randomised in error (backend randomised_in_error.py, PI 2026-11-11) */
    blender_activated:"", blender_activation_time:"", blender_activation_reason:"",
    blender_activation_reason_other:"", blender_activated_by:"",
    /* B4 */
    ppv_required:"",
    // SIB fields
    sib_peep_with:"", sib_peep_cmh2o:"",
    // T-piece fields
    tpiece_pip:"", tpiece_peep:"", tpiece_flow:"",
    interface_used:"", ppv_duration:"", device_ppv:"",
    intubation:"",
    chest_compression:"", cc_duration:"",
    adrenaline:"", adrenaline_dilution:"", adrenaline_route:[],
    med_doses:"", adrenaline_cumulative:"",
    fluid_bolus:"", fluid_bolus_doses:"", fluid_bolus_cumulative:"",
    placental_transfusion:"", transfusion_method:"",
    cord_clamp_timestamp:"", cord_clamp_time:"",
    time_to_respiration:"",
    spo2_5min:"", time_to_spo2_80:"",
    /* B6 */
    cord_blood_done:"", cord_blood_within_1hr:"", cord_blood_source:"",
    cord_ph:"", cord_sbe:"", cord_pco2:"",
    resus_failure:"",
    spo2_exit_trial_gas:"", total_resus_time:"",
    reason_exit_trial_gas:"", reason_exit_trial_gas_other:"",
    blender_stopped:"", blender_interrupt_reasons:[], blender_stopped_description:"",
    /* B5 intervention table — Oxygen, CPAP, Apgar only (CRF 48–50) */
    interventions:{
      oxygen:{}, cpap:{}, apgar:{},
    },
  };
  const [formData, setFormData] = useState(BLANK);

  useEffect(() => {
    const site = (siteName || "").trim();
    if (!site) { setPiName(""); return; }
    api.get(`/sites/${encodeURIComponent(site)}/pi-name`)
      .then(r => setPiName(r.data?.pi_name || ""))
      .catch(() => setPiName(""));
  }, [siteName]);
  // Live check (not just at Save) — birth can't be recorded as happening
  // before the mother was even screened.
  const birthBeforeScreening = (() => {
    if (!formData.date_of_birth || !formData.time_of_birth || !formData.screening_datetime) return false;
    return isBirthBeforeScreening(
      formData.date_of_birth,
      formData.time_of_birth,
      formData.screening_datetime,
    );
  })();
  /* Q22 only when any of Q19–21 indicates abnormality (not all Normal / No). */
  const birthConditionAllNormal =
    formData.poor_resp_efforts === "No" &&
    formData.poor_muscle_tone === "No" &&
    formData.hr_below_100 === "No";
  const set = patch => setFormData(p => ({ ...p, ...patch }));
  const lockEnrollmentNoPpv = () => {
    localStorage.setItem("enrollment_locked", "true");
    localStorage.setItem("enrollment_lock_reason", "no_ppv");
    window.dispatchEvent(new Event("storage"));
  };
  const lockEnrollmentResusFailure = () => {
    localStorage.setItem("enrollment_locked", "true");
    localStorage.setItem("enrollment_lock_reason", "resus_failure");
    window.dispatchEvent(new Event("storage"));
  };
  const clearEnrollmentResusFailureLock = () => {
    if (localStorage.getItem("enrollment_lock_reason") === "resus_failure") {
      localStorage.removeItem("enrollment_locked");
      localStorage.removeItem("enrollment_lock_reason");
      window.dispatchEvent(new Event("storage"));
    }
  };
  const applyResusFailureNaFields = () => {
    set({
      time_to_respiration: RESUS_FAILURE_NA,
      total_resus_time: RESUS_FAILURE_NA,
      blender_stopped: RESUS_FAILURE_NA,
      blender_interrupt_reasons: [],
      blender_stopped_description: "",
    });
    setErrors((p) => ({
      ...p,
      time_to_respiration: "",
      total_resus_time: "",
      intubation: "",
      chest_compression: "",
    }));
  };
  const clearResusFailureNaFields = () => {
    setFormData((prev) => {
      const patch = {};
      if (isResusFailureNa(prev.time_to_respiration)) patch.time_to_respiration = "";
      if (isResusFailureNa(prev.total_resus_time)) patch.total_resus_time = "";
      if (prev.blender_stopped === RESUS_FAILURE_NA) patch.blender_stopped = "";
      return Object.keys(patch).length ? { ...prev, ...patch } : prev;
    });
  };
  const applyInitialStepsNotRequired = (value = "No") => {
    set({
      initial_steps: value,
      ...(value === "NotDone" ? {} : { initial_steps_not_done_reason: "", initial_steps_not_done_other: "" }),
      ...(value === "No" ? {} : { initial_steps_not_required_reason: "" }),
      required_resuscitation: "No",
      randomised: "",
      randomisation_date: "",
      strata: "",
      enrollment_reason_not_randomized: "",
      enrollment_reason_not_randomized_other: "",
    });
    lockEnrollmentNoPpv();
  };
  const handleChange = e => {
    const { name, value } = e.target;
    if (name === "gender") {
      set({ gender: value, designated_gender: value === "DSD" ? formData.designated_gender : "" });
      return;
    }
    set({ [name]: value });
  };

  const chartSex = formData.gender === "DSD" ? formData.designated_gender : formData.gender;

  // Native <input type="time"> defers to the OS/browser locale for its
  // picker UI, which shows AM/PM on many Windows/US-locale setups even
  // though the stored value is 24-hour — lang="en-GB" doesn't reliably
  // override this across Chrome versions. This formats a plain text field
  // into a guaranteed 24-hour HH:MM (or HH:MM:SS) value as the user types.
  // Digit-by-digit formatting is no longer needed for time_of_birth/
  // cord_clamp_timestamp — replaced by the dropdown picker below.

  // Plain HH:MM:SS string helpers backing ModernTimeInput (all three
  // segments now live in the picker itself).
  const getTimePart = (field, part) => {
    const normalized = normalizeTimeForInput(formData[field] || "");
    const [hh, mm, ss] = (normalized || "").split(":");
    return part === "h" ? (hh ?? "") : part === "m" ? (mm ?? "") : (ss ?? "");
  };
  const handleTimeChange = (field, newH, newM, newS) => {
    const hh = newH === null ? "" : String(newH).padStart(2, "0");
    const mm = newM === null ? "" : String(newM).padStart(2, "0");
    const ss = newS === null ? "" : String(newS).padStart(2, "0");
    const next = (hh || mm || ss) ? `${hh || "00"}:${mm || "00"}:${ss || "00"}` : "";
    // Update time + auto-fill field 44 in one write so 44 never stays blank
    // after 43 is entered (also covers HH:MM / ISO time_of_birth from API).
    // Only store elapsed when clinically valid (0–300s); larger values (e.g.
    // midnight-wrap mis-entry) must not autosave or the API returns 422.
    setFormData(p => {
      const updated = { ...p, [field]: next };
      if (field === "time_of_birth" || field === "cord_clamp_timestamp") {
        const birth = field === "time_of_birth" ? next : updated.time_of_birth;
        const clamp = field === "cord_clamp_timestamp" ? next : updated.cord_clamp_timestamp;
        const elapsed = cordClampElapsedSeconds(birth, clamp);
        if (elapsed !== null) {
          // Clamp before birth: 35 stays blank (user 2026-12-12)
          updated.cord_clamp_time = clampBeforeBirth(elapsed) ? "" : String(elapsed);
        } else if (!clamp) {
          updated.cord_clamp_time = "";  // 35 is never typed (PI 2026-12-08)
        }
      }
      return updated;
    });
  };

  /* Earliest calendar day the baby could have been born — the day of
     screening (Form A). Feeds DatePicker's minDate so dates before
     screening are greyed out and cannot be clicked at all. */
  const screeningDateOnly = calendarDateFromDatetime(formData.screening_datetime);

  /* End of today — same pattern as ScreeningForm. Using raw `new Date()`
     as maxDate includes the current clock time, which can grey out "today"
     around midnight. End-of-day keeps the picker on calendar dates only so
     a birth recorded 1–2 days late (ward workload) is still selectable. */
  const todayEnd = new Date();
  todayEnd.setHours(23, 59, 59, 999);

  /* Guarded Time of Birth setter: if Date of Birth is the screening day
     and the click would land before the Form A clock (hour 05 with
     minutes still 00, screening 05:50), lift to the screening time so
     05:53 can be composed. Earlier calendar days are already blocked by
     the DatePicker. */
  // PI 2026-12-08: the picked time is kept (no snapping to the screening
  // time, no dropped clicks); a time past now comes back to now, and a time
  // before Form A's screening time is kept with a message (Save refuses it).
  const handleTimeOfBirthChange = (h, m, s) => {
    const next = birthClockPick(h, m, s, formData.date_of_birth, formData.screening_datetime);
    setErrors(p => ({
      ...p,
      time_of_birth: next.beforeScreening
        ? `Before the Form A screening time (${screeningClockLabel(formData.screening_datetime)}). If the baby was born earlier, correct the Screening Date & Time in Form A.`
        : next.cappedToNow
          ? "Cannot be in the future: set to the current time."
          : "",
    }));
    handleTimeChange("time_of_birth", next.hour, next.minute, next.second);
  };

  // "Now" for the picker's upper limit, refreshed every 30 s while the
  // birth date is today: a page left open no longer keeps an old limit.
  const [clockNow, setClockNow] = useState(() => new Date());
  useEffect(() => {
    const t = setInterval(() => setClockNow(new Date()), 30000);
    return () => clearInterval(t);
  }, []);
  const birthClockCap = maxBirthClockHms(formData.date_of_birth, clockNow);

  const endParticipation = formData.required_resuscitation === "No";
  const times = ["1","5","10","15","20"];
  const yn  = v => v === "Yes" ? true : v === "No" ? false : null;
  const num = v => v === "" ? 0 : Number(v);
  const optionalNum = v => {
    if (v === "" || v === null || v === undefined) return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  };
  /** Autosave-safe: omit out-of-range values so draft PUTs don't 422. */
  const optionalNumInRange = (v, min, max) => {
    const n = optionalNum(v);
    if (n === null) return null;
    if (n < min || n > max) return null;
    return n;
  };
  const durationToSeconds = value => {
    if (value === "" || value === null || value === undefined) return null;
    const match = String(value).match(/^(\d{1,3}):([0-5]\d)$/);
    return match ? Number(match[1]) * 60 + Number(match[2]) : null;
  };
  /** 45. Total time for resuscitation: whole seconds (user 2026-12-24, was
   *  MM:SS); an old MM:SS value is still read. */
  const resusSeconds = value => {
    const s = String(value ?? "").trim();
    if (/^\d{1,4}$/.test(s)) return Number(s);
    return durationToSeconds(s);
  };
  /** 36 (seconds) must not exceed 45 (seconds). */
  const spontaneousExceedsApgar = (resp, total) => {
    if (isResusFailureNa(resp) || isResusFailureNa(total)) return false;
    const r = optionalNum(resp);
    const t = resusSeconds(total);
    return r != null && t != null && r > t;
  };
  /** 36 holds a real time (not N/A): the baby responded, so 43.
   *  Resuscitation failure = Yes would be a mismatch (PI 2026-12-08). */
  const babyMadeEfforts =
    !isResusFailureNa(formData.time_to_respiration)
    && optionalNum(formData.time_to_respiration) != null;
  // B5 (user 2026-12-12): warnings, Save asks once (utils/formBTimeChecks.js)
  const spo2TimeText = spo2TimeNote(formData.spo2_5min, formatDurationMs(formData.time_to_spo2_80));
  const ppvTotalText = ppvTotalNote(formData.ppv_duration, formData.total_resus_time);
  // 36 > 28 (user 2026-12-28) (PI 2026-12-27): a warning, Save asks once, data query -- not a refusal
  const ppvEffortsText = formData.randomised !== "No"
    ? ppvEffortsNote(formData.ppv_duration, formData.time_to_respiration) : "";
  // User 2026-12-26: 19/20/21 not normal but 22 Not required
  const initialStepsText = initialStepsNote(formData.poor_resp_efforts, formData.poor_muscle_tone,
    formData.hr_below_100, formData.initial_steps);
  // User 2026-12-18: Deferred clamping with the cord clamped under 30 sec after birth
  const deferredClampText = formData.placental_transfusion === "Yes"
    ? deferredClampNote(formData.transfusion_method, formData.cord_clamp_time) : "";

  useEffect(() => {
    if (siteName === "IOG" && formData.baby_admission_no !== formData.baby_uid) {
      set({ baby_admission_no: formData.baby_uid || "" });
    }
  }, [siteName, formData.baby_uid, formData.baby_admission_no]); // eslint-disable-line
  const secondsToDuration = value => {
    if (value === "" || value === null || value === undefined) return "";
    const total = Number(value);
    return `${String(Math.floor(total / 60)).padStart(2, "0")}:${String(total % 60).padStart(2, "0")}`;
  };

  /* ── Gestation at randomization (screening GA + elapsed calendar days) ── */
  useEffect(() => {
    if (!formData.date_of_birth || !formData.screening_datetime || !formData.gestation_weeks) {
      if (formData.gestation_rand_weeks !== "" && formData.gestation_rand_weeks != null) {
        set({ gestation_rand_weeks: "", gestation_rand_days: "" });
      }
      return;
    }
    const screeningGA = Number(formData.gestation_weeks) * 7 + Number(formData.gestation_days ?? 0);
    const screeningDay = calendarDateFromDatetime(formData.screening_datetime);
    const birthDay = new Date(`${formData.date_of_birth}T00:00:00`);
    if (!screeningDay || isNaN(birthDay)) return;
    screeningDay.setHours(0, 0, 0, 0);
    birthDay.setHours(0, 0, 0, 0);
    const elapsedDays = Math.max(0, Math.round((birthDay - screeningDay) / 86400000));
    const randomisationGA = screeningGA + elapsedDays;
    const randW = Math.floor(randomisationGA / 7);
    const randD = randomisationGA % 7;
    if (Number(formData.gestation_rand_weeks) !== randW || Number(formData.gestation_rand_days) !== randD) {
      set({ gestation_rand_weeks: randW, gestation_rand_days: randD });
    }
  }, [formData.date_of_birth, formData.screening_datetime, formData.gestation_weeks, formData.gestation_days]); // eslint-disable-line

  /* ── Intrauterine growth centile (auto, INTERGROWTH-21st Very Preterm) ──
     Uses GA at randomization (= GA at birth) + birth weight + gender against
     the official INTERGROWTH-21st Very Preterm birthweight reference
     (Villar et al. Lancet 2016) to auto-fill field 16. Only covers 24+0-32+6
     weeks and Male/Female — outside that (later GA, or DSD) the field is
     left for manual entry, since this specific chart doesn't apply.
     Tracks the last value it auto-set so a nurse's own manual override is
     never silently clobbered on a later re-render. */
  const lastAutoCentileRef = useRef(null);
  useEffect(() => {
    const weeks = Number(formData.gestation_rand_weeks);
    const days  = Number(formData.gestation_rand_days);
    const weightKg = Number(formData.birth_weight) / 1000;
    const calc = calculateVeryPretermBirthWeightCentile({
      weightGrams: Number(formData.birth_weight),
      weeks,
      days,
      sex: chartSex,
    });
    const current = formData.intrauterine_centile;
    const wasUntouchedOrAuto =
      current === "" ||
      current === lastAutoCentileRef.current ||
      isLegacyBracketCentileFieldValue(current);

    if (!calc) {
      // FIX: out of chart range (or missing inputs) — previously this just
      // returned and left whatever number was auto-filled earlier sitting
      // in the field, which looks like a valid answer even though the GA
      // has since moved outside 24+0-32+6 weeks (e.g. after correcting
      // Date of Birth). Clear it, but only if it's a value WE auto-set —
      // never touch something the nurse typed in manually.
      if (wasUntouchedOrAuto && current !== "") set({ intrauterine_centile: "" });
      lastAutoCentileRef.current = null;
      return;
    }

    const autoValue = calc.centileFormatted;
    if (wasUntouchedOrAuto && current !== autoValue) {
      // Writes via set(), not the input onChange (digits-only regex is for manual entry).
      set({ intrauterine_centile: autoValue });
    }
    lastAutoCentileRef.current = autoValue;
  }, [formData.gestation_rand_weeks, formData.gestation_rand_days, formData.birth_weight, formData.gender, formData.designated_gender]); // eslint-disable-line

  /* ── Strata — auto-derived from Gestation at Randomization ──
     Strata buckets exist purely to split the two eligible GA bands (24–27+6
     vs 28–31+6 weeks); since that number is already computed above from
     data already on file, there's no reason to make the nurse pick it
     manually — that's just a second chance to enter it wrong. Only fills
     in once GA-at-randomization is actually known, and never overwrites a
     value already loaded from a saved record (e.g. one entered before this
     was automated, or a legacy manual edit) unless it's inconsistent with
     the computed GA, so we don't fight a genuine correction. */
  useEffect(() => {
    if (formData.randomised !== "Yes") return;
    if (formData.gestation_rand_weeks === "" || formData.gestation_rand_weeks === null) return;
    const totalDays = Number(formData.gestation_rand_weeks) * 7 + Number(formData.gestation_rand_days || 0);
    const computedStrata = totalDays < (28 * 7) ? "< 28 weeks" : "≥ 28 – 31 weeks";
    if (formData.strata !== computedStrata) set({ strata: computedStrata });
  }, [formData.randomised, formData.gestation_rand_weeks, formData.gestation_rand_days]); // eslint-disable-line

  /* ── Guard: "Responded to resuscitation" is not a valid exit reason once
     Resuscitation failure (Q55) = Yes — covers records loaded from the
     server that predate this rule, not just live edits. ── */
  useEffect(() => {
    if (formData.resus_failure === "Yes" && formData.reason_exit_trial_gas === "Responded to resuscitation") {
      set({ reason_exit_trial_gas: "" });
    }
  }, [formData.resus_failure]); // eslint-disable-line

  useEffect(() => {
    if (formData.resus_failure === "Yes") {
      lockEnrollmentResusFailure();
      const needsNa =
        !isResusFailureNa(formData.time_to_respiration)
        || !isResusFailureNa(formData.total_resus_time)
        || formData.blender_stopped !== RESUS_FAILURE_NA;
      if (needsNa) applyResusFailureNaFields();
      return;
    }
    if (formData.resus_failure === "No") {
      clearEnrollmentResusFailureLock();
      clearResusFailureNaFields();
    }
  }, [formData.resus_failure]); // eslint-disable-line

  /* ── Blender Unit ID (field 61) from Enrollment ID letter ── */
  useEffect(() => {
    const fromEid = blenderLetterFromEnrollmentId(formData.enrollment_id);
    if (formData.blender_letter !== fromEid) set({ blender_letter: fromEid });
  }, [formData.enrollment_id]); // eslint-disable-line

  /* When Q19–Q21 are all Normal / No, Q22 is N/A — auto “Not required”. */
  useEffect(() => {
    if (!birthConditionAllNormal) return;
    const alreadySet =
      formData.initial_steps === "No" &&
      formData.required_resuscitation === "No" &&
      !formData.randomised &&
      !formData.randomisation_date &&
      !formData.strata &&
      !formData.enrollment_reason_not_randomized &&
      !formData.enrollment_reason_not_randomized_other;
    if (alreadySet) {
      if (localStorage.getItem("enrollment_lock_reason") !== "no_ppv") {
        lockEnrollmentNoPpv();
      }
      return;
    }
    applyInitialStepsNotRequired();
  }, [
    birthConditionAllNormal,
    formData.poor_resp_efforts,
    formData.poor_muscle_tone,
    formData.hr_below_100,
  ]); // eslint-disable-line

  /* ── Cord-clamping time in seconds from birth (field 44) ── */
  useEffect(() => {
    const elapsed = cordClampElapsedSeconds(
      formData.time_of_birth,
      formData.cord_clamp_timestamp,
    );
    if (elapsed === null) return;
    // B5 (2026-12-12): a clamp time before birth says so, not "≤ 300 sec"
    const cordMsg = cordClampMessage(elapsed);
    // Clamp before birth: 35 stays blank, the message explains (user 2026-12-12)
    const asStr = clampBeforeBirth(elapsed) ? "" : String(elapsed);
    if (String(formData.cord_clamp_time ?? "") === asStr) {
      setErrors(p => ({
        ...p,
        cord_clamp_time: cordMsg,
      }));
      return;
    }
    set({ cord_clamp_time: asStr });
    setErrors(p => ({
      ...p,
      cord_clamp_time: cordMsg,
    }));
  }, [formData.time_of_birth, formData.cord_clamp_timestamp]); // eslint-disable-line

  /* ── Online / Offline detection ── */
  useEffect(() => {
    const goOnline  = () => {
      setIsOnline(true);
      // If we had a queued save, flush it now (autoSave read via ref to
      // avoid a temporal-dead-zone reference to the const defined below).
      if (offlineQueueRef.current) {
        setOfflineQueue(false);
        autoSaveRef.current?.();
      }
    };
    const goOffline = () => setIsOnline(false);
    window.addEventListener("online",  goOnline);
    window.addEventListener("offline", goOffline);
    return () => {
      window.removeEventListener("online",  goOnline);
      window.removeEventListener("offline", goOffline);
    };
  }, []);

  /* ── Unsaved changes — warn on tab close / navigate away ── */
  useEffect(() => {
    const handler = e => {
      if (!isDirty) return;
      e.preventDefault();
      e.returnValue = "";
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [isDirty]);

  /* ── Mark form dirty only after user edits (not on initial load / readonly) ── */
  useEffect(() => {
    if (!isFormBLoaded) return;
    if (isInitialRender.current) { isInitialRender.current = false; return; }
    if (isSaved && !isEditing) return;
    setIsDirty(true);
  }, [formData, isFormBLoaded, isSaved, isEditing]); // eslint-disable-line

  /* ── Refresh "last saved X mins ago" every 30 seconds ── */
  useEffect(() => {
    lastSavedTimer.current = setInterval(() => {
      // force re-render to update the relative time string
      setLastSaved(prev => prev ? new Date(prev) : prev);
    }, 30000);
    return () => clearInterval(lastSavedTimer.current);
  }, []);

  /* ── Relative time ── */
  const relT = relativeTime;

  /* ── Apgar colour ── */
  const apgarCls = v => {
    if(!v&&v!==0)return""; const n=Number(v);
    if(n<=3)return"apgar-red"; if(n<=6)return"apgar-yellow"; return"apgar-green";
  };

  const handleIntv = (type, time, val) =>
    setFormData(p => ({
      ...p,
      interventions: {
        ...p.interventions,
        [type]: { ...(p.interventions?.[type] || {}), [time]: val },
      },
    }));

  // Later minutes stay editable after a ≥7 score so deterioration
  // (e.g. 8 at 5 min, 4 at 15 min) can be recorded.
  const isLaterApgarGated = (_time) => false;

   /* ── Shared payload builder (used by saveForm, saveDraft, autoSave) ──
      Drafts and auto-saves are just unvalidated saves: empty fields are sent
      as null (all columns are nullable) rather than fabricated sentinel
      values, so partially-filled forms persist without corrupting clinical
      data or tripping the backend range validators. */
  const buildPayloadFrom = useCallback((fd, explicitlySaved = false) => {
    return withClearedFields({
      screening_id:        fd.screening_id || null,
      enrollment_id:       fd.enrollment_id || null,
      baby_number:         babyNumberRef.current,
      number_of_babies:    Math.max(babyNumberRef.current, parseInt(fd.number_of_babies, 10) || 1),
      mother_name_first:   fd.mother_name_first || null,
      mother_name_surname: fd.mother_name_surname || null,
      maternal_uid:        fd.maternal_uid || null,
      contact_mother:      fd.contact_mother || null,
      contact_husband:     fd.contact_husband || null,
      baby_uid:            fd.baby_uid || null,
      baby_admission_no:   fd.baby_admission_no || null,
      baby_annual_no:      fd.baby_annual_no || null,
      gestation_weeks:     optionalNumInRange(fd.gestation_weeks, 18, 42),
      gestation_days:      optionalNumInRange(fd.gestation_days, 0, 6),
      gestation_rand_weeks: optionalNumInRange(fd.gestation_rand_weeks, 18, 42),
      gestation_rand_days: optionalNumInRange(fd.gestation_rand_days, 0, 6),
      birth_weight:        optionalNumInRange(fd.birth_weight, 300, 6000),
      intrauterine_centile: fd.intrauterine_centile || null,
      date_of_birth:       fd.date_of_birth
        ? String(fd.date_of_birth).slice(0, 10) : null,
      time_of_birth:       fd.time_of_birth || null,
      gender:              fd.gender || null,
      designated_gender:   fd.gender === "DSD" ? (fd.designated_gender || null) : null,
      indication_for_delivery: (fd.indication_for_delivery || []).join(", ") || null,
      indication_for_delivery_other: fd.indication_for_delivery_other || null,
      indication_edf_detail: fd.indication_edf_detail || null,
      fetal_indication_detail: fd.fetal_indication_detail || null,
      obstetric_indication_detail: fd.obstetric_indication_detail || null,
      delivery_mode:       fd.delivery_mode || null,
      vaginal_delivery_type: fd.vaginal_delivery_type || null,
      lscs_type:           fd.lscs_type || null,
      maternal_complication: fd.maternal_complication || null,
      poor_resp_efforts:   yn(fd.poor_resp_efforts),
      poor_muscle_tone:    yn(fd.poor_muscle_tone),
      /* CRF asks HR < 100; DB column remains hr_above_100 (inverted). */
      hr_above_100:        fd.hr_below_100 === "Yes" ? false
                          : fd.hr_below_100 === "No" ? true
                          : null,
      // 21 "Not known" (user 2026-12-28): hr_above_100 stays null
      hr_not_known:        fd.hr_below_100 === "NotKnown" ? true : fd.hr_below_100 ? false : null,
      // 22: "NotDone" (user 2026-12-26) is stored as initial_steps false + initial_steps_not_done
      initial_steps:       fd.initial_steps === "NotDone" ? false : yn(fd.initial_steps),
      initial_steps_not_done: fd.initial_steps === "NotDone" ? true
                          : (fd.initial_steps === "Yes" || fd.initial_steps === "No") ? false : null,
      initial_steps_not_done_reason: fd.initial_steps === "NotDone" ? (fd.initial_steps_not_done_reason || null) : null,
      initial_steps_not_done_other: fd.initial_steps === "NotDone" && fd.initial_steps_not_done_reason === "Other"
                          ? (fd.initial_steps_not_done_other || "").trim() || null : null,
      // 22 (b): why initial steps were Not required (user 2026-12-28)
      initial_steps_not_required_reason: fd.initial_steps === "No"
                          ? (fd.initial_steps_not_required_reason || "").trim() || null : null,
      required_resuscitation: yn(fd.required_resuscitation),
      /* Q23 Required implies PPV (Q29 details) — store as true on that path */
      ppv_required:        fd.required_resuscitation === "Yes" ? true : yn(fd.ppv_required),
      device_ppv:          fd.device_ppv || null,
      sib_peep_with:       fd.sib_peep_with || null,
      sib_peep_cmh2o:      optionalNum(fd.sib_peep_cmh2o),
      tpiece_pip:          optionalNum(fd.tpiece_pip),
      tpiece_peep:         optionalNum(fd.tpiece_peep),
      tpiece_flow:         optionalNum(fd.tpiece_flow),
      interface_used:      fd.interface_used || null,
      intubation:          yn(fd.intubation),
      chest_compression:   yn(fd.chest_compression),
      ppv_duration:        optionalNum(fd.ppv_duration),
      cc_duration:         optionalNum(fd.cc_duration),
      adrenaline:          yn(fd.adrenaline),
      adrenaline_dilution: fd.adrenaline_dilution || null,
      adrenaline_route:    (fd.adrenaline_route || []).join(", ") || null,
      med_doses:           optionalNum(fd.med_doses),
      adrenaline_cumulative: optionalNum(fd.adrenaline_cumulative),
      fluid_bolus:         yn(fd.fluid_bolus),
      fluid_bolus_doses:   optionalNum(fd.fluid_bolus_doses),
      fluid_bolus_cumulative: optionalNum(fd.fluid_bolus_cumulative),
      placental_transfusion: yn(fd.placental_transfusion),
      transfusion_method:  fd.placental_transfusion === "Yes" ? (fd.transfusion_method || null) : null,
      cord_clamp_timestamp: fd.cord_clamp_timestamp || null,
      cord_clamp_time:     optionalNumInRange(fd.cord_clamp_time, 0, 300),
      time_to_respiration: isResusFailureNa(fd.time_to_respiration) ? null : optionalNum(fd.time_to_respiration),
      spo2_5min:           optionalNumInRange(fd.spo2_5min, 1, 100),
      time_to_spo2_80:     durationToSeconds(formatDurationMs(fd.time_to_spo2_80)),
      randomised:          yn(fd.randomised),
      strata:              fd.strata || null,
      randomisation_date:  fd.randomisation_date
        ? String(fd.randomisation_date).slice(0, 10) : null,
      enrollment_reason_not_randomized: fd.enrollment_reason_not_randomized || null,
      enrollment_reason_not_randomized_other: fd.enrollment_reason_not_randomized_other || null,
      /* Randomised in error: only an explicit Save records the activation
         (the server needs the blender's complete enrollment ID); autosave
         leaves the saved answer as it is. PPV required -> never in error. */
      blender_activated: fd.required_resuscitation === "Yes" ? false
        : fd.required_resuscitation !== "No" ? null
        : fd.blender_activated === "Yes" ? (explicitlySaved ? true : null)
        : false,
      blender_activation_time: fd.blender_activated === "Yes" ? (fd.blender_activation_time || null) : null,
      blender_activation_reason: fd.blender_activated === "Yes" ? (fd.blender_activation_reason || null) : null,
      blender_activation_reason_other: fd.blender_activated === "Yes" && fd.blender_activation_reason === "Other"
        ? (fd.blender_activation_reason_other || null) : null,
      blender_activated_by: fd.blender_activated === "Yes" ? (fd.blender_activated_by || null) : null,
      resus_failure:       yn(fd.resus_failure),
      cord_blood_done:     yn(fd.cord_blood_done),
      cord_blood_within_1hr: yn(fd.cord_blood_within_1hr),
      cord_blood_source:   fd.cord_blood_source || null,
      cord_ph:             optionalNumInRange(fd.cord_ph, 6.8, 7.8),
      cord_sbe:            optionalNumInRange(fd.cord_sbe, -30, 30),
      cord_pco2:           optionalNumInRange(fd.cord_pco2, 0, 200),
      spo2_exit_trial_gas: optionalNumInRange(fd.spo2_exit_trial_gas, 1, 100),
      total_resus_time:    (() => {
        if (isResusFailureNa(fd.total_resus_time)) return RESUS_FAILURE_NA;
        const sec = resusSeconds(fd.total_resus_time);
        return sec == null ? null : String(sec);
      })(),
      reason_exit_trial_gas: fd.reason_exit_trial_gas==="Other"
        ? fd.reason_exit_trial_gas_other : fd.reason_exit_trial_gas,
      blender_stopped:     fd.blender_stopped === RESUS_FAILURE_NA ? null : yn(fd.blender_stopped),
      blender_interrupt_reasons: fd.blender_stopped === "Yes"
        ? ((fd.blender_interrupt_reasons || []).join(", ") || null)
        : null,
      blender_stopped_description: fd.blender_stopped === "Yes"
        && (fd.blender_interrupt_reasons || []).includes(BLENDER_ABRUPT_REASON)
        ? (fd.blender_stopped_description || null)
        : null,
      blender_letter:      blenderLetterFromEnrollmentId(fd.enrollment_id)
        || (["A", "B", "C", "D"].includes(fd.blender_letter) ? fd.blender_letter : null),
      interventions:       {
        oxygen: fd.interventions?.oxygen || {},
        cpap: fd.interventions?.cpap || {},
        apgar: fd.interventions?.apgar || {},
      },
      // Green tick + audit flag only on explicit Save — autosave/draft must not
      // clear the sidebar tick when a nurse toggles a field in Edit mode.
      ...(explicitlySaved
        ? { explicitly_saved: true, is_complete: formCompleteRef.current }
        : {}),
    }, serverRecordRef.current);
  }, []);

  const buildPayload = useCallback(
    () => buildPayloadFrom(formData, false),
    [formData, buildPayloadFrom]
  );

  formDataRef.current = formData;
  buildPayloadRef.current = buildPayload;
  isFormBLoadedRef.current = isFormBLoaded;
  offlineQueueRef.current = offlineQueue;

  /* ── Validate ── */
  const validate = () => {
    const m = [];
    const add = (label,field) => m.push({label,fieldName:field});
    // Baby UID and Admission Number are optional — the baby's hospital file
    // may not exist yet when Form B is first entered. Format is still
    // checked if a value has been typed.
    if(formData.baby_uid && !/^\d{1,12}$/.test(formData.baby_uid))
      add("B1. Baby UID must contain 1–12 digits", "baby_uid");
    if (babyUidDuplicateWarn)
      add(`B1. ${babyUidDuplicateWarn.replace(/^⚠️\s*/, "")}`, "baby_uid");
    if (enrollmentDuplicateWarn)
      add(`B3. ${enrollmentDuplicateWarn.replace(/^⚠️\s*/, "")}`, "enrollment_id");
    if(formData.baby_admission_no && !new RegExp(`^\\d{${babyAdmissionRule.min},${babyAdmissionRule.max}}$`).test(formData.baby_admission_no))
      add(`B1. ${babyAdmissionRule.label.replace(/^8\\.\\s*/, "")} must be ${babyAdmissionRule.min === babyAdmissionRule.max ? `${babyAdmissionRule.max}` : `${babyAdmissionRule.min}-${babyAdmissionRule.max}`} digits`, "baby_admission_no");
    if (babyAnnualRule && babyAnnualRule.numeric && formData.baby_annual_no) {
      const ok = new RegExp(`^\\d{${babyAnnualRule.min},${babyAnnualRule.max}}$`).test(formData.baby_annual_no);
      if (!ok) {
        add(
          `B1. ${babyAnnualRule.label.replace(/^9\.\s*/, "")} must be exactly ${babyAnnualRule.max} digits`,
          "baby_annual_no"
        );
      }
    }
    if(!formData.date_of_birth)      add("B2. Date of Birth",         "date_of_birth");
    if(!formData.time_of_birth)      add("B2. Time of Birth",         "time_of_birth");
    if(!formData.birth_weight)       add("B2. Birth Weight",          "birth_weight");
    if(formData.birth_weight && (Number(formData.birth_weight)<300 || Number(formData.birth_weight)>6000))
      add("B2. Birth Weight must be 300–6000 g", "birth_weight");
    if(formData.date_of_birth && new Date(`${formData.date_of_birth}T00:00:00`) > new Date())
      add("B2. Date of Birth cannot be in the future", "date_of_birth");
    if (formData.date_of_birth && formData.time_of_birth
        && isBirthDateTimeInFuture(formData.date_of_birth, formData.time_of_birth)) {
      add("B2. Date & Time of Birth cannot be in the future", "time_of_birth");
    }
    if(formData.date_of_birth && formData.time_of_birth && formData.screening_datetime) {
      if (isBirthBeforeScreening(
        formData.date_of_birth,
        formData.time_of_birth,
        formData.screening_datetime,
      ))
        add("B2. Date & Time of Birth cannot be before the Screening Date & Time (Form A)", "time_of_birth");
    }
    if(!formData.gender)             add("B2. Gender",                "gender");
    if (
      formData.intrauterine_centile !== ""
      && formData.intrauterine_centile !== "<3rd centile"
      && (Number(formData.intrauterine_centile) < 0 || Number(formData.intrauterine_centile) > 100)
    )
      add("B2. Intrauterine centile must be 0–100", "intrauterine_centile");
    if(!formData.delivery_mode)      add("B2. Delivery Mode",         "delivery_mode");
    if(formData.delivery_mode==="Vaginal" && !formData.vaginal_delivery_type)
      add("B2. Vaginal Delivery Type", "vaginal_delivery_type");
    if(formData.delivery_mode==="LSCS" && !formData.lscs_type)
      add("B2. LSCS Type", "lscs_type");
    if(!(formData.indication_for_delivery||[]).length)
      add("B2. Indication for Delivery", "indication_for_delivery");
    if((formData.indication_for_delivery||[]).includes("Other") && !formData.indication_for_delivery_other)
      add("B2. Other Delivery Indication", "indication_for_delivery_other");
    if(!formData.poor_resp_efforts)  add("B3. Respiratory Effort",    "poor_resp_efforts");
    if(!formData.poor_muscle_tone)   add("B3. Muscle Tone",           "poor_muscle_tone");
    if(!formData.hr_below_100)       add("B3. HR < 100",              "hr_below_100");
    if(!birthConditionAllNormal && !formData.initial_steps)
      add("B3. Initial Steps",         "initial_steps");
    if(!birthConditionAllNormal && formData.initial_steps==="NotDone") {
      if(!formData.initial_steps_not_done_reason)
        add("B3. 22 (a). Reason for not performing initial steps", "initial_steps_not_done_reason");
      else if(!NOT_DONE_REASONS.includes(formData.initial_steps_not_done_reason))
        add("B3. 22 (a). Choose Declared stillbirth, Decision to forego resuscitation or Other", "initial_steps_not_done_reason");
      else if(formData.initial_steps_not_done_reason===ND_OTHER && !(formData.initial_steps_not_done_other||"").trim())
        add("B3. 22 (a). Other reason for not performing initial steps", "initial_steps_not_done_other");
    }
    if(!birthConditionAllNormal && formData.initial_steps==="No"
       && !(formData.initial_steps_not_required_reason||"").trim())
      add("B3. 22 (b). Reason initial steps were not required", "initial_steps_not_required_reason");
    // Q23 only when initial steps = Required
    if(!birthConditionAllNormal && formData.initial_steps==="Yes" && !formData.required_resuscitation)
      add("B3. Does baby require ventilation (PPV)?", "required_resuscitation");
    if(formData.required_resuscitation==="No" && formData.blender_activated==="Yes"){
      if(!isCompleteEnrollmentId(formData.enrollment_id))
        add(`B3. 25 (a). Enrollment ID shown by the blender (${siteCode}-A-001)`, "enrollment_id");
      if(!/^([01]\d|2[0-3]):[0-5]\d$/.test(formData.blender_activation_time||""))
        add("B3. Time the blender was activated (HH:MM)", "blender_activation_time");
      if(!formData.blender_activation_reason)
        add("B3. Why the blender was activated", "blender_activation_reason");
      if(formData.blender_activation_reason==="Other" && !formData.blender_activation_reason_other)
        add("B3. Other reason the blender was activated", "blender_activation_reason_other");
      if(!(formData.blender_activated_by||"").trim())
        add("B3. Who activated the blender", "blender_activated_by");
    }
    if(formData.required_resuscitation==="Yes"){
      if(!formData.randomised)       add("B3. Randomised?",           "randomised");
      if(formData.randomised==="Yes"){
        if(!formData.enrollment_id)  add("B3. Enrollment ID",         "enrollment_id");
        else if(!isCompleteEnrollmentId(formData.enrollment_id))
          add(`B3. Enrollment ID must be ${siteCode}-A-001`, "enrollment_id");
        if(!formData.randomisation_date) add("B3. Randomization Date","randomisation_date");
        else {
          const randDateErr = randomisationDateError(
            formData.randomisation_date,
            formData.date_of_birth,
          );
          if (randDateErr === "Cannot be before date of birth") {
            add("B3. Randomization Date cannot be before Date of Birth", "randomisation_date");
          } else if (randDateErr) {
            add(`B3. Randomization Date — ${randDateErr}`, "randomisation_date");
          }
        }
        if(!formData.strata)        add("B3. Strata",                 "strata");
      }
      if(formData.randomised==="No" && !formData.enrollment_reason_not_randomized)
        add("B3. Reason Not Randomized","enrollment_reason_not_randomized");
      if(formData.randomised==="No" && formData.enrollment_reason_not_randomized==="Other" && !formData.enrollment_reason_not_randomized_other)
        add("B3. Other Reason Not Randomized", "enrollment_reason_not_randomized_other");
      if(formData.randomised!=="No"){
      if(!formData.device_ppv)
        add("B4. PPV Device", "device_ppv");
      if(!formData.interface_used)
        add("B4. PPV Interface", "interface_used");
      if(!formData.ppv_duration)
        add("B4. PPV Duration", "ppv_duration");
      if(["Self-inflating bag","Both"].includes(formData.device_ppv) && !formData.sib_peep_with)
        add("B4. SIB PEEP Valve", "sib_peep_with");
      if(formData.sib_peep_with==="Yes" && !formData.sib_peep_cmh2o)
        add("B4. SIB PEEP Value", "sib_peep_cmh2o");
      if(["T-piece","Both"].includes(formData.device_ppv)){
        if(!formData.tpiece_pip) add("B4. T-piece PIP", "tpiece_pip");
        if(!formData.tpiece_peep) add("B4. T-piece PEEP", "tpiece_peep");
        if(!formData.tpiece_flow) add("B4. T-piece Flow", "tpiece_flow");
        else if (Number(formData.tpiece_flow) > 99)
          add("B4. T-piece Flow rate cannot be a 3-digit number (1–99 L/min)", "tpiece_flow");
      }
      if (formData.resus_failure === "Yes") {
        if (!formData.intubation) add("B4. Endotracheal Intubation", "intubation");
        else if (formData.intubation === "No") {
          add("B4. With resuscitation failure, Endotracheal Intubation cannot be No", "intubation");
        }
        if (!formData.chest_compression) add("B4. Chest Compressions", "chest_compression");
        else if (formData.chest_compression === "No") {
          add("B4. With resuscitation failure, Chest Compressions cannot be No", "chest_compression");
        }
      } else {
        if(!formData.intubation)      add("B4. Endotracheal Intubation", "intubation");
        if(!formData.chest_compression) add("B4. Chest Compressions",  "chest_compression");
      }
      if(formData.chest_compression==="Yes" && !formData.cc_duration)
        add("B4. Duration of Chest Compressions", "cc_duration");
      if(!formData.adrenaline)      add("B4. Epinephrine",            "adrenaline");
      if(formData.adrenaline==="Yes" && !formData.adrenaline_dilution)
        add("B4. Epinephrine Dilution", "adrenaline_dilution");
      if(formData.adrenaline==="Yes" && !(formData.adrenaline_route||[]).length)
        add("B4. Epinephrine Route", "adrenaline_route");
      if(!formData.fluid_bolus)     add("B4. Fluid Bolus",            "fluid_bolus");
      if(formData.fluid_bolus==="Yes" && !formData.fluid_bolus_doses)
        add("B4. Fluid Bolus Doses", "fluid_bolus_doses");
      if(formData.fluid_bolus==="Yes" && !formData.fluid_bolus_cumulative)
        add("B4. Fluid Bolus Cumulative Volume/Dose", "fluid_bolus_cumulative");
      if(!formData.placental_transfusion) add("B4. Placental Transfusion", "placental_transfusion");
      if(formData.placental_transfusion==="Yes" && !formData.transfusion_method)
        add("B4. Placental Transfusion Method", "transfusion_method");
      if(!formData.cord_clamp_timestamp)
        add("B4. Cord Clamp Timestamp", "cord_clamp_timestamp");
      // at least 1 sec after birth (user 2026-12-28, time keeping SOP)
      if(String(formData.cord_clamp_time ?? "") === "0")
        add("B4. 34. Cord clamped at must be at least 1 sec after 11. Time of Birth", "cord_clamp_timestamp");
      if (formData.resus_failure !== "Yes") {
        if(formData.time_to_respiration && optionalNum(formData.time_to_respiration)===null)
          add("B4. Time to Respiratory Efforts must be a whole number of seconds", "time_to_respiration");
        if(spontaneousExceedsApgar(formData.time_to_respiration, formData.total_resus_time))
          add("B4. 45. Total time for resuscitation must be equal to or more than 36. Time to spontaneous respiratory efforts", "time_to_respiration");
      }
      if(formData.time_to_spo2_80 && durationToSeconds(formatDurationMs(formData.time_to_spo2_80))===null)
        add("B4. Time to SpO2 >80% must be MM:SS", "time_to_spo2_80");
      if (formData.resus_failure !== "Yes") {
        if(formData.total_resus_time && resusSeconds(formData.total_resus_time)===null)
          add("B6. Total time for resuscitation must be a whole number of seconds", "total_resus_time");
      }
      if(!formData.cord_blood_done) add("B6. Cord Blood Analysis",     "cord_blood_done");
      if(formData.cord_blood_done==="No" && !formData.cord_blood_within_1hr)
        add("B6. Sample Within 1 Hour", "cord_blood_within_1hr");
      if(formData.cord_blood_done==="No" && formData.cord_blood_within_1hr==="Yes"){
        if(!formData.cord_blood_source) add("B6. Cord Blood Source", "cord_blood_source");
      }
      if(formData.cord_blood_done==="Yes" || (formData.cord_blood_done==="No" && formData.cord_blood_within_1hr==="Yes")){
        if(formData.cord_ph==="") add("B6. Cord Blood pH", "cord_ph");
        if(formData.cord_sbe==="") add("B6. Cord Blood SBE", "cord_sbe");
        if(formData.cord_pco2==="") add("B6. Cord Blood pCO2", "cord_pco2");
      }
      if(!formData.resus_failure)
        add("B6. Resuscitation Failure",  "resus_failure");
      if(!formData.reason_exit_trial_gas) add("B6. Reason for Exit",  "reason_exit_trial_gas");
      if(formData.reason_exit_trial_gas==="Other" && !formData.reason_exit_trial_gas_other)
        add("B6. Other Exit Reason", "reason_exit_trial_gas_other");
      if (formData.resus_failure === "Yes") {
        if (formData.blender_stopped !== RESUS_FAILURE_NA) {
          add("B6. PORTAL blender interrupted before 30 minutes", "blender_stopped");
        }
      } else {
        if(!formData.blender_stopped) add("B6. PORTAL blender interrupted before 30 minutes",  "blender_stopped");
        if(formData.blender_stopped==="Yes" && !(formData.blender_interrupt_reasons||[]).length)
          add("B6. Reason blender was interrupted", "blender_interrupt_reasons");
        if(formData.blender_stopped==="Yes"
            && (formData.blender_interrupt_reasons||[]).includes(BLENDER_ABRUPT_REASON)
            && !formData.blender_stopped_description)
          add("B6. Blender stopped abruptly — describe", "blender_stopped_description");
      }
      if(!["A","B","C","D"].includes(formData.blender_letter))
        add("B6. Blender Unit ID", "blender_letter");
      }
    }
    return m;
  };

  // Recomputed every render so every save — autosave included — sends the
  // current answer; the sidebar tick follows it (PI decision 2026-09-26).
  const formCompleteRef = useRef(false);
  formCompleteRef.current = validate().length === 0;

  const scrollToFirstError = missing => {
    if(!missing?.length) return;
    const el = document.querySelector(`[name="${missing[0].fieldName}"], #${missing[0].fieldName}`);
    if(el){el.scrollIntoView({behavior:"smooth",block:"center"});setTimeout(()=>el.focus?.(),400);}
  };

  /* ── Save ── */
  const saveForm = async () => {
    setMessage("");
    const missing = validate();
    if(missing.length>0){setMissingFields(missing);setShowMissingModal(true);return false;}
    const seqEid = String(formData.enrollment_id || "").trim();
    if (enrollmentSequenceWarn && sequenceCheckedRef.current !== seqEid) {
      // PI 2026-12-08: ask once per ID; the blender's number may truly skip.
      if (!window.confirm(`${enrollmentSequenceWarn}

Is ${seqEid} correct? OK = save with this ID, Cancel = go back and check.`)) {
        setErrors(p => ({ ...p, enrollment_id: "" }));
        document.querySelector('input[name="enrollment_id"]')?.focus();
        return false;
      }
      sequenceCheckedRef.current = seqEid;
    }
    // B5 (user 2026-12-12): SpO2 vs time to SpO2 > 80%, PPV vs total time.
    // Save asks once for the same answers; a data query follows if saved.
    const timeNotes = [initialStepsText, spo2TimeText, ppvTotalText, ppvEffortsText, deferredClampText].filter(Boolean);
    if (timeNotes.length && timeCheckedRef.current !== timeNotes.join("|")) {
      if (!window.confirm(`${timeNotes.join("\n")}\n\nOK = save as it is (a data query will be raised), Cancel = go back and check.`)) {
        document.querySelector(".cross-check-warn")?.scrollIntoView({ block: "center" });
        return false;
      }
      timeCheckedRef.current = timeNotes.join("|");
    }
    const payload = buildPayloadFrom(formData, true);
    try {
      const payloadEid = String(payload.enrollment_id || "").trim();
      const storedEid = String(getStoredId("current_enrollment_id") || "").trim();
      const sid = payload.screening_id || getStoredId("current_screening_id") || "";
      // Prefer the form value when it is complete. Never let a leftover "01-"
      // stub in localStorage override a finished enrollment ID the nurse typed.
      let existingId = "";
      if (isUsableEnrollmentId(payloadEid)) existingId = payloadEid;
      else if (isUsableEnrollmentId(storedEid)) existingId = storedEid;
      else if ((payload.randomised === false || payload.required_resuscitation === false) && sid)
        existingId = nrId(sid);
      if (!existingId) {
        setMessage("❌ Enrollment ID is required before saving.");
        return false;
      }
      // If autosave created a row under a stub ID, treat this as a new create.
      if (isUsableEnrollmentId(payloadEid) && storedEid && payloadEid !== storedEid
          && !isUsableEnrollmentId(storedEid)) {
        hasBirthRecordRef.current = false;
      }
      const body = { ...payload, enrollment_id: existingId };

      // FIX: hasBirthRecordRef can go stale (e.g. a previous save under a
      // different NR-/stub id, or the flag surviving a form reset) and PUT
      // to an enrollment_id that was never actually created, which the
      // backend correctly 404s. Self-heal by retrying as a create instead
      // of surfacing a crash â€” see api/axios.js for why this used to blow
      // up with "Cannot read properties of null" instead of a real error.
      let res;
      try {
        res = hasBirthRecordRef.current
          ? await api.put(`/birth-resuscitation/${existingId}`, body, withRowVersion(rowVersionRef))
          : await api.post("/birth-resuscitation/", body, withRowVersion(rowVersionRef));
      } catch (e) {
        if (hasBirthRecordRef.current && e?.response?.status === 404) {
          hasBirthRecordRef.current = false;
          res = await api.post("/birth-resuscitation/", body, withRowVersion(rowVersionRef));
        } else {
          throw e;
        }
      }

      if (!res?.data) {
        throw new Error("Server returned an empty response. Please try saving again.");
      }

      serverRecordRef.current = res.data;

      rowVersionRef.current = rowVersionOf(res.data);
      const eid = res.data.enrollment_id;
      const savedSid = res.data.screening_id;
      setStoredId("current_enrollment_id", eid);
      if (savedSid) setStoredId("current_screening_id", savedSid);
      hasBirthRecordRef.current = true;
      window.dispatchEvent(new Event("storage"));

      setIsFormBLoaded(true);
      setMessage("✅ Form B saved successfully");
      setShowSaveSuccess(true);
      setIsSaved(true); setIsEditing(false);
      editBaselineRef.current = null;
      api.get(`/screenings/${payload.screening_id || screeningId}/babies`)
        .then(r => setBabies(r.data?.babies || [])).catch(() => {});
      setLastSaved(new Date()); setIsDirty(false);
      if (formCompleteRef.current) markFormCompleted("form_b");
      else unmarkFormCompleted("form_b");
      if (isUsableEnrollmentId(eid)) fetchProgress(eid);
      updatePatientData({
        enrollment_id:  eid,
        gestation:      `${formData.gestation_weeks}+${formData.gestation_days}`,
        mother_name:    `${formData.mother_name_first} ${formData.mother_name_surname}`,
        birth_weight:   formData.birth_weight,
        dob:            formData.date_of_birth,
        baby_uid:       formData.baby_uid,
      });
      setTimeout(()=>setMessage(""),3000);
      return true;
    } catch(err) {
      console.error("Birth resuscitation form save error:", err);
      const detail = err?.response?.data?.detail;
      const msg = Array.isArray(detail)
        ? detail.map(e=>`${e.loc?.slice(-1)[0]} — ${e.msg}`).join("; ")
        : typeof detail==="string" ? detail : err.message;
      setMessage(`❌ Save failed: ${msg}`);
      return false;
    }
  };

  /* ── Save Draft — no validation, saves whatever is filled ── */
  const saveDraft = async () => {
    const payload = buildPayload();
    const payloadEid = String(payload.enrollment_id || "").trim();
    const storedEid = String(getStoredId("current_enrollment_id") || "").trim();
    let existingId = "";
    if (isUsableEnrollmentId(payloadEid)) existingId = payloadEid;
    else if (isUsableEnrollmentId(storedEid)) existingId = storedEid;
    if (!existingId) {
      setMessage("❌ Enter a full Enrollment ID (e.g. 01-A-001) before saving a draft.");
      return;
    }
    if (isUsableEnrollmentId(payloadEid) && storedEid && payloadEid !== storedEid
        && !isUsableEnrollmentId(storedEid)) {
      hasBirthRecordRef.current = false;
    }
    const body = { ...payload, enrollment_id: existingId };

    try {
      let res;
      try {
        res = hasBirthRecordRef.current
          ? await api.put(`/birth-resuscitation/${existingId}`, body, withRowVersion(rowVersionRef))
          : await api.post("/birth-resuscitation/", body, withRowVersion(rowVersionRef));
      } catch (e) {
        if (hasBirthRecordRef.current && e?.response?.status === 404) {
          hasBirthRecordRef.current = false;
          res = await api.post("/birth-resuscitation/", body, withRowVersion(rowVersionRef));
        } else {
          throw e;
        }
      }

      if (!res?.data) {
        throw new Error("Server returned an empty response. Please try saving again.");
      }

      serverRecordRef.current = res.data;

      rowVersionRef.current = rowVersionOf(res.data);
      const eid = res.data.enrollment_id;
      const savedSid = res.data.screening_id;
      setStoredId("current_enrollment_id", eid);
      if (savedSid) setStoredId("current_screening_id", savedSid);
      hasBirthRecordRef.current = true;
      window.dispatchEvent(new Event("storage"));

      setShowDraftModal(true);
    } catch (err) {
      /* Parse FastAPI 422 validation errors into readable text */
      console.error("Birth resuscitation draft save error:", err);
      const detail = err?.response?.data?.detail;
      let msg = "Draft save failed.";
      if (Array.isArray(detail)) {
        msg = "Draft save failed: " + detail
          .map(e => `${e.loc?.slice(-1)[0] || "field"} — ${e.msg}`)
          .join("; ");
      } else if (typeof detail === "string") {
        msg = `Draft save failed: ${detail}`;
      } else if (err.message) {
        msg = `Draft save failed: ${err.message}`;
      }
      setMessage(`❌ ${msg}`);
    }
  };

  /* Keep latest flags for the interval callback (avoids stale closures). */
  const isDirtyRef = useRef(false);
  const isSavedRef = useRef(false);
  const isEditingRef = useRef(false);
  useEffect(() => { isDirtyRef.current = isDirty; }, [isDirty]);
  useEffect(() => { isSavedRef.current = isSaved; }, [isSaved]);
  useEffect(() => { isEditingRef.current = isEditing; }, [isEditing]);

  /* ── Auto-save every 10 seconds (silent, no modals, no validation) ──
     Only while the form has never been explicitly saved. Once Form B was
     saved, edits require Save / Save for Later (no background PUT). */
  const autoSave = useCallback(async () => {
    if (isSavedRef.current) return;
    if (!isDirtyRef.current) return;

    const fd = formDataRef.current;
    if (!fd || !isFormBLoadedRef.current) return;

    const storedId = getStoredId("current_enrollment_id");
    const sid = fd.screening_id || getStoredId("current_screening_id") || "";
    let eid = (storedId || fd.enrollment_id || "").trim();
    // Not randomised / no PPV still sync via NR-{screening_id}.
    if (!eid && sid && (fd.randomised === "No" || fd.required_resuscitation === "No")) {
      eid = nrId(sid);
    }

    /* Need a complete enrollment ID (or NR-*) before creating/updating.
       Do not autosave the typing stub "01-" — that polluted Form C routes. */
    if (!isUsableEnrollmentId(eid)) return;
    // First create uses enrollment_id (or NR-{screening_id}); Baby UID is
    // optional and must not gate the initial POST.

    if (!navigator.onLine) {
      setOfflineQueue(true);
      return;
    }

    setAutoSaveStatus("saving");
    try {
      const payload = {
        ...buildPayloadFrom(fd),
        enrollment_id: eid,
        screening_id: fd.screening_id || getStoredId("current_screening_id") || null,
      };

      let res;
      if (hasBirthRecordRef.current) {
        try {
          res = await api.put(`/birth-resuscitation/${eid}`, payload, withRowVersion(rowVersionRef));
        } catch (putErr) {
          /* Stale flag — row was never actually created under this id. */
          if (putErr?.response?.status === 404) {
            hasBirthRecordRef.current = false;
            res = await api.post("/birth-resuscitation/", payload, withRowVersion(rowVersionRef));
            hasBirthRecordRef.current = true;
          } else {
            throw putErr;
          }
        }
      } else {
        /* No row yet — POST. create_birth_resuscitation upserts if the
           enrollment_id already exists, so this is safe to retry. */
        try {
          res = await api.post("/birth-resuscitation/", payload, withRowVersion(rowVersionRef));
        } catch (postErr) {
          /* Race: another tab/save created the row — fall back to PUT */
          if (postErr?.response?.status === 409 || postErr?.response?.status === 400) {
            res = await api.put(`/birth-resuscitation/${eid}`, payload, withRowVersion(rowVersionRef));
          } else {
            throw postErr;
          }
        }
        hasBirthRecordRef.current = true;
      }

      if (!res?.data) {
        throw new Error("Server returned an empty response.");
      }

      serverRecordRef.current = res.data;

      rowVersionRef.current = rowVersionOf(res.data);
      const newEid = res.data.enrollment_id || eid;
      const savedSid = res.data.screening_id;
      setStoredId("current_enrollment_id", newEid);
      if (savedSid) setStoredId("current_screening_id", savedSid);
      /* Do not setConfirmedEnrollmentId here — that re-triggers the birth
         GET and can overwrite fields the nurse typed after this save. */
      window.dispatchEvent(new Event("storage"));

      setAutoSaveStatus("saved");
      setLastSaved(new Date());
      setIsDirty(false);
      setOfflineQueue(false);
      setTimeout(() => setAutoSaveStatus("idle"), 2500);
    } catch (err) {
      console.error("Birth resuscitation auto-save error:", err?.response?.data || err.message);
      setAutoSaveStatus("error");
      setTimeout(() => setAutoSaveStatus("idle"), 3000);
    }
  }, [buildPayloadFrom]);

  autoSaveRef.current = autoSave;

  useRegisterActiveFormSession(() => isDirtyRef.current, autoSave);

  /* ── Start 10-second interval once form is loaded (stable — not reset on keystroke) ── */
  useEffect(() => {
    if (!isFormBLoaded) return;
    clearInterval(autoSaveTimer.current);
    autoSaveTimer.current = setInterval(() => {
      autoSaveRef.current?.();
    }, 10000);
    return () => clearInterval(autoSaveTimer.current);
  }, [isFormBLoaded]);

  /* ── Next ── */
  const handlePrevious = async () => {
    if (isDirty) {
      try { await autoSave(); } catch (err) { console.error("Save before back failed:", err); }
    }
    navigate(`/form-a/${screeningId}`);
  };

  const handleNext = async () => {
    const ok = await saveForm();
    if(!ok) return;
    const sid = getStoredId("current_screening_id")
      || String(formDataRef.current?.screening_id || "").trim();
    let eid = (
      getStoredId("current_enrollment_id")
      || String(formDataRef.current?.enrollment_id || "").trim()
    );
    const fdNext = formDataRef.current || {};
    const allNormalNext =
      fdNext.poor_resp_efforts === "No"
      && fdNext.poor_muscle_tone === "No"
      && fdNext.hr_below_100 === "No";
    if (!isUsableEnrollmentId(eid) && sid
        && (fdNext.required_resuscitation === "No" || allNormalNext)) {
      eid = nrId(sid);
      setStoredId("current_enrollment_id", eid);
    }
    if(!isUsableEnrollmentId(eid)) {
      setMessage("❌ Enrollment ID not saved — save Form B again, or enter a full ID (e.g. 01-A-001) before Maternal Details");
      return;
    }
    const key = `completedForms_${eid}`;
    const ex  = JSON.parse(localStorage.getItem(key)||"[]");
    if(!ex.includes("form_b")) localStorage.setItem(key,JSON.stringify([...ex,"form_b"]));
    const noPpvPath = fdNext.required_resuscitation === "No" || allNormalNext;
    const gaGe32 = fdNext.randomised === "No" && isGaGe32Excluded(fdNext);
    if (gaGe32) {
      lockEnrollmentGaGe32();
      setMessage("Form B saved. GA ≥32 weeks at randomisation — Forms B and C are not required; trial forms stay locked.");
      navigate(`/view-entries`);
      return;
    }
    if (noPpvPath) {
      localStorage.setItem("enrollment_locked", "true");
      localStorage.setItem("enrollment_lock_reason", "no_ppv");
      window.dispatchEvent(new Event("storage"));
    }
    navigate(`/form-c/${eid}`);
  };

  /* ── Load data ── */
  useEffect(()=>{
    if(!confirmedEnrollmentId) return;
    const eid = confirmedEnrollmentId;
    hasBirthRecordRef.current = false;
    serverRecordRef.current = null;
    rowVersionRef.current = rowVersionOf(null);
    api.get(`/birth-resuscitation/${eid}`)
      .then(r=>{
        const d=r.data;
        // contact_* / mother_name_* / maternal_uid live in participant_pii.
        // Prefer values already on the form (from /pii/screening) and fill
        // gaps from the birth GET when the API reattaches PII.
        const { contact_mother, contact_husband, mother_name_first, mother_name_surname, maternal_uid, ...dSafe } = d;
        let reasonExit = d.reason_exit_trial_gas || "";
        let reasonExitOther = "";
        if (reasonExit && !EXIT_REASON_OPTIONS.includes(reasonExit)) {
          reasonExitOther = reasonExit;
          reasonExit = "Other";
        }
        setFormData(p=>({...p,...dSafe,
          maternal_uid:        p.maternal_uid || maternal_uid || "",
          mother_name_first:   p.mother_name_first || mother_name_first || "",
          mother_name_surname: p.mother_name_surname || mother_name_surname || "",
          contact_mother:      p.contact_mother || contact_mother || "",
          contact_husband:     p.contact_husband || contact_husband || "",
          enrollment_id: d.enrollment_id && !String(d.enrollment_id).startsWith("NR-")
            ? formatEnrollmentId(d.enrollment_id, SITE_ID_MAP[p.site_name] || siteCode)
            : (String(p.enrollment_id || "").startsWith("NR-") ? "" : (p.enrollment_id || "")),
          // FIX: GET /birth-resuscitation overlays Form D NBS GA onto
          // gestation_weeks when NBS differs by >2 weeks — that is for
          // forms AFTER Form D only. Form B must keep the original birth/
          // screening GA (exposed as original_gestation_*), otherwise
          // reopening Form B shows NBS values and autosave can permanently
          // overwrite the Form B record.
          gestation_weeks:      (d.original_gestation_weeks != null && d.original_gestation_weeks !== ""
                                  ? d.original_gestation_weeks
                                  : d.gestation_weeks) || p.gestation_weeks,
          gestation_days:       (d.original_gestation_weeks != null && d.original_gestation_weeks !== ""
                                  ? (d.original_gestation_days ?? 0)
                                  : (d.gestation_weeks ? (d.gestation_days ?? p.gestation_days) : p.gestation_days)),
          gestation_rand_weeks: d.gestation_rand_weeks || p.gestation_rand_weeks,
          gestation_rand_days:  d.gestation_rand_weeks ? (d.gestation_rand_days ?? p.gestation_rand_days) : p.gestation_rand_days,
          date_of_birth: d.date_of_birth ? String(d.date_of_birth).slice(0, 10) : p.date_of_birth,
          time_of_birth: normalizeTimeForInput(d.time_of_birth),
          cord_clamp_timestamp: normalizeTimeForInput(d.cord_clamp_timestamp),
          reason_exit_trial_gas: reasonExit,
          reason_exit_trial_gas_other: reasonExitOther,
          poor_resp_efforts: d.poor_resp_efforts===true?"Yes":d.poor_resp_efforts===false?"No":"",
          poor_muscle_tone:  d.poor_muscle_tone===true?"Yes":d.poor_muscle_tone===false?"No":"",
          /* Invert: DB hr_above_100 ↔ CRF "HR < 100" */
          hr_below_100:      d.hr_not_known===true?"NotKnown":d.hr_above_100===true?"No":d.hr_above_100===false?"Yes":"",
          initial_steps:     d.initial_steps_not_done===true?"NotDone":d.initial_steps===true?"Yes":d.initial_steps===false?"No":"",
          initial_steps_not_done_reason: d.initial_steps_not_done_reason || "",
          initial_steps_not_done_other: d.initial_steps_not_done_other || "",
          initial_steps_not_required_reason: d.initial_steps_not_required_reason || "",
          required_resuscitation: d.required_resuscitation===true?"Yes":d.required_resuscitation===false?"No":"",
          ppv_required:      d.ppv_required===true?"Yes":d.ppv_required===false?"No":"",
          intubation:        d.intubation===true?"Yes":d.intubation===false?"No":"",
          chest_compression: d.chest_compression===true?"Yes":d.chest_compression===false?"No":"",
          adrenaline:        d.adrenaline===true?"Yes":d.adrenaline===false?"No":"",
          fluid_bolus:       d.fluid_bolus===true?"Yes":d.fluid_bolus===false?"No":"",
          placental_transfusion: d.placental_transfusion===true?"Yes":d.placental_transfusion===false?"No":"",
          randomised:        d.randomised===true?"Yes":d.randomised===false?"No":"",
          blender_activated: d.blender_activated===true?"Yes":d.blender_activated===false?"No":"",
          blender_activation_time: d.blender_activation_time ? String(d.blender_activation_time).slice(0, 5) : "",
          blender_activation_reason: d.blender_activation_reason || "",
          blender_activation_reason_other: d.blender_activation_reason_other || "",
          blender_activated_by: d.blender_activated_by || "",
          resus_failure:     d.resus_failure===true?"Yes":d.resus_failure===false?"No":"",
          cord_blood_done:   d.cord_blood_done===true?"Yes":d.cord_blood_done===false?"No":"",
          cord_blood_within_1hr: d.cord_blood_within_1hr===true?"Yes":d.cord_blood_within_1hr===false?"No":"",
          interventions:     {
            oxygen: d.interventions?.oxygen || {},
            cpap: d.interventions?.cpap || {},
            apgar: d.interventions?.apgar || {},
          },
          indication_for_delivery: normalizeIndicationForDelivery(
            typeof d.indication_for_delivery === "string"
              ? d.indication_for_delivery
              : (d.indication_for_delivery || []),
          ),
          adrenaline_route: typeof d.adrenaline_route==="string"
            ? d.adrenaline_route.split(",").map(v=>v.trim()).filter(Boolean)
            : (d.adrenaline_route || []),
          blender_stopped:   d.blender_stopped===true?"Yes":d.blender_stopped===false?"No":"",
          blender_interrupt_reasons: (() => {
            const reasons = parseBlenderInterruptReasons(d.blender_interrupt_reasons);
            if (reasons.length) return reasons;
            // Pre-Q60 records only stored a free-text description.
            if (d.blender_stopped === true && d.blender_stopped_description)
              return [BLENDER_ABRUPT_REASON];
            return [];
          })(),
          blender_letter:    blenderLetterFromEnrollmentId(d.enrollment_id)
            || (["A","B","C","D"].includes(d.blender_letter) ? d.blender_letter : ""),
          time_to_respiration: d.resus_failure === true
            ? RESUS_FAILURE_NA
            : (d.time_to_respiration != null ? String(d.time_to_respiration) : ""),
          time_to_spo2_80:     secondsToDuration(d.time_to_spo2_80),
          // 45: whole seconds (user 2026-12-24); an old MM:SS value is shown in seconds
          total_resus_time: (() => {
            if (d.resus_failure === true) return RESUS_FAILURE_NA;
            const v = d.total_resus_time;
            if (v == null || v === "") return p.total_resus_time || "";
            const s = String(v).trim();
            if (isResusFailureNa(s)) return RESUS_FAILURE_NA;
            const sec = resusSeconds(s);
            return sec == null ? s : String(sec);
          })(),
          blender_stopped: d.resus_failure === true
            ? RESUS_FAILURE_NA
            : (d.blender_stopped === true ? "Yes" : d.blender_stopped === false ? "No" : p.blender_stopped || ""),
        }));
        if (d.resus_failure === true) {
          lockEnrollmentResusFailure();
        } else if (isGaGe32Excluded(d)) {
          lockEnrollmentGaGe32();
        } else if (d.required_resuscitation === false) {
          localStorage.setItem("enrollment_locked", "true");
          localStorage.setItem("enrollment_lock_reason", "no_ppv");
          window.dispatchEvent(new Event("storage"));
        } else if (d.required_resuscitation === true
                   && (localStorage.getItem("enrollment_lock_reason") === "no_ppv"
                     || localStorage.getItem("enrollment_lock_reason") === "ga_ge_32")) {
          localStorage.removeItem("enrollment_locked");
          localStorage.removeItem("enrollment_lock_reason");
          window.dispatchEvent(new Event("storage"));
        } else if (d.resus_failure === false
                   && localStorage.getItem("enrollment_lock_reason") === "resus_failure") {
          clearEnrollmentResusFailureLock();
        }
        hasBirthRecordRef.current = true;
        serverRecordRef.current = d;
        rowVersionRef.current = rowVersionOf(d);
        isInitialRender.current = true;
        const explicitlySaved = !!d.explicitly_saved;
        setIsFormBLoaded(true);
        setIsSaved(explicitlySaved);
        setIsEditing(!explicitlySaved);
      }).catch(err => {
        /* 404 = brand-new Form B for this enrollment — still enable autosave */
        if (err?.response?.status !== 404) {
          setMessage("⚠️ Could not load saved Form B data — please refresh the page.");
        }
        hasBirthRecordRef.current = false;
        isInitialRender.current = true;
        setIsFormBLoaded(true);
      });
  },[confirmedEnrollmentId]);

  useEffect(()=>{
    if(!screeningId) return;
    /* Reset load/autosave state when switching patients */
    setIsFormBLoaded(false);
    hasBirthRecordRef.current = false;
    serverRecordRef.current = null;
    rowVersionRef.current = rowVersionOf(null);
    isInitialRender.current = true;

    // Sync session IDs immediately (before the async screening fetch).
    // Otherwise Sidebar still shows the *previous* patient's enrollment
    // progress (C/D/E green ticks) while Form B already shows this baby.
    setStoredId("current_screening_id", screeningId);
    clearStoredId("current_enrollment_id");
    setConfirmedEnrollmentId(null);

    let cancelled = false;
    const fetch=async()=>{
      try {
        const r=await api.get(`/screenings/by-screening-id/${screeningId}`);
        const d=r.data||{};
        if (!cancelled) {
          setStillbirthOnFormA(d.pregnancy_outcome === "Stillbirth"
            ? (d.pregnancy_outcome_date ? String(d.pregnancy_outcome_date).slice(0, 10) : "date not given")
            : null);
        }
        let pii={};
        try {
          const p2 = await api.get(`/pii/screening/${screeningId}`);
          pii = p2.data || {};
        } catch (piiErr) {
          console.warn("Form B: PII by screening failed", screeningId, piiErr?.response?.status || piiErr);
        }
        // Prefer enrollment-linked PII when screening lookup is empty/missing
        // (common after enrollment is assigned and screening_id was never set on the row).
        const piiBlank = !(pii.maternal_uid || pii.mother_first_name || pii.mother_contact || pii.contact_mother);
        if (piiBlank && d.enrollment_id) {
          try {
            const p3 = await api.get(`/pii/enrollment/${d.enrollment_id}`);
            pii = p3.data || pii;
          } catch (e2) {
            console.warn("Form B: PII by enrollment failed", d.enrollment_id, e2?.response?.status || e2);
          }
        }

        // Discard this response if the user has since navigated to a
        // different patient's Form B — otherwise a slow request for the
        // PREVIOUS screening can resolve after the new one and overwrite
        // it with the wrong mother/husband contact numbers.
        if (cancelled) return;

        // Twins / triplets: this page's baby, by number (babies.py)
        let siblings = [];
        let total = 1;
        try {
          const bl = await api.get(`/screenings/${screeningId}/babies`);
          siblings = bl.data?.babies || [];
          total = bl.data?.number_of_babies || 1;
          const counts = { log: bl.data?.log_of_births_babies || null, pregnancy: bl.data?.pregnancy_babies || null };
          setBabyCounts(counts);
          // no Form B saved yet: start from the Log of All Births, else the pregnancy
          if (!siblings.length) total = counts.log || counts.pregnancy || 1;
        } catch (_) { /* older server / no access: singleton behaviour */ }
        if (cancelled) return;
        setBabies(siblings);
        const mine = siblings.find(b => b.baby_number === babyNumber);
        const myEid = mine?.enrollment_id || (babyNumber === 1 ? d.enrollment_id : null) || null;

        set({
          number_of_babies:    String(Math.max(total, babyNumber)),
          screening_id:        d.screening_id||"",
          site_name:           d.site_name||"",
          maternal_uid:        pii.maternal_uid||"",
          mother_name_first:   pii.mother_first_name||"",
          mother_name_surname: pii.mother_surname||"",
          gestation_weeks:     d.gestation_weeks??"",
          gestation_days:      d.gestation_days??"",
          screening_datetime: d.screening_datetime||"",
          contact_mother:  pii.mother_contact||pii.contact_mother||"",
          contact_husband: pii.husband_contact||pii.contact_husband||"",
          ...(myEid && !String(myEid).startsWith("NR-")
            ? { enrollment_id: formatEnrollmentId(myEid, SITE_ID_MAP[d.site_name] || "00") }
            : {}),
        });
        const sn = (d.site_name || "").trim();
        setSiteName(sn.toUpperCase().startsWith("PGIMER") ? "PGIMER" : sn);

        // Reconcile the cached enrollment id with THIS screening — don't
        // let a stale id from a different, previously-viewed patient carry
        // over. If this screening already has its own enrollment_id (e.g.
        // re-opening an already-enrolled patient), trust that and refresh
        // the cache. If it doesn't (a brand-new/unenrolled screening, like
        // one just created on mobile), clear the cache so the "load saved
        // Form B data" effect below can't pick up someone else's record.
        if (myEid) {
          setStoredId("current_enrollment_id", myEid);
          setConfirmedEnrollmentId(myEid);
          /* Birth-load effect will set isFormBLoaded when GET finishes */
        } else {
          /* Mobile / no-PPV / not-randomised saves use NR-{screeningId}.
             If screening.enrollment_id was never linked, still try that
             placeholder so web Form B shows the synced birth row. */
          let foundNr = false;
          try {
            const placeholder = nrId(screeningId);
            const br = await api.get(`/birth-resuscitation/${placeholder}`);
            if (!cancelled && br?.data) {
              foundNr = true;
              set({ enrollment_id: placeholder });
              setStoredId("current_enrollment_id", placeholder);
              setConfirmedEnrollmentId(placeholder);
            }
          } catch (_) { /* 404 = no NR row yet */ }
          if (!foundNr && !cancelled) {
            clearStoredId("current_enrollment_id");
            setConfirmedEnrollmentId(null);
            hasBirthRecordRef.current = false;
            isInitialRender.current = true;
            /* No enrollment yet — enable autosave so it can POST once the
               nurse enters a usable enrollment_id */
            setIsFormBLoaded(true);
          }
        }
      }catch(e){
        console.error(e);
        if (!cancelled) {
          hasBirthRecordRef.current = false;
          isInitialRender.current = true;
          setIsFormBLoaded(true);
        }
      }
    };
    fetch();
    return () => { cancelled = true; };
  },[screeningId, babyNumber]); // eslint-disable-line

  /* ── Baby UID duplicate check (same site / screening prefix) ── */
  useEffect(() => {
    const uid = String(formData.baby_uid || "").trim();
    const sid = String(formData.screening_id || screeningId || "").trim();
    if (!uid || !/^\d{1,12}$/.test(uid) || !sid || !isFormBLoaded) {
      setBabyUidDuplicateWarn("");
      return;
    }
    let eid = String(formData.enrollment_id || confirmedEnrollmentId || getStoredId("current_enrollment_id") || "").trim();
    if (!isUsableEnrollmentId(eid)) {
      if (formData.required_resuscitation === "No" || formData.randomised === "No") {
        eid = nrId(sid);
      } else {
        eid = "";
      }
    }
    const tid = setTimeout(async () => {
      try {
        const params = new URLSearchParams({ baby_uid: uid, screening_id: sid });
        if (eid) params.set("enrollment_id", eid);
        const r = await api.get(`/birth-resuscitation/check-baby-uid?${params}`);
        if (r.data?.duplicate) {
          setBabyUidDuplicateWarn(
            r.data.message
              || `⚠️ Baby UID ${uid} is already used for screening ${r.data.screening_id}. Please verify this is not a duplicate.`,
          );
        } else {
          setBabyUidDuplicateWarn("");
        }
      } catch {
        setBabyUidDuplicateWarn("");
      }
    }, 50);
    return () => clearTimeout(tid);
  }, [
    formData.baby_uid, formData.screening_id, formData.enrollment_id,
    formData.required_resuscitation, formData.randomised,
    screeningId, confirmedEnrollmentId, isFormBLoaded,
  ]); // eslint-disable-line

  /* ── Next number for the blender series, as soon as the letter is typed
        (PI 2026-12-08), so the nurse sees it before finishing the ID ── */
  const enrollmentSeries = (() => {
    const m = /^(\d{2}-[A-D])-\d{0,2}$/.exec(String(formData.enrollment_id || "").trim());
    return m ? m[1] : "";
  })();
  useEffect(() => {
    const sid = String(formData.screening_id || screeningId || "").trim();
    if (!enrollmentSeries || !sid || !isFormBLoaded) { setEnrollmentNextHint(null); return; }
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams({
          series: enrollmentSeries, screening_id: sid, baby_number: String(babyNumberRef.current),
        });
        const r = await api.get(`/birth-resuscitation/next-enrollment-id?${params}`);
        if (!cancelled) setEnrollmentNextHint(r.data?.expected ? r.data : null);
      } catch {
        if (!cancelled) setEnrollmentNextHint(null);
      }
    })();
    return () => { cancelled = true; };
  }, [enrollmentSeries, formData.screening_id, screeningId, isFormBLoaded]); // eslint-disable-line

  /* ── Enrollment ID duplicate (as soon as format is complete) ── */
  useEffect(() => {
    const eid = String(formData.enrollment_id || "").trim();
    const sid = String(formData.screening_id || screeningId || "").trim();
    if (!isCompleteEnrollmentId(eid) || !sid || !isFormBLoaded) {
      setEnrollmentDuplicateWarn("");
      setEnrollmentSequenceWarn("");
      return;
    }
    let cancelled = false;
    (async () => {
      try {
        const params = new URLSearchParams({
          enrollment_id: eid, screening_id: sid, baby_number: String(babyNumberRef.current),
        });
        const r = await api.get(`/birth-resuscitation/check-enrollment-id?${params}`);
        if (cancelled) return;
        if (r.data?.duplicate) {
          setEnrollmentDuplicateWarn(
            r.data.message
              || `Enrollment ID ${eid} is already used for screening ${r.data.screening_id}.`,
          );
        } else {
          setEnrollmentDuplicateWarn("");
        }
        setEnrollmentSequenceWarn(
          !r.data?.duplicate && r.data?.out_of_sequence ? (r.data.sequence_message || "") : "",
        );
      } catch {
        if (!cancelled) { setEnrollmentDuplicateWarn(""); setEnrollmentSequenceWarn(""); }
      }
    })();
    return () => { cancelled = true; };
  }, [formData.enrollment_id, formData.screening_id, screeningId, isFormBLoaded]); // eslint-disable-line

  /* ═══════════════════════════════ RENDER ═══════════════════════════════ */
  return (
    <>
      {/* Offline */}
      {!isOnline && (
        <div className="offline-banner">
          <Ic d="M1 1l22 22M16.72 11.06A10.94 10.94 0 0 1 19 12.55M5 12.55a10.94 10.94 0 0 1 5.17-2.39M10.71 5.05A16 16 0 0 1 22.56 9M1.42 9a15.91 15.91 0 0 1 4.7-2.88M8.53 16.11a6 6 0 0 1 6.95 0M12 20h.01" s={14}/>
          You are offline. Changes will be saved automatically when your connection returns.
          {offlineQueue && <strong> · Save queued.</strong>}
        </div>
      )}
      {isSaved && isEditing && (
        <div className="editing-mode-banner" role="status">
          <span className="editing-mode-icon" aria-hidden="true">
            <Pencil size={14} strokeWidth={2.25} />
          </span>
          <div className="editing-mode-copy">
            <span className="editing-mode-label">Editing mode</span>
            <span className="editing-mode-hint">Changes are not auto-saved — use Save, or Done Editing to discard</span>
          </div>
        </div>
      )}

      {stillbirthOnFormA && (
        <div className="alert-danger" role="alert" style={{ margin: "12px 0" }}>
          <strong>Form A records a stillbirth</strong> ({stillbirthOnFormA}). A Form B is saved for her only as
          22. Initial steps <strong>Not done</strong>, 22 (a) <strong>Declared stillbirth by obstetrician</strong>
          (when the team opened Form B at the delivery); any other Form B is refused. If the stillbirth was
          recorded by mistake, correct the pregnancy outcome on Form A first.
        </div>
      )}
      <form className={`screening-form${isSaved&&!isEditing?" readonly":""}`} onSubmit={e=>e.preventDefault()}>
        <fieldset>
          <div className="form-inner">

            {/* ── PAGE HEADER ── */}
            <div className="form-header-action-row">
              <div className="form-header-title-area">
                <div className="form-breadcrumb"><Home size={12}/> FORM B</div>
                <h2 className="form-main-title">Birth &amp; Resuscitation</h2>
                <p className="form-main-subtitle">Fill for all consented subjects · CRF Birth &amp; Resuscitation</p>
              </div>
              <div className="form-header-meta-area">
                {isSaved && (
                  <button type="button" className="btn-print-form" onClick={() => printPatientPdf(formData.screening_id)}>
                    <Ic d="M6 9V2h12v7M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2M6 14h12v8H6z" s={13}/> Print
                  </button>
                )}
                {isSaved && (
                  <button type="button"
                    className={`btn-edit-form-header${isEditing?" editing-active":""}`}
                    onClick={() => {
                      if (!isEditing) {
                        editBaselineRef.current = JSON.parse(
                          JSON.stringify(formDataRef.current || formData),
                        );
                        setIsEditing(true);
                        return;
                      }
                      if (isDirty && editBaselineRef.current) {
                        setFormData(editBaselineRef.current);
                        setErrors({});
                        setIsDirty(false);
                        setMessage("");
                      } else {
                        setIsDirty(false);
                      }
                      editBaselineRef.current = null;
                      setIsEditing(false);
                    }}>
                    {isEditing?"✓ Done Editing":"Edit Form"}
                  </button>
                )}
                <div className="screening-id-badge">
                  <span className="id-label">Enrollment ID</span>
                  <span className="id-val">{formData.enrollment_id||"—"}</span>
                </div>
              </div>
            </div>
            <FieldLogicLegend />

            {/* ════════════════════════════════════════
                B1 — IDENTIFICATION
            ════════════════════════════════════════ */}
            <div className="form-section card-section">
              <div className="form-section-header">
                <div className="section-title-left">
                  <User size={15} className="section-header-icon"/>
                  <h3>B1 · Identification</h3>
                </div>
              </div>
              <div className="form-section-body">
                <div className="form-grid-3">
                  <div className="form-group">
                    <label>1. Screening ID</label>
                    <input value={formData.screening_id} readOnly className="readonly-input"/>
                  </div>
                  <div className="form-group">
                    <label>2. Maternal UID</label>
                    <input value={formData.maternal_uid} readOnly className="readonly-input"/>
                  </div>
                  <div className="form-group">
                    <label>3. Mother's First Name</label>
                    <input value={formData.mother_name_first} readOnly className="readonly-input"/>
                  </div>
                </div>
                {/* Twins / triplets (PI 2026-10-29): one Form B per baby, each
                    randomised with its own envelope; Form A is the mother's. */}
                <div className="form-grid-3">
                  <div className="form-group">
                    <label>4. Number of babies born to this mother</label>
                    <select name="number_of_babies" value={String(formData.number_of_babies || "1")}
                      disabled={!isFieldEditable}
                      onChange={e => set({ number_of_babies: e.target.value })}>
                      {[["1", "1 (single baby)"], ["2", "2 (twins)"], ["3", "3 (triplets)"], ["4", "4 (quadruplets)"]]
                        .filter(([v]) => Number(v) >= babyNumber)
                        .map(([v, t]) => <option key={v} value={v}>{t}</option>)}
                    </select>
                  </div>
                  {Number(formData.number_of_babies) > 1 && (
                    <div className="form-group" style={{ gridColumn: "span 2" }}>
                      <label>This form is for baby {babyNumber} of {formData.number_of_babies}</label>
                      <div className="baby-switch">
                        {Array.from({ length: Number(formData.number_of_babies) }, (_, i) => i + 1).map(n => {
                          const b = babies.find(x => x.baby_number === n);
                          const here = n === babyNumber;
                          return (
                            <button key={n} type="button" disabled={here}
                              className={`baby-switch-btn${here ? " is-current" : ""}${b ? "" : " is-missing"}`}
                              title={b ? `Open baby ${n}'s Form B` : `Baby ${n}'s Form B is not entered yet`}
                              onClick={() => navigate(n === 1 ? `/form-b/${screeningId}` : `/form-b/${screeningId}/${n}`)}>
                              Baby {n}: {b ? babyIdLabel(b)
                                : (here ? "this form" : "+ add Form B")}
                            </button>
                          );
                        })}
                      </div>
                      <div className="field-hint">
                        Each baby has its own Form B and, if randomised, its own envelope and Enrollment ID.
                      </div>
                    </div>
                  )}
                </div>
                {!babies.length && Number(formData.number_of_babies) > 1 && (babyCounts.log || babyCounts.pregnancy) && (
                  <div className="field-hint field-hint-auto">
                    Number of babies taken from the {babyCounts.log ? "Log of All Births" : "Gestation Log / Form A"} — check before saving.
                  </div>
                )}
                {babyCounts.log && babyCounts.log !== Number(formData.number_of_babies || 1) && (
                  <div className="field-hint field-hint-warning">
                    ⚠ The Log of All Births records {babyCounts.log} {babyCounts.log === 1 ? "baby" : "babies"} for this mother;
                    this form says {formData.number_of_babies || 1}. Correct whichever is wrong.
                  </div>
                )}
                <div className="form-grid-3">
                  <div className="form-group">
                    <label>5. Baby UID</label>
                    <input name="baby_uid" value={formData.baby_uid||""}
                      maxLength={12} inputMode="numeric" placeholder="Not assigned yet"
                      readOnly={!isFieldEditable}
                      className={errors.baby_uid?"input-error":""}
                      onChange={e=>{
                        if(/^\d{0,12}$/.test(e.target.value)){
                          set({baby_uid:e.target.value});
                          setErrors(p=>({...p,baby_uid:""}));
                        }
                      }}/>
                    {babyUidDuplicateWarn && !errors.baby_uid && (
                      <div className="duplicate-warn">{babyUidDuplicateWarn}</div>
                    )}
                    {errors.baby_uid&&<div className="field-error">{errors.baby_uid}</div>}
                  </div>
                  <div className="form-group">
                    <label>6. Mobile number - Primary</label>
                    <input value={formData.contact_mother||""} readOnly className="readonly-input" placeholder="From Form A"/>
                  </div>
                  <div className="form-group">
                    <label>7. Mobile number - Secondary</label>
                    <input value={formData.contact_husband||""} readOnly className="readonly-input" placeholder="From Form A"/>
                  </div>
                </div>
                <div className="form-grid-2">
                  <div className="form-group">
                    <label>{babyAdmissionLabel}</label>
                    <input name="baby_admission_no" value={formData.baby_admission_no||""}
                      maxLength={babyAdmissionRule.max} inputMode="numeric"
                      onChange={e=>{
                        const v = e.target.value;
                        if (/^\d*$/.test(v)) set({ baby_admission_no: v });
                      }}
                      placeholder={babyAdmissionRule.placeholder} readOnly={!isFieldEditable || siteName === "IOG"}/>
                  </div>
                  {babyAnnualRule && (
                    <div className="form-group">
                      <label>{babyAnnualRule.label}</label>
                      <input name="baby_annual_no" value={formData.baby_annual_no||""}
                        maxLength={babyAnnualRule.max || undefined}
                        inputMode={babyAnnualRule.numeric ? "numeric" : "text"}
                        onChange={e => set({ baby_annual_no: normalizeBabyAnnualInput(e.target.value) })}
                        placeholder={babyAnnualRule.placeholder} readOnly={!isFieldEditable}/>
                    </div>
                  )}
                </div>
              </div>
            </div>

            {/* ════════════════════════════════════════
                B2 — BIRTH DETAILS
            ════════════════════════════════════════ */}
            <div className="form-section card-section">
              <div className="form-section-header">
                <div className="section-title-left">
                  <Baby size={15} className="section-header-icon"/>
                  <h3>B2 · Birth Details</h3>
                </div>
              </div>
              <div className="form-section-body">
                <div className="form-grid-3">
                  <div className="form-group">
                    <label>10. Date of Birth<span className="required">*</span></label>
                    <DatePicker
                      selected={formData.date_of_birth?parseDateOnly(formData.date_of_birth):null}
                      onChange={d=>{
                        if (!d) { set({date_of_birth:""}); return; }
                        if (screeningDateOnly) {
                          const picked = new Date(d.getFullYear(), d.getMonth(), d.getDate());
                          if (picked < screeningDateOnly) return; // reject — cannot predate screening
                        }
                        setErrors(p => (p.date_of_birth ? { ...p, date_of_birth: "" } : p));
                        const dobYmd = toDateOnlyValue(d);
                        const patch = { date_of_birth: dobYmd };
                        if (formData.randomisation_date && randomisationDateError(formData.randomisation_date, dobYmd)) {
                          patch.randomisation_date = "";
                        }
                        if (formData.time_of_birth && isBirthDateTimeInFuture(dobYmd, formData.time_of_birth)) {
                          patch.time_of_birth = "";
                        }
                        set(patch);
                      }}
                      minDate={screeningDateOnly || undefined}
                      maxDate={todayEnd}
                      dateFormat="dd/MM/yyyy" placeholderText="DD/MM/YYYY"
                      readOnly={!isFieldEditable}/>
                    {errors.date_of_birth && <div className="field-error">{errors.date_of_birth}</div>}
                  </div>
                  <div className="form-group">
                    <label>11. Time of Birth<span className="required">*</span></label>
                    <ModernTimeInput
                      variant="clock"
                      hour={getTimePart("time_of_birth","h")}
                      minute={getTimePart("time_of_birth","m")}
                      second={getTimePart("time_of_birth","s")}
                      onChange={handleTimeOfBirthChange}
                      maxHour={birthClockCap.hour}
                      maxMinute={birthClockCap.minute}
                      maxSecond={birthClockCap.second}
                      disabled={!isFieldEditable}/>
                    {errors.time_of_birth && <div className="field-error">{errors.time_of_birth}</div>}
                  </div>
                  <div className="form-group">
                    <label>12. Gender<span className="required">*</span></label>
                    <select name="gender" value={formData.gender}
                      disabled={!isFieldEditable} onChange={handleChange}>
                      <option value="">-- Select --</option>
                      <option value="Female">Female</option>
                      <option value="Male">Male</option>
                      <option value="DSD">DSD</option>
                    </select>
                  </div>
                </div>
                {formData.gender === "DSD" && (
                  <div className="form-grid-3">
                    <div className="form-group">
                      <label>12 (<span className="crf-subnum">a</span>). Designated Gender <FieldLogicBadge type="conditional" title="Used for INTERGROWTH-21st Very Preterm centile when sex is DSD" /></label>
                      <select name="designated_gender" value={formData.designated_gender || ""}
                        disabled={!isFieldEditable} onChange={handleChange}
                        className={errors.designated_gender ? "input-error" : ""}>
                        <option value="">-- Select Male or Female --</option>
                        <option value="Female">Female</option>
                        <option value="Male">Male</option>
                      </select>
                      {errors.designated_gender && <div className="field-error">{errors.designated_gender}</div>}
                    </div>
                    <div />
                    <div />
                  </div>
                )}

                {birthBeforeScreening && (
                  <div className="alert-danger" style={{marginTop:8, marginBottom:8}}>
                    ❌ Date &amp; Time of Birth cannot be before the Screening Date &amp; Time recorded in Form A.
                  </div>
                )}

                <div className="form-grid-3">
                  <div className="form-group">
                    <label>13. Gestation at Screening <FieldLogicBadge type="carried" title="From Form A — Screening" /></label>
                    <input readOnly className="readonly-input"
                      value={formData.gestation_weeks ? `${formData.gestation_weeks}w ${formData.gestation_days??0}d` : "—"} placeholder="From Form A"/>
                  </div>
                  <div className="form-group">
                    <label>14. Gestation at Delivery <FieldLogicBadge type="auto" title="Auto from Form A gestational age and date of birth" /></label>
                    <input readOnly className="readonly-input"
                      value={formData.gestation_rand_weeks !== "" ? `${formData.gestation_rand_weeks}w ${formData.gestation_rand_days||0}d` : "—"}
                      placeholder="Auto from DOB"/>
                  </div>
                  <div className="form-group">
                    <label>15. Birth Weight (g)<span className="required">*</span></label>
                    <input type="text" name="birth_weight" value={formData.birth_weight||""}
                      inputMode="numeric" maxLength={4} placeholder="300–6000 g"
                      readOnly={!isFieldEditable}
                      className={errors.birth_weight?"input-error":""}
                      onChange={e=>{
                        if(/^\d{0,4}$/.test(e.target.value)){
                          set({birth_weight:e.target.value});
                          setErrors(p=>({...p,birth_weight:
                            e.target.value===""?"Required":
                            Number(e.target.value)<300?"Must be ≥ 300 g":
                            Number(e.target.value)>6000?"Must be ≤ 6000 g":""}));
                        }
                      }}/>
                    {errors.birth_weight&&<div className="field-error">{errors.birth_weight}</div>}
                  </div>
                </div>

                <div className="form-grid-3">
                  <div className="form-group">
                    <label>16. Intrauterine Growth Status (centile) <FieldLogicBadge type="auto" title="Auto-calculated from birth weight, 14. Gestation at Delivery and gender — INTERGROWTH-21st Very Preterm" /></label>
                    <input type="text" name="intrauterine_centile"
                      value={formData.intrauterine_centile||""}
                      inputMode="decimal" placeholder="0–100"
                      onChange={e=>{const v=e.target.value;if(/^\d{0,3}(\.\d{0,2})?$/.test(v)&&(v===""||Number(v)<=100))set({intrauterine_centile:v});}}
                      readOnly={!isFieldEditable}/>
                  </div>
                  <div className="form-group">
                    <label>17. Delivery Mode{requiredMark}</label>
                    <select name="delivery_mode" value={formData.delivery_mode}
                      disabled={!isFieldEditable}
                      onChange={e=>{ handleChange(e); set({vaginal_delivery_type:"",lscs_type:""}); }}>
                      <option value="">-- Select --</option>
                      <option value="Vaginal">Vaginal</option>
                      <option value="LSCS">LSCS</option>
                    </select>
                  </div>
                  <div className="form-group">
                    {formData.delivery_mode==="Vaginal" && (<>
                      <label>17 (<span className="crf-subnum">a</span>). Vaginal Delivery Type{requiredMark}</label>
                      <select name="vaginal_delivery_type" value={formData.vaginal_delivery_type||""}
                        disabled={!isFieldEditable} onChange={handleChange}>
                        <option value="">-- Select --</option>
                        <option value="Spontaneous">Spontaneous</option>
                        <option value="Augmented">Augmented</option>
                        <option value="Induced">Induced</option>
                      </select>
                    </>)}
                    {formData.delivery_mode==="LSCS" && (<>
                      <label>17 (<span className="crf-subnum">b</span>). LSCS Type{requiredMark}</label>
                      <select name="lscs_type" value={formData.lscs_type||""}
                        disabled={!isFieldEditable} onChange={handleChange}>
                        <option value="">-- Select --</option>
                        <option value="Emergency">Emergency</option>
                        <option value="Elective">Elective</option>
                      </select>
                    </>)}
                  </div>
                </div>

                {/* Field 18: Indication — multi-select per CRF */}
                <div className="form-group">
                  <label>18. Indication{requiredMark} <span className="field-note">(select all that apply)</span></label>
                  <div className="multi-checkbox-group">
                    {CRF_INDICATIONS.map(opt => (
                      <label key={opt} className={`multi-check-item${!isFieldEditable?" disabled":""}${(formData.indication_for_delivery||[]).includes(opt)?" checked":""}`}>
                        <input type="checkbox"
                          checked={(formData.indication_for_delivery||[]).includes(opt)}
                          disabled={!isFieldEditable}
                          onChange={()=>{
                            const cur = formData.indication_for_delivery||[];
                            const next = cur.includes(opt) ? cur.filter(x=>x!==opt) : [...cur,opt];
                            set({indication_for_delivery:next});
                          }}/>
                        <span>{opt}</span>
                      </label>
                    ))}
                  </div>
                  {(formData.indication_for_delivery||[]).includes("Other") && (
                    <div className="multi-check-other-row">
                      <input type="text" className="multi-check-other-input" name="indication_for_delivery_other"
                        value={formData.indication_for_delivery_other||""}
                        onChange={handleChange} placeholder="18 (a). Specify other indication *"
                        readOnly={!isFieldEditable}/>
                    </div>
                  )}
                </div>

              </div>
            </div>

            {/* ════════════════════════════════════════
                B3 — CONDITION AT BIRTH & RANDOMIZATION
            ════════════════════════════════════════ */}
            <div className="form-section card-section">
              <div className="form-section-header">
                <div className="section-title-left">
                  <Heart size={15} className="section-header-icon"/>
                  <h3>B3 · Condition at Birth &amp; Randomization</h3>
                </div>
              </div>
              <div className="form-section-body">

                <YesNoToggle label={<>19. Respiratory effort{requiredMark}</>}
                  name="poor_resp_efforts" value={formData.poor_resp_efforts}
                  yesLabel="Absent/poor" noLabel="Normal"
                  onChange={handleChange} disabled={!isFieldEditable}/>
                <YesNoToggle label={<>20. Muscle tone{requiredMark}</>}
                  name="poor_muscle_tone" value={formData.poor_muscle_tone}
                  yesLabel="Limp/poor" noLabel="Normal"
                  onChange={handleChange} disabled={!isFieldEditable}/>
                <YesNoToggle label={<>21. HR &lt; 100{requiredMark}</>}
                  name="hr_below_100" value={formData.hr_below_100||""}
                  thirdValue="NotKnown" thirdLabel="Not known"
                  onChange={handleChange} disabled={!isFieldEditable}/>
                {!birthConditionAllNormal && (
                <YesNoToggle label={<>22. Initial steps{requiredMark}</>}
                  name="initial_steps" value={formData.initial_steps}
                  yesLabel="Required" noLabel="Not required"
                  thirdValue="NotDone" thirdLabel="Not done"
                  onChange={e=>{
                    handleChange(e);
                    // Q23 only when initial steps are required
                    if (e.target.value === "Yes") {
                      set({ required_resuscitation: "" });
                      if (localStorage.getItem("enrollment_lock_reason") === "no_ppv") {
                        localStorage.removeItem("enrollment_locked");
                        localStorage.removeItem("enrollment_lock_reason");
                        window.dispatchEvent(new Event("storage"));
                      }
                    } else if (e.target.value === "No" || e.target.value === "NotDone") {
                      applyInitialStepsNotRequired(e.target.value);
                    }
                  }}
                  disabled={!isFieldEditable}/>
                )}
                {initialStepsText && <div className="cross-check-warn" role="alert">{initialStepsText}</div>}
                {!birthConditionAllNormal && formData.initial_steps === "NotDone" && (
                  <div className={`nd-panel${errors.initial_steps_not_done_reason ? " nd-panel-error" : ""}`}
                    role="radiogroup" aria-labelledby="nd-title">
                    <div className="nd-head">
                      <span className="nd-icon" aria-hidden="true"><Ban size={16}/></span>
                      <div>
                        <div id="nd-title" className="nd-title">
                          <span className="nd-num">22 (a)</span> Reason for not performing initial steps{requiredMark}
                        </div>
                        <div className="nd-sub">Select one</div>
                      </div>
                    </div>
                    <div className="nd-options">
                      {NOT_DONE_REASONS.map(r => {
                        const on = formData.initial_steps_not_done_reason === r;
                        return (
                          <button key={r} type="button" role="radio" aria-checked={on}
                            className={`nd-option${on ? " is-on" : ""}`}
                            disabled={!isFieldEditable}
                            onClick={() => set({
                              initial_steps_not_done_reason: r,
                              ...(r === ND_OTHER ? {} : { initial_steps_not_done_other: "" }),
                            })}>
                            <span className="nd-radio" aria-hidden="true">{on && <Check size={12} strokeWidth={3}/>}</span>
                            <span className="nd-label">{r}</span>
                          </button>
                        );
                      })}
                    </div>
                    {formData.initial_steps_not_done_reason === ND_OTHER && (
                      <input type="text" name="initial_steps_not_done_other"
                        className={errors.initial_steps_not_done_other ? "input-error" : undefined}
                        value={formData.initial_steps_not_done_other||""}
                        onChange={handleChange} maxLength={200}
                        placeholder="Other reason, specify *" aria-label="22 (a). Other reason, specify"
                        readOnly={!isFieldEditable} style={{marginTop:8, width:"100%"}}/>
                    )}
                    {formData.initial_steps_not_done_reason === ND_OTHER && (
                      <div className="cross-check-warn" role="note" data-testid="nd-other-note">
                        {ND_OTHER_NOTE}
                      </div>
                    )}
                    {formData.initial_steps_not_done_reason === ND_FOREGO && (
                      <div className="cross-check-warn" role="note" data-testid="nd-forego-note">
                        {ND_FOREGO_NOTE}
                      </div>
                    )}
                    {formData.initial_steps_not_done_reason === ND_STILLBIRTH && (
                      <div className="cross-check-warn" role="note" data-testid="nd-stillbirth-note">
                        {ND_STILLBIRTH_NOTE}
                      </div>
                    )}
                  </div>
                )}
                {!birthConditionAllNormal && formData.initial_steps === "No" && (
                  <div className="form-group" style={{marginTop:8}}>
                    <label htmlFor="initial_steps_not_required_reason">
                      22 (b). Reason initial steps were not required{requiredMark}
                    </label>
                    <input type="text" id="initial_steps_not_required_reason" name="initial_steps_not_required_reason"
                      className={errors.initial_steps_not_required_reason ? "input-error" : undefined}
                      value={formData.initial_steps_not_required_reason||""}
                      onChange={handleChange} maxLength={200}
                      placeholder="Specify reason" readOnly={!isFieldEditable}/>
                  </div>
                )}
                {!birthConditionAllNormal && formData.initial_steps === "Yes" && (
                <YesNoToggle label={<>23. Did baby require respiratory support for resuscitation (T-piece CPAP or PPV)?{requiredMark}</>}
                  name="required_resuscitation" value={formData.required_resuscitation}
                  yesLabel="Required" noLabel="Not required"
                  onChange={e=>{
                    handleChange(e);
                    if(e.target.value==="No"){
                      set({
                        randomised: "",
                        randomisation_date: "",
                        strata: "",
                        enrollment_reason_not_randomized: "",
                        enrollment_reason_not_randomized_other: "",
                      });
                      localStorage.setItem("enrollment_locked","true");
                      localStorage.setItem("enrollment_lock_reason", "no_ppv");
                      window.dispatchEvent(new Event("storage"));
                    } else if (e.target.value === "Yes") {
                      if (localStorage.getItem("enrollment_lock_reason") === "no_ppv") {
                        localStorage.removeItem("enrollment_locked");
                        localStorage.removeItem("enrollment_lock_reason");
                        window.dispatchEvent(new Event("storage"));
                      }
                    }
                  }}
                  disabled={!isFieldEditable}/>
                )}

                {(birthConditionAllNormal || formData.required_resuscitation==="No") && (
                  formData.blender_activated === "Yes" ? (
                    <div className="pathway-note pathway-note--danger" role="alert" data-testid="no-ppv-note">
                      <span className="pathway-note__icon" aria-hidden="true"><AlertTriangle size={18}/></span>
                      <div className="pathway-note__body">
                        <div className="pathway-note__title">Randomised in error</div>
                        <p className="pathway-note__text">
                          The blender used an allocation, but the baby did not need positive pressure ventilation.
                        </p>
                        <ul className="pathway-note__list">
                          <li>Enrolment ends with this form; the baby is not followed.</li>
                          <li>The site principal investigator will be asked to confirm.</li>
                          <li>Do not change positive pressure ventilation to Yes to account for the allocation.</li>
                        </ul>
                      </div>
                    </div>
                  ) : (
                    <div className="pathway-note" role="status" data-testid="no-ppv-note">
                      <span className="pathway-note__icon" aria-hidden="true"><Info size={18}/></span>
                      <div className="pathway-note__body">
                        <div className="pathway-note__title">Positive pressure ventilation not required</div>
                        <ul className="pathway-note__list">
                          <li>Next: complete <span className="pathway-note__chip">Form C</span> (maternal details).</li>
                          <li>Forms D and later are not needed for this baby.</li>
                          <li>Any Form D or Form E data entered earlier is not counted for progress.</li>
                        </ul>
                      </div>
                    </div>
                  )
                )}

                {(birthConditionAllNormal || formData.required_resuscitation==="No") && (
                  <div className="followup-box">
                    <span className="followup-label">PORTAL blender</span>
                    <YesNoToggle label={<>25. Was the PORTAL blender activated (allocation used)?</>}
                      name="blender_activated" value={formData.blender_activated || "No"}
                      onChange={e => {
                        const yes = e.target.value === "Yes";
                        const cur = formData.enrollment_id || "";
                        set({
                          blender_activated: e.target.value,
                          // the blender's ID when Yes; back to the NR- placeholder when No
                          enrollment_id: yes ? (cur && !cur.startsWith("NR-") ? cur : `${siteCode}-`) : "",
                        });
                      }}
                      disabled={!isFieldEditable}/>
                    {formData.blender_activated === "Yes" && (<>
                      <div className="form-grid-3">
                        <div className="form-group">
                          <label>25 (<span className="crf-subnum">a</span>). Enrollment ID shown by the blender<span className="required">*</span></label>
                          <input
                            name="enrollment_id"
                            value={formData.enrollment_id||""}
                            onChange={e=>{
                              const enrollment_id = formatEnrollmentId(e.target.value);
                              set({ enrollment_id, blender_letter: blenderLetterFromEnrollmentId(enrollment_id) });
                              setErrors(p => ({ ...p, enrollment_id: "" }));
                            }}
                            className={errors.enrollment_id || enrollmentDuplicateWarn ? "input-error" : ""}
                            placeholder={`${siteCode}-A-001`}
                            maxLength={8} autoComplete="off" spellCheck={false}
                            style={{ letterSpacing: "0.06em", fontWeight: 600 }}
                            readOnly={!isFieldEditable}/>
                          {enrollmentDuplicateWarn && !errors.enrollment_id && (
                            <div className="duplicate-warn">{enrollmentDuplicateWarn}</div>
                          )}
                          {enrollmentSequenceWarn && !enrollmentDuplicateWarn && !errors.enrollment_id && isFieldEditable && (
                            <div className="sequence-warn">⚠️ {enrollmentSequenceWarn}</div>
                          )}
                          {enrollmentNextHint && enrollmentSeries && isFieldEditable && (
                            <div className="sequence-hint">
                              Next for blender {enrollmentSeries.slice(-1)}: <strong>{enrollmentNextHint.expected}</strong>
                              {enrollmentNextHint.last ? ` (last used ${enrollmentNextHint.last})` : " (first in this series)"}.
                              {" "}Type the number shown by the blender.
                            </div>
                          )}
                          <span className="field-note">Kept for good: this allocation is used.</span>
                        </div>
                        <div className="form-group">
                          <label>25 (<span className="crf-subnum">b</span>). Time activated (24 h)<span className="required">*</span></label>
                          <input name="blender_activation_time" value={formData.blender_activation_time||""}
                            onChange={e=>{
                              const d = e.target.value.replace(/\D/g, "").slice(0, 4);
                              set({ blender_activation_time: d.length > 2 ? `${d.slice(0, 2)}:${d.slice(2)}` : d });
                            }}
                            placeholder="HH:MM" inputMode="numeric" maxLength={5}
                            readOnly={!isFieldEditable}/>
                        </div>
                        <div className="form-group">
                          <label>25 (<span className="crf-subnum">c</span>). Activated by<span className="required">*</span></label>
                          <input name="blender_activated_by" value={formData.blender_activated_by||""}
                            onChange={handleChange} placeholder="Name of the staff member"
                            readOnly={!isFieldEditable}/>
                        </div>
                      </div>
                      <div className="form-grid-2">
                        <div className="form-group">
                          <label>25 (<span className="crf-subnum">d</span>). Why was the blender activated?<span className="required">*</span></label>
                          <select name="blender_activation_reason" value={formData.blender_activation_reason||""}
                            disabled={!isFieldEditable} onChange={handleChange}>
                            <option value="">-- Select --</option>
                            <option value="Blender activated in error">Blender activated in error</option>
                            <option value="Wrong baby or twin">Wrong baby or twin</option>
                            <option value="Baby breathing, PPV not needed">Baby breathing, PPV not needed</option>
                            <option value="Other">Other</option>
                          </select>
                          {formData.blender_activation_reason==="Other" && (
                            <input type="text" name="blender_activation_reason_other"
                              value={formData.blender_activation_reason_other||""}
                              onChange={handleChange} placeholder="25 (e). Specify other reason *"
                              readOnly={!isFieldEditable} style={{marginTop:8}}/>
                          )}
                        </div>
                        <div/>
                      </div>
                      <span className="field-note">
                        If the baby did need PPV when the blender was activated (and then breathed), this is not
                        an error: answer PPV required = Yes instead. Once saved, only the site PI or Global PI can
                        change that.
                      </span>
                    </>)}
                  </div>
                )}

                {formData.required_resuscitation==="Yes" && (
                  <div className="followup-box">
                    <span className="followup-label">Randomization details</span>
                    <div className="form-grid-3">
                        <div className="form-group">
                          <label>24. Randomised?<span className="required">*</span> <FieldLogicBadge type="conditional" title="Gates strata (if Yes) and reason not randomized (if No)" /></label>
                        <select name="randomised" value={formData.randomised}
                          disabled={!isFieldEditable}
                          onChange={e=>{
                            handleChange(e);
                            if (e.target.value === "Yes") {
                              const cur = formData.enrollment_id || "";
                              if (!cur || cur.startsWith("NR-") || !cur.startsWith(siteCode)) {
                                set({ enrollment_id: `${siteCode}-` });
                              }
                            }
                          }}>
                          <option value="">-- Select --</option>
                          <option value="Yes">Yes</option>
                          <option value="No">No</option>
                        </select>
                        </div>
                      {formData.randomised==="Yes" && (<>
                        <div className="form-group">
                          <label>24 (<span className="crf-subnum">a</span>). Randomization Date<span className="required">*</span></label>
                          <DatePicker
                            selected={formData.randomisation_date?parseDateOnly(formData.randomisation_date):null}
                            onChange={d=>set({randomisation_date:d?toDateOnlyValue(d):""})}
                            minDate={parseDateOnly(formData.date_of_birth) || undefined}
                            maxDate={parseDateOnly(randomisationDateMaxYmd(formData.date_of_birth)) || undefined}
                            dateFormat="dd/MM/yyyy"
                            placeholderText={formData.date_of_birth ? "DD/MM/YYYY" : "Select date of birth first"}
                            disabled={!formData.date_of_birth}
                            readOnly={!isFieldEditable || !formData.date_of_birth}/>
                          {errors.randomisation_date && <div className="field-error">{errors.randomisation_date}</div>}
                        </div>
                        <div className="form-group">
                          <label>24 (<span className="crf-subnum">b</span>). Enrollment ID<span className="required">*</span></label>
                          <input
                            name="enrollment_id"
                            value={formData.enrollment_id||""}
                            onChange={e=>{
                              const enrollment_id = formatEnrollmentId(e.target.value);
                              set({
                                enrollment_id,
                                blender_letter: blenderLetterFromEnrollmentId(enrollment_id),
                              });
                              setErrors(p => ({ ...p, enrollment_id: "" }));
                            }}
                            className={errors.enrollment_id || enrollmentDuplicateWarn ? "input-error" : ""}
                            onFocus={()=>{
                              const cur = formData.enrollment_id || "";
                              if (!cur || cur.startsWith("NR-")) set({ enrollment_id: `${siteCode}-` });
                            }}
                            placeholder={`${siteCode}-A-001`}
                            maxLength={8}
                            autoComplete="off"
                            spellCheck={false}
                            style={{ letterSpacing: "0.06em", fontWeight: 600 }}
                            readOnly={!isFieldEditable}/>
                          {enrollmentDuplicateWarn && !errors.enrollment_id && (
                            <div className="duplicate-warn">{enrollmentDuplicateWarn}</div>
                          )}
                          {enrollmentSequenceWarn && !enrollmentDuplicateWarn && !errors.enrollment_id && isFieldEditable && (
                            <div className="sequence-warn">⚠️ {enrollmentSequenceWarn}</div>
                          )}
                          {enrollmentNextHint && enrollmentSeries && isFieldEditable && (
                            <div className="sequence-hint">
                              Next for blender {enrollmentSeries.slice(-1)}: <strong>{enrollmentNextHint.expected}</strong>
                              {enrollmentNextHint.last ? ` (last used ${enrollmentNextHint.last})` : " (first in this series)"}.
                              {" "}Type the number shown by the blender.
                            </div>
                          )}
                          {errors.enrollment_id && (
                            <div className="field-error">{errors.enrollment_id}</div>
                          )}
                          <span className="field-note">Site {siteCode} · letter A–D · 3-digit serial</span>
                        </div>
                      </>)}
                    </div>
                    {formData.randomised==="Yes" && (
                      <div className="form-grid-2">
                        <div className="form-group">
                          <label>24 (<span className="crf-subnum">c</span>). Strata <FieldLogicBadge type="auto" title="Auto from 14. Gestation at Delivery" /></label>
                          <input value={formData.strata||""} readOnly className="readonly-input" placeholder="—"/>
                        </div>
                        <div/>
                      </div>
                    )}
                    {formData.randomised==="No" && (
                      <div className="form-grid-2">
                        <div className="form-group">
                          <label>24 (<span className="crf-subnum">d</span>). Reason Not Randomized<span className="required">*</span></label>
                          <select name="enrollment_reason_not_randomized"
                            value={formData.enrollment_reason_not_randomized||""}
                            disabled={!isFieldEditable} onChange={handleChange}>
                            <option value="">-- Select --</option>
                            <option value="GA ≥ 32 weeks">GA ≥ 32 weeks</option>
                            <option value="Trial nurse could not reach">Trial nurse could not reach</option>
                            <option value="Non-trial location">Non-trial location</option>
                            <option value="Missed delivery">Missed delivery</option>
                            <option value="Multiple deliveries">Multiple deliveries</option>
                            <option value="Consent withdrawn">Consent withdrawn</option>
                            <option value="Blender malfunction">Blender malfunction</option>
                            <option value="Other">Other</option>
                          </select>
                          {formData.enrollment_reason_not_randomized==="Other" && (
                            <input type="text" name="enrollment_reason_not_randomized_other"
                              value={formData.enrollment_reason_not_randomized_other||""}
                              onChange={handleChange} placeholder="24 (e). Specify other reason *"
                              readOnly={!isFieldEditable} style={{marginTop:8}}/>
                          )}
                        </div>
                        <div/>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>

            {/* Conditional sections only when resuscitation given and not "No" */}
            {!endParticipation && formData.randomised!=="No" && (<>

              {/* ════════════════════════════════════════
                  B4 — RESUSCITATION INTERVENTIONS
              ════════════════════════════════════════ */}
              <div className="form-section card-section">
                <div className="form-section-header">
                  <div className="section-title-left">
                    <Activity size={15} className="section-header-icon"/>
                    <h3>B4 · Resuscitation Details</h3>
                  </div>
                </div>
                <div className="form-section-body">

                  {/* 26. PPV device details (Q23 Required → B4 path) */}
                  <div className="followup-box" style={{marginTop:0}}>
                    <span className="followup-label">26. PPV (Ventilation)</span>
                    <div className="form-grid-2">
                      <div className="form-group">
                        <label>Device used{requiredMark}</label>
                        <select name="device_ppv" value={formData.device_ppv||""}
                          disabled={!isFieldEditable}
                          onChange={e=>{handleChange(e);set({sib_peep_with:"",sib_peep_cmh2o:"",tpiece_pip:"",tpiece_peep:"",tpiece_flow:""});}}>
                          <option value="">-- Select --</option>
                          <option value="T-piece">T-piece resuscitator</option>
                          <option value="Self-inflating bag">Self-inflating bag (SIB)</option>
                          <option value="Both">Both</option>
                        </select>
                      </div>
                      <div/>
                    </div>
                    {(formData.device_ppv==="Self-inflating bag"||formData.device_ppv==="Both") && (
                      <div className="followup-box">
                        <div className="form-grid-3">
                          <div className="form-group">
                            <label>26 (<span className="crf-subnum">a</span>). If SIB{requiredMark}</label>
                            <select name="sib_peep_with" value={formData.sib_peep_with||""}
                              disabled={!isFieldEditable} onChange={handleChange}>
                              <option value="">-- Select --</option>
                              <option value="Yes">With PEEP valve</option>
                              <option value="No">Without PEEP valve</option>
                            </select>
                          </div>
                          {formData.sib_peep_with==="Yes" && (
                            <div className="form-group">
                              <label>26 (<span className="crf-subnum">b</span>). PEEP (cm H₂O){requiredMark}</label>
                              <input type="text" name="sib_peep_cmh2o" value={formData.sib_peep_cmh2o||""}
                                inputMode="numeric" maxLength={3} placeholder="cm H₂O" readOnly={!isFieldEditable}
                                onChange={e=>{if(/^\d{0,3}$/.test(e.target.value))set({sib_peep_cmh2o:e.target.value});}}/>
                            </div>
                          )}
                          <div/>
                        </div>
                      </div>
                    )}
                    {(formData.device_ppv==="T-piece"||formData.device_ppv==="Both") && (
                      <div className="followup-box">
                        <div className="form-grid-3">
                          <div className="form-group">
                            <label>26 (<span className="crf-subnum">c</span>). If T-piece — PIP (cm H₂O){requiredMark}</label>
                            <input type="text" name="tpiece_pip" value={formData.tpiece_pip||""}
                              inputMode="numeric" maxLength={3} placeholder="cm H₂O" readOnly={!isFieldEditable}
                              onChange={e=>{if(/^\d{0,3}$/.test(e.target.value))set({tpiece_pip:e.target.value});}}/>
                          </div>
                          <div className="form-group">
                            <label>26 (<span className="crf-subnum">d</span>). PEEP (cm H₂O){requiredMark}</label>
                            <input type="text" name="tpiece_peep" value={formData.tpiece_peep||""}
                              inputMode="numeric" maxLength={3} placeholder="cm H₂O" readOnly={!isFieldEditable}
                              onChange={e=>{if(/^\d{0,3}$/.test(e.target.value))set({tpiece_peep:e.target.value});}}/>
                          </div>
                          <div className="form-group">
                            <label>26 (<span className="crf-subnum">e</span>). Flow rate (L/min){requiredMark}</label>
                            <input type="text" name="tpiece_flow" value={formData.tpiece_flow||""}
                              inputMode="numeric" maxLength={2} placeholder="1–99 L/min" readOnly={!isFieldEditable}
                              onChange={e=>{if(/^\d{0,2}$/.test(e.target.value))set({tpiece_flow:e.target.value});}}/>
                          </div>
                        </div>
                      </div>
                    )}
                    <div className="form-grid-2">
                      <div className="form-group">
                        <label>27. Interface{requiredMark}</label>
                        <select name="interface_used" value={formData.interface_used||""}
                          disabled={!isFieldEditable} onChange={handleChange}>
                          <option value="">-- Select --</option>
                          <option value="Mask">Mask</option>
                          <option value="LMA">LMA</option>
                          <option value="Mask + LMA">Mask + LMA</option>
                          <option value="Endotracheal tube">Endotracheal tube</option>
                        </select>
                      </div>
                      <div className="form-group">
                        <label>28. Duration of PPV (sec){requiredMark} <FieldLogicBadge type="validated" title="Must be less than 36. Time to spontaneous respiratory efforts (user 2026-12-28)" /></label>
                        <input type="text" name="ppv_duration" value={formData.ppv_duration||""}
                          inputMode="numeric" maxLength={4} placeholder="seconds" readOnly={!isFieldEditable}
                          onChange={e=>{if(/^\d{0,4}$/.test(e.target.value))set({ppv_duration:e.target.value});}}/>
                        {ppvEffortsText && <div className="cross-check-warn" role="alert">{ppvEffortsText}</div>}
                        {ppvTotalText && <div className="cross-check-warn" role="alert">{ppvTotalText}</div>}
                      </div>
                    </div>
                  </div>

                  {/* 29. Intubation */}
                  <YesNoToggle label={<>29. Endotracheal intubation{requiredMark}</>}
                    name="intubation" value={formData.intubation}
                    onChange={handleChange} disabled={!isFieldEditable}/>

                  {/* 30. Chest compressions */}
                  <YesNoToggle label={<>30. Chest compressions{requiredMark}</>}
                    name="chest_compression" value={formData.chest_compression}
                    onChange={e=>{handleChange(e);if(e.target.value==="No")set({cc_duration:""}); }}
                    disabled={!isFieldEditable}/>
                  {formData.chest_compression==="Yes" && (
                    <div className="followup-box">
                      <div className="form-grid-2">
                        <div className="form-group">
                          <label>30 (<span className="crf-subnum">a</span>). Duration of CC (sec){requiredMark}</label>
                          <input type="text" name="cc_duration" value={formData.cc_duration||""}
                            inputMode="numeric" maxLength={4} placeholder="seconds" readOnly={!isFieldEditable}
                            onChange={e=>{if(/^\d{0,4}$/.test(e.target.value))set({cc_duration:e.target.value});}}/>
                        </div>
                        <div/>
                      </div>
                    </div>
                  )}

                  {/* 31. Epinephrine */}
                  <YesNoToggle label={<>31. Epinephrine{requiredMark}</>}
                    name="adrenaline" value={formData.adrenaline}
                    onChange={e=>{handleChange(e);if(e.target.value==="No")set({adrenaline_dilution:"",adrenaline_route:[]}); }}
                    disabled={!isFieldEditable}/>
                  {formData.adrenaline==="Yes" && (
                    <div className="followup-box">
                      <div className="form-group">
                        <label>31 (<span className="crf-subnum">a</span>). Dilution{requiredMark}</label>
                        <select name="adrenaline_dilution" value={formData.adrenaline_dilution||""}
                          disabled={!isFieldEditable} onChange={handleChange}>
                          <option value="">-- Select --</option>
                          <option value="1:10000">1:10,000</option>
                          <option value="1:1000">1:1,000</option>
                        </select>
                      </div>
                      <div className="form-group" style={{marginTop:12}}>
                        <label>31 (<span className="crf-subnum">b</span>). Route{requiredMark} <span className="field-note">(select all that apply)</span></label>
                        <div className="rcn-pills">
                          {["Umbilical vein","Peripheral vein","Intratracheal"].map(opt => (
                            <button
                              key={opt}
                              type="button"
                              className={`rcn-pill rcn-pill--drug${(formData.adrenaline_route||[]).includes(opt) ? " rcn-pill--drug-on" : ""}`}
                              disabled={!isFieldEditable}
                              onClick={()=>{
                                const cur = formData.adrenaline_route||[];
                                const next = cur.includes(opt) ? cur.filter(x=>x!==opt) : [...cur,opt];
                                set({adrenaline_route:next});
                              }}>{opt}</button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 32. Fluid bolus */}
                  <YesNoToggle label={<>32. Fluid bolus{requiredMark}</>}
                    name="fluid_bolus" value={formData.fluid_bolus}
                    onChange={e=>{handleChange(e);if(e.target.value==="No")set({fluid_bolus_doses:"",fluid_bolus_cumulative:""});}}
                    disabled={!isFieldEditable}/>
                  {formData.fluid_bolus==="Yes" && (
                    <div className="followup-box">
                      <div className="form-grid-2">
                        <div className="form-group">
                          <label>32 (<span className="crf-subnum">a</span>). Doses{requiredMark}</label>
                          <input type="text" name="fluid_bolus_doses" value={formData.fluid_bolus_doses||""}
                            inputMode="numeric" maxLength={2} placeholder="doses" readOnly={!isFieldEditable}
                            onChange={e=>{if(/^\d{0,2}$/.test(e.target.value))set({fluid_bolus_doses:e.target.value});}}/>
                        </div>
                        <div className="form-group">
                          <label>32 (<span className="crf-subnum">b</span>). Cumulative (ml/mg){requiredMark}</label>
                          <input type="text" name="fluid_bolus_cumulative" value={formData.fluid_bolus_cumulative||""}
                            inputMode="decimal" placeholder="ml/mg" readOnly={!isFieldEditable}
                            onChange={e=>{if(/^\d*\.?\d{0,2}$/.test(e.target.value))set({fluid_bolus_cumulative:e.target.value});}}/>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* 33. Placental transfusion — 33 (<span className="crf-subnum">a</span>) Method only when Yes */}
                  <YesNoToggle label={<>33. Placental transfusion{requiredMark}</>}
                    name="placental_transfusion" value={formData.placental_transfusion}
                    onChange={e=>{
                      handleChange(e);
                      if (e.target.value === "No") set({ transfusion_method: "" });
                    }}
                    disabled={!isFieldEditable}/>
                  <div className="form-grid-2">
                    {formData.placental_transfusion === "Yes" && (
                      <div className="form-group">
                        <label>33 (<span className="crf-subnum">a</span>). Method{requiredMark}</label>
                        <select name="transfusion_method" value={formData.transfusion_method||""}
                          disabled={!isFieldEditable}
                          onChange={handleChange}>
                          <option value="">-- Select --</option>
                          <option value="Deferred clamping">Deferred clamping</option>
                          <option value="Intact cord milking">Intact cord milking</option>
                        </select>
                      </div>
                    )}
                    <div className="form-group">
                      <label>34. Cord clamped at (HH:MM:SS){requiredMark}</label>
                      <ModernTimeInput
                        variant="clock"
                        hour={getTimePart("cord_clamp_timestamp","h")}
                        minute={getTimePart("cord_clamp_timestamp","m")}
                        second={getTimePart("cord_clamp_timestamp","s")}
                        onChange={(h,m,s)=>handleTimeChange("cord_clamp_timestamp", h, m, s)}
                        disabled={!isFieldEditable}/>
                    </div>
                  </div>
                  <div className="form-grid-2">
                    <div className="form-group">
                      <label>35. Cord clamping time from birth (sec) <FieldLogicBadge type="auto" title="Auto from 11. Time of Birth and 34. Cord clamped at; not typed (PI 2026-12-08)" /></label>
                      <input type="text" name="cord_clamp_time"
                        value={formData.cord_clamp_time === 0 || formData.cord_clamp_time === "0"
                          ? "0"
                          : (formData.cord_clamp_time ?? "")}
                        placeholder="Auto from 11 and 34"
                        readOnly tabIndex={-1}
                        className={`readonly-input${errors.cord_clamp_time ? " input-error" : ""}`}/>
                      {errors.cord_clamp_time&&<div className="field-error">{errors.cord_clamp_time}</div>}
                      {deferredClampText && <div className="cross-check-warn" role="alert">{deferredClampText}</div>}
                      {!formData.time_of_birth && (formData.cord_clamp_timestamp || formData.cord_clamp_time) && (
                        <div className="field-error">Enter 11. Time of Birth first to auto-calculate.</div>
                      )}
                    </div>
                    <div/>
                  </div>

                  {/* Timings 36–38 */}
                  <div className="form-grid-2" style={{marginTop:16}}>
                    <div className="form-group">
                      <label>36. Time to spontaneous respiratory efforts <span className="field-note">(fill from Stop watch / Apgar timer)</span> <FieldLogicBadge type="validated" title="Must be ≤ 45. Total time for resuscitation, and more than 28. Duration of PPV" /></label>
                      <input type="text" name="time_to_respiration" value={formData.time_to_respiration||""}
                        inputMode="numeric" maxLength={4} placeholder="Enter seconds"
                        readOnly={!isFieldEditable || formData.resus_failure === "Yes"}
                        className={(errors.time_to_respiration || spontaneousExceedsApgar(formData.time_to_respiration, formData.total_resus_time)) ? "input-error" : ""}
                        onChange={e => {
                          const v = e.target.value;
                          if (v !== "" && !/^\d{1,4}$/.test(v)) return;
                          set({ time_to_respiration: v });
                          setErrors(p => ({
                            ...p,
                            time_to_respiration: spontaneousExceedsApgar(v, formData.total_resus_time)
                              ? `Must be ≤ 45. Total time for resuscitation (${resusSeconds(formData.total_resus_time)} sec)`
                              : "",
                          }));
                        }}/>
                      {errors.time_to_respiration && <div className="field-error">{errors.time_to_respiration}</div>}
                      {ppvEffortsText && <div className="cross-check-warn" role="alert">{ppvEffortsText}</div>}
                    </div>
                    <div className="form-group">
                      <label>37. SpO₂ at 5 min (%) <span className="field-note">1–100 only</span></label>
                      <input type="text" name="spo2_5min" value={formData.spo2_5min||""}
                        inputMode="numeric" maxLength={3} placeholder="1–100"
                        readOnly={!isFieldEditable}
                        onChange={e=>{
                          const v=e.target.value;
                          // Allow empty, or integer 1–100 (incl. 01–09); block 0 / 00 / >100
                          if (v==="") { set({spo2_5min:v}); return; }
                          if (!/^\d{1,3}$/.test(v)) return;
                          const n=Number(v);
                          if (n>=1 && n<=100) set({spo2_5min:v});
                        }}/>
                    </div>
                  </div>
                  <div className="form-grid-2">
                    <div className="form-group">
                      <label>38. Time to SpO₂ &gt; 80% (MM:SS) <span className="field-note">cross-verify with pulse oximeter</span></label>
                      <DurationField mode="ms" name="time_to_spo2_80"
                        value={formData.time_to_spo2_80}
                        disabled={!isFieldEditable}
                        placeholder="MM:SS" maxLength={6}
                        onChange={v => set({ time_to_spo2_80: v })}/>
                      {spo2TimeText && <div className="cross-check-warn" role="alert">{spo2TimeText}</div>}
                    </div>
                    <div/>
                  </div>

                </div>
              </div>

              {/* ════════════════════════════════════════
                  B5 — MINUTE-WISE INTERVENTION TABLE
              ════════════════════════════════════════ */}
              <div className="form-section card-section">
                <div className="form-section-header">
                  <div className="section-title-left">
                    <BarChart2 size={15} className="section-header-icon"/>
                    <h3>B5 · Intervention</h3>
                  </div>
                </div>
                <div className="form-section-body" style={{padding:"14px 0 4px"}}>
                  <div style={{overflowX:"auto",padding:"0 20px"}}>
                    <table style={{width:"100%",borderCollapse:"collapse",minWidth:520}}>
                      <thead>
                        <tr style={{background:"#f0f9ff"}}>
                          <th style={{padding:"10px 14px",fontSize:11,fontWeight:700,textTransform:"uppercase",
                            letterSpacing:".06em",color:"#0369a1",textAlign:"left",
                            borderBottom:"2px solid #bae6fd",whiteSpace:"nowrap"}}>Intervention</th>
                          {times.map(t=>(
                            <th key={t} style={{padding:"10px 10px",fontSize:11,fontWeight:700,
                              textTransform:"uppercase",letterSpacing:".06em",color:"#0369a1",
                              textAlign:"center",borderBottom:"2px solid #bae6fd",whiteSpace:"nowrap"}}>
                              {t} min</th>
                          ))}
                        </tr>
                      </thead>
                      <tbody>
                        {[
                          {key:"oxygen", label:"39. Oxygen"},
                          {key:"cpap",   label:"40. CPAP"},
                        ].map((row,ri)=>(
                          <tr key={row.key} style={{background:ri%2===0?"#fff":"#f9fafb"}}>
                            <td style={{padding:"9px 14px",fontSize:12,fontWeight:600,color:"#374151",
                              borderBottom:"1px solid #f3f4f6",whiteSpace:"nowrap"}}>{row.label}</td>
                            {times.map(t=>(
                              <td key={t} style={{padding:"6px 8px",textAlign:"center",borderBottom:"1px solid #f3f4f6"}}>
                                <IntvCell
                                  value={formData.interventions[row.key]?.[t]}
                                  disabled={!isFieldEditable}
                                  onChange={v=>handleIntv(row.key,t,v)}/>
                              </td>
                            ))}
                          </tr>
                        ))}
                        {/* Apgar row — each minute stays editable so a later
                            deterioration (e.g. 8 at 5 min, 4 at 15 min) can
                            be recorded. */}
                        <tr style={{background:"#fffbeb"}}>
                          <td style={{padding:"9px 14px",fontSize:12,fontWeight:700,color:"#92400e",
                            borderBottom:"1px solid #fde68a",whiteSpace:"nowrap"}}>41. Apgar score</td>
                          {times.map(t=>{
                            const gated = isLaterApgarGated(t);
                            const locked = !isFieldEditable || gated;
                            return (
                            <td key={t} style={{padding:"6px 8px",textAlign:"center",borderBottom:"1px solid #fde68a"}}>
                              <input type="text" inputMode="numeric" maxLength={2} placeholder="0–10"
                                value={formData.interventions.apgar?.[t]||""}
                                disabled={locked}
                                readOnly={locked}
                                onChange={e=>{const v=e.target.value;if(/^\d{0,2}$/.test(v)&&(v===""||Number(v)<=10))handleIntv("apgar",t,v);}}
                                className={apgarCls(formData.interventions.apgar?.[t])}
                                style={{width:52,padding:"5px 4px",borderRadius:5,
                                  border:"1px solid #fde68a",textAlign:"center",fontSize:12,fontWeight:700,
                                  cursor: locked ? "not-allowed" : undefined}}/>
                            </td>
                            );
                          })}
                        </tr>
                      </tbody>
                    </table>
                  </div>
                </div>
              </div>

              {/* ════════════════════════════════════════
                  B6 — CORD BLOOD & RESUSCITATION EXIT
              ════════════════════════════════════════ */}
              <div className="form-section card-section">
                <div className="form-section-header">
                  <div className="section-title-left">
                    <Droplets size={15} className="section-header-icon"/>
                    <h3>B6 · Cord Blood &amp; Resuscitation Exit</h3>
                  </div>
                </div>
                <div className="form-section-body">

                  {/* 42. Cord Blood
                      Branching: 42=Yes -> gases 42 (c–e). 42=No -> ask 42 (<span className="crf-subnum">a</span>).
                      42 (<span className="crf-subnum">a</span>)=Yes -> 42 (<span className="crf-subnum">b</span>) source + gases. 43 resus failure always. */}
                  <YesNoToggle label={<>42. Cord blood analysis{requiredMark}</>}
                    name="cord_blood_done" value={formData.cord_blood_done||""}
                    onChange={e=>{handleChange(e);set({cord_blood_within_1hr:"",cord_blood_source:"",cord_ph:"",cord_sbe:"",cord_pco2:""});}}
                    disabled={!isFieldEditable}/>

                  {formData.cord_blood_done==="No" && (
                    <div className="followup-box">
                      <div className="form-grid-2">
                        <div className="form-group">
                          <label>42 (<span className="crf-subnum">a</span>). If no, within 1 hr of birth sample{requiredMark}</label>
                          <select name="cord_blood_within_1hr" value={formData.cord_blood_within_1hr||""}
                            disabled={!isFieldEditable}
                            onChange={e=>{
                              handleChange(e);
                              if (e.target.value!=="Yes") set({cord_blood_source:"",cord_ph:"",cord_sbe:"",cord_pco2:""});
                            }}>
                            <option value="">-- Select --</option>
                            <option value="Yes">Yes</option>
                            <option value="No">No</option>
                          </select>
                        </div>
                        <div/>
                      </div>
                    </div>
                  )}

                  {/* 42 (<span className="crf-subnum">b</span>). Source — when within-1hr sample was taken */}
                  {formData.cord_blood_done==="No" && formData.cord_blood_within_1hr==="Yes" && (
                    <div className="followup-box">
                      <div className="form-grid-2">
                        <div className="form-group">
                          <label>42 (<span className="crf-subnum">b</span>). Source{requiredMark}</label>
                          <select name="cord_blood_source" value={formData.cord_blood_source||""}
                            disabled={!isFieldEditable} onChange={handleChange}>
                            <option value="">-- Select --</option>
                            <option value="Capillary">Capillary</option>
                            <option value="Venous">Venous</option>
                          </select>
                        </div>
                        <div/>
                      </div>
                    </div>
                  )}

                  {/* 42 (<span className="crf-subnum">c</span>). pH/SBE/pCO2 — any sample path */}
                  {(formData.cord_blood_done==="Yes" || (formData.cord_blood_done==="No" && formData.cord_blood_within_1hr==="Yes")) && (
                    <div className="followup-box">
                      <div className="form-grid-3">
                        <div className="form-group">
                          <label>42 (<span className="crf-subnum">c</span>). pH{requiredMark}</label>
                          <input type="text" name="cord_ph" value={formData.cord_ph||""}
                            placeholder="6.8-7.8" readOnly={!isFieldEditable}
                            className={errors.cord_ph?"input-error":""}
                            onChange={e=>{const v=e.target.value;if(/^\d*\.?\d{0,2}$/.test(v)){set({cord_ph:v});setErrors(p=>({...p,cord_ph:v&&(Number(v)<6.8||Number(v)>7.8)?"pH must be 6.8-7.8":""}));}}}/>
                          {errors.cord_ph&&<div className="field-error">{errors.cord_ph}</div>}
                        </div>
                        <div className="form-group">
                          <label>42 (<span className="crf-subnum">d</span>). SBE{requiredMark}</label>
                          <input type="text" name="cord_sbe" value={formData.cord_sbe||""}
                            placeholder="-30 to +30" readOnly={!isFieldEditable}
                            onChange={e=>{const v=e.target.value;if(/^-?\d*\.?\d{0,1}$/.test(v)&&(v===""||v==="-"||(Number(v)>=-30&&Number(v)<=30)))set({cord_sbe:v});}}/>
                        </div>
                        <div className="form-group">
                          <label>42 (<span className="crf-subnum">e</span>). pCO₂{requiredMark}</label>
                          <input type="text" name="cord_pco2" value={formData.cord_pco2||""}
                            placeholder="10-100" inputMode="decimal" readOnly={!isFieldEditable}
                            onChange={e=>{const v=e.target.value;if(/^\d{0,3}(\.\d{0,1})?$/.test(v)&&(v===""||v==="."||Number(v)<=200))set({cord_pco2:v});}}/>
                        </div>
                      </div>
                    </div>
                  )}

                  <YesNoToggle label={<>43. Resuscitation failure{requiredMark}</>}
                    name="resus_failure" value={formData.resus_failure}
                    yesDisabled={babyMadeEfforts && formData.resus_failure !== "Yes"}
                    yesTitle={`Baby made spontaneous respiratory efforts at ${formData.time_to_respiration} sec (36)`}
                    onChange={e=>{
                      handleChange(e);
                      // If resuscitation failed, "Responded to resuscitation" is no
                      // longer a valid exit reason — drop it from the options and
                      // clear it out if it was already selected.
                      if (e.target.value === "Yes" && formData.reason_exit_trial_gas === "Responded to resuscitation") {
                        set({ reason_exit_trial_gas: "" });
                      }
                    }}
                    disabled={!isFieldEditable}/>
                  {babyMadeEfforts && formData.resus_failure !== "Yes" && isFieldEditable && (
                    <div className="field-note" style={{ marginTop: -4, marginBottom: 8 }}>
                      YES is not available: 36. Time to spontaneous respiratory efforts is {formData.time_to_respiration} sec, so the baby responded.
                      If this is wrong, clear 36 first.
                    </div>
                  )}
                  {formData.resus_failure === "Yes" && (
                    <div className="alert-danger" style={{ marginTop: 12 }}>
                      <AlertTriangle size={16}/>
                      Resuscitation failure — only Form C, Form H12 (Hospital Course), and Form I remain open.
                      DMS, helper logs, Cranial USG, ROP, and other forms are locked.
                    </div>
                  )}

                  <div className="form-grid-2" style={{marginTop:14}}>
                    <div className="form-group">
                      <label>44. SpO₂ (%) at EXIT from TRIAL BLENDER <span className="field-note">1–100 only</span></label>
                      <input type="text" name="spo2_exit_trial_gas" value={formData.spo2_exit_trial_gas||""}
                        inputMode="numeric" maxLength={3} placeholder="1–100"
                        readOnly={!isFieldEditable}
                        onChange={e=>{
                          const v=e.target.value;
                          if (v==="") { set({spo2_exit_trial_gas:v}); return; }
                          if (!/^\d{1,3}$/.test(v)) return;
                          const n=Number(v);
                          if (n>=1 && n<=100) set({spo2_exit_trial_gas:v});
                        }}/>
                    </div>
                    <div className="form-group">
                      <label>45. Total time for Resuscitation (sec) <FieldLogicBadge type="validated" title="Must be ≥ 36. Time to spontaneous respiratory efforts" /></label>
                      <input type="text" name="total_resus_time"
                        value={formData.total_resus_time || ""}
                        inputMode="numeric" maxLength={4} placeholder="Enter seconds"
                        readOnly={!isFieldEditable || formData.resus_failure === "Yes"}
                        className={(errors.total_resus_time || spontaneousExceedsApgar(formData.time_to_respiration, formData.total_resus_time)) ? "input-error" : ""}
                        onChange={e => {
                          const v = e.target.value;
                          if (v !== "" && !/^\d{1,4}$/.test(v)) return;
                          set({ total_resus_time: v });
                          setErrors(p => ({
                            ...p,
                            time_to_respiration: spontaneousExceedsApgar(formData.time_to_respiration, v)
                              ? `Must be ≤ 45. Total time for resuscitation (${resusSeconds(v)} sec)`
                              : "",
                          }));
                        }}/>
                      {/* 45 can equal 36, never less (user 2026-12-28, time keeping SOP) */}
                      {spontaneousExceedsApgar(formData.time_to_respiration, formData.total_resus_time) && (
                        <div className="field-error">
                          Must be equal to or more than 36. Time to spontaneous respiratory efforts ({formData.time_to_respiration} sec)
                        </div>
                      )}
                    </div>
                  </div>

                  <div className="form-grid-2">
                    <div className="form-group">
                      <label>46. Reason for resuscitation exit{requiredMark}</label>
                      <select name="reason_exit_trial_gas"
                        value={formData.reason_exit_trial_gas||""}
                        disabled={!isFieldEditable} onChange={handleChange}>
                        <option value="">-- Select --</option>
                        {/* When resuscitation has failed (Q55 = Yes), the baby did not
                            respond to resuscitation — so that option is not offered. */}
                        {formData.resus_failure !== "Yes" && (
                          <option value="Responded to resuscitation">Responded to resuscitation</option>
                        )}
                        <option value="Required override to 100% O2 or CC">Required override to 100% O2 or CC</option>
                        <option value="Other">Other</option>
                      </select>
                      {formData.reason_exit_trial_gas==="Other" && (
                        <input type="text" name="reason_exit_trial_gas_other"
                          value={formData.reason_exit_trial_gas_other||""}
                          onChange={handleChange} placeholder="46 (a). Specify *"
                          readOnly={!isFieldEditable} style={{marginTop:8}}/>
                      )}
                    </div>
                    <div/>
                  </div>

                  {formData.resus_failure === "Yes" ? (
                    <div className="form-group">
                      <label>47. Was the TRIAL blender interrupted before 30 minutes from BIRTH?{requiredMark}</label>
                      <input type="text" readOnly value={RESUS_FAILURE_NA} className="input-readonly" />
                      <div className="field-note" style={{ marginTop: 4 }}>Set to N/A automatically when resuscitation failure is Yes.</div>
                    </div>
                  ) : (
                  <YesNoToggle label={<>47. Was the TRIAL blender interrupted before 30 minutes from BIRTH?{requiredMark}</>}
                    name="blender_stopped" value={formData.blender_stopped}
                    onChange={e=>{
                      handleChange(e);
                      if(e.target.value==="No") set({blender_stopped_description:"", blender_interrupt_reasons:[]});
                    }}
                    disabled={!isFieldEditable}/>
                  )}
                  {formData.resus_failure !== "Yes" && formData.blender_stopped==="Yes" && (
                    <div className="followup-box">
                      <div className="form-group" id="blender_interrupt_reasons">
                        <label>47 (<span className="crf-subnum">a</span>). If yes, select reason{requiredMark} <span className="field-note">(select all that apply)</span></label>
                        <div className="multi-checkbox-group">
                          {BLENDER_INTERRUPT_REASONS.map(opt => (
                            <div key={opt} className={`multi-check-item${!isFieldEditable?" disabled":""}${(formData.blender_interrupt_reasons||[]).includes(opt)?" checked":""}`}>
                              <label className="multi-check-item-label">
                                <input type="checkbox"
                                  checked={(formData.blender_interrupt_reasons||[]).includes(opt)}
                                  disabled={!isFieldEditable}
                                  onChange={()=>{
                                    const cur = formData.blender_interrupt_reasons||[];
                                    const next = cur.includes(opt) ? cur.filter(x=>x!==opt) : [...cur,opt];
                                    const patch = { blender_interrupt_reasons: next };
                                    if (!next.includes(BLENDER_ABRUPT_REASON)) patch.blender_stopped_description = "";
                                    set(patch);
                                  }}/>
                                <span>{opt}</span>
                              </label>
                              {opt === BLENDER_ABRUPT_REASON && (formData.blender_interrupt_reasons||[]).includes(opt) && (
                                <input type="text"
                                  className="multi-check-inline-input"
                                  name="blender_stopped_description"
                                  value={formData.blender_stopped_description||""}
                                  maxLength={1000}
                                  onChange={handleChange}
                                  placeholder="47 (b). Describe *"
                                  readOnly={!isFieldEditable}/>
                              )}
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  <LetterToggle
                    label={<>48. Blender Unit ID{requiredMark} <FieldLogicBadge type="auto" title="Auto from Enrollment ID" /></>}
                    name="blender_letter"
                    value={formData.blender_letter}
                    onChange={handleChange}
                    disabled/>

                </div>
              </div>

            </>)}

            {/* Notes */}
            <NotesBox formKey={`form_b_${(
              (screeningId && screeningId !== "undefined" && screeningId !== "null" && screeningId)
              || formData.screening_id
              || "new"
            )}`} disabled={!isFieldEditable}/>

            {message && (
              <div className={`form-message${message.startsWith("✅")?" msg-success":" msg-error"}`}>
                {message}
              </div>
            )}

          </div>
        </fieldset>
      </form>

      {/* ── NAV BAR ── */}
      <div className="form-navigation">
        <button type="button" className="btn btn-secondary"
          onClick={handlePrevious}>
          <ArrowLeft size={15}/> Screening
        </button>
        <button type="button" className="btn btn-save" onClick={saveForm}>
          <Save size={15}/> Save
        </button>
        <button type="button" className="btn btn-draft" onClick={saveDraft}>
          <Save size={15}/> Save for Later
        </button>

        {/* Auto-save indicator */}
        <div className="autosave-indicator">
          {lastSaved && autoSaveStatus==="idle" && (
            <span className="last-saved-txt">
              <Ic d="M20 6L9 17l-5-5" s={11}/> Saved {relT(lastSaved)}
            </span>
          )}
          {isDirty && autoSaveStatus==="idle" && !lastSaved && (
            <span className="unsaved-dot-pill"><span className="unsaved-dot"/>Unsaved changes</span>
          )}
          {autoSaveStatus==="saving" && (
            <span className="autosave-pill autosave-pill--saving">
              <span className="autosave-dot autosave-dot--spin"/>Auto-saving…
            </span>
          )}
          {autoSaveStatus==="saved" && (
            <span className="autosave-pill autosave-pill--saved">
              <Ic d="M20 6L9 17l-5-5" s={11}/> Auto-saved
            </span>
          )}
          {autoSaveStatus==="error" && (
            <span className="autosave-pill autosave-pill--error">Auto-save failed</span>
          )}
        </div>

        <div className="footer-step-indicator">
          <span className="step-text">STEP 2 OF 17</span>
          <div className="step-progress-line">
            <div className="progress-segment active"/>
            <div className="progress-segment active"/>
            <div className="progress-segment"/>
            <div className="progress-segment"/>
          </div>
        </div>
        <button type="button" className="btn btn-primary"
          onClick={handleNext} disabled={!isSaved}>
          {(formData.required_resuscitation === "No" || birthConditionAllNormal) ? "Maternal Details (A–C)" : "Maternal Details"} <ArrowRight size={15}/>
        </button>
      </div>

      {/* ── Missing fields modal ── */}
      {showMissingModal && (
        <div className="modal-overlay" onClick={()=>setShowMissingModal(false)}>
          <div className="mf-modal" onClick={e=>e.stopPropagation()}>
            <div className="mf-modal-header">
              <div className="mf-modal-icon-wrap">
                <AlertTriangle size={20} color="#f59e0b"/>
              </div>
              <div className="mf-modal-text">
                <h3 className="mf-modal-title">Required fields missing</h3>
                <p className="mf-modal-sub">
                  {missingFields.length} field{missingFields.length!==1?"s":""} need attention before saving
                </p>
              </div>
              <button className="mf-modal-close" onClick={()=>setShowMissingModal(false)}>
                <Ic d="M18 6L6 18M6 6l12 12" s={16}/>
              </button>
            </div>
            <div className="mf-modal-list">
              {missingFields.map((f,i)=>(
                <div key={i} className="mf-modal-item">
                  <span className="mf-modal-num">{i+1}</span>
                  <span className="mf-modal-label">{f.label}</span>
                </div>
              ))}
            </div>
            {/* B5 time checks Save asks about once the fields are filled (user 2026-12-12) */}
            {(spo2TimeText || ppvTotalText || ppvEffortsText || deferredClampText) && (
              <div className="mf-also" role="note">
                <div className="mf-also-title">Also check (can be saved as it is)</div>
                {[spo2TimeText, ppvTotalText, ppvEffortsText, deferredClampText].filter(Boolean).map((t, i) => <div key={i} className="mf-also-item">{t}</div>)}
              </div>
            )}
            <div className="mf-modal-footer">
              <button className="mf-btn-secondary" onClick={()=>setShowMissingModal(false)}>Dismiss</button>
              <button className="mf-btn-primary"
                onClick={()=>{setShowMissingModal(false);setTimeout(()=>scrollToFirstError(missingFields),100);}}>
                <Ic d="M12 22c5.523 0 10-4.477 10-10S17.523 2 12 2 2 6.477 2 12s4.477 10 10 10zM12 8v4M12 16h.01" s={13}/>
                Go to first error
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Draft saved modal */}
      {showDraftModal && (
        <div className="modal-overlay">
          <div className="modal-box">
            <div className="modal-icon">💾</div>
            <div className="modal-title">Draft Saved</div>
            <div className="modal-subtext">
              Your progress has been saved. You can return to this form any time to complete it.
            </div>
            <div style={{display:"flex", gap:"10px", marginTop:"16px"}}>
              <button className="modal-btn" style={{background:"#f1f5f9", color:"#374151", border:"1px solid #e2e8f0"}}
                onClick={() => { setShowDraftModal(false); setIsSaved(false); setIsEditing(true); }}>
                Keep Editing
              </button>
              <button className="modal-btn"
                onClick={() => { setShowDraftModal(false); navigate("/dashboard"); }}>
                Go to Dashboard
              </button>
            </div>
          </div>
        </div>
      )}

      <SaveSuccessModal
        open={showSaveSuccess}
        onClose={() => setShowSaveSuccess(false)}
        message="Form B has been saved successfully."
      />
      <PrintSummaryB
        formData={formData}
        preparedByName={(user?.full_name || "").trim()}
        piName={piName}
      />
    </>
  );
}
