import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import {
  ArrowLeft, ChevronRight, Plus, Save, Trash2, CheckCircle2, Pencil, Copy,
  Heart, Wind, Beaker, Utensils, Brain, Droplet, Clock, Info, Scale,
  History,
} from "lucide-react";
import api from "./api/axios";
import { useAuth } from "./context/AuthContext";
import { isReadOnlyUser } from "./utils/roles";
import { useRegisterActiveFormSession } from "./context/ActiveFormSessionContext";
import {
  toDateOnlyValue,
  formatDateToDDMMYYYY,
  formatTimeAmPm,
  openNativeDatePicker,
  realCalendarDateYmd,
  MML_DROPDOWN_CUTOFF_HOUR,
  mmlDropdownDateOptions,
  mmlDefaultSheetDate,
  mmlMaxAllowedTimeForSheetDate,
  mmlClampTimeForSheetDate,
  mmlClampStampTimeForSheetDate,
  mmlMaxTimeOnDmsNextMorning,
  isDateTimeInFuture,
  mmlMinAllowedTimeForSheetDate,
  mmlMaxCalendarDate,
  normalizeClockTimeHm,
} from "./utils/datetime";
import { buildMmlStampTimeWarnings, mmlStampTimeErrorMessage } from "./utils/mmlStampValidation";
import {
  rememberMmlSheetDate,
  markMmlRespDirtyForHelper,
} from "./utils/helperSession";
import { getMapCpapMode, validateMapCpap } from "./utils/mapCpapMode";
import {
  RESP_MODE_OPTIONS,
  earlierRespHourSource,
  respHourCopyFromPrevious,
  respHourCopySummary,
  respHourHasCopyableData,
} from "./utils/respHourCopy";
import { birthMoment, dayOfLifeSpan, dayOfLifeSwitchOn, describeDayOfLife } from "./utils/dayOfLife";
import {
  describeDmsSheetWindowBanner,
  dmsExpectedSlots,
  dmsSlotCalendarDate,
  dmsWindowEnd,
  dmsWindowStart,
  formatDmsSlotRange,
  formatDmsSlotStart,
  flowsheetSlotIsBeforeBirth,
  mergeHydratedEntries,
  mergeSheetEntriesForAnchor,
  minutesFromWindowStart,
  DMS_FLOWSHEET_DAY_LABEL,
  DMS_RESP_FLOWSHEET_DAY_LABEL,
  dmsCalendarDateForStamp,
  alignEntryDateToSheet,
  collectEntryIds,
  idsInSheetWindow,
  minutesOnNicuDayTimeline,
  NICU_COVERAGE_HOUR_MARKS,
  addDaysYmd,
} from "./utils/dmsDayWindow";
import {
  mmlEntriesFromSheet,
  mmlSheetHasSavedData,
  mmlTableDrillBlock,
} from "./utils/mmlTableView";
import { computeRespAAutofillFromMml } from "./utils/mmlRespASync";
import MmlTableViewModal from "./MmlTableViewModal";
import "./styles/RespCVNeuro.css";
import "./styles/MinimalMonitoring.css";
import PortalDateInput from "./components/PortalDateInput";

/** Server still uses NICU_DAY_GRACE_HOUR for legacy GET/PUT .../today only. */

// One 5.1 heading (table view + PI): vitals flowsheets + cv_b/c/d event blocks.
// Temperature is 5.1.B on its own flowsheet; 5.1.A and 5.1.B still store on cv_a.
const SECTION_META = {
  cardiovascular: { code: "5.1", title: "Vitals & cardiovascular", icon: Heart },
  respiratory: { code: "5.2", title: "Respiratory", icon: Wind },
  metabolic: { code: "5.3", title: "Metabolic", icon: Beaker },
  gastrointestinal: { code: "5.4", title: "Gastrointestinal", icon: Utensils },
  neurological: { code: "5.5", title: "Neurological", icon: Brain },
  hematology: { code: "5.6", title: "Hematology", icon: Droplet },
  growth: { code: "5.7", title: "Growth", icon: Scale },
};

const SECTION_KEYS = Object.keys(SECTION_META);

const BLOCK_TO_SECTION = {
  cv_a: "cardiovascular", cv_a_temp: "cardiovascular",
  cv_b: "cardiovascular", cv_c: "cardiovascular", cv_d: "cardiovascular",
  resp_a: "respiratory", resp_a_hourly: "respiratory",
  resp_b: "respiratory", resp_c: "respiratory", resp_d: "respiratory",
  met_a: "metabolic", met_b: "metabolic",
  gi_a: "gastrointestinal", gi_b: "gastrointestinal",
  neuro_a: "neurological", neuro_b: "neurological",
  neuro_combined: "neurological",
  heme_a: "hematology",
  growth_a: "growth",
};

/** Ordered list of variable/field blocks under each heading — drives the
 *  second-level "choose a field" list (e.g. Metabolic → Glucose / Lab
 *  Reports / Electrolyte abnormality). */
const BLOCKS_BY_SECTION = {
  cardiovascular: ["cv_a", "cv_a_temp", "cv_b", "cv_c", "cv_d"],
  respiratory: ["resp_a", "resp_b", "resp_c", "resp_d"],
  metabolic: ["met_a", "met_b"],
  gastrointestinal: ["gi_a", "gi_b"],
  neurological: ["neuro_combined"],
  hematology: ["heme_a"],
  growth: ["growth_a"],
};

/** Friendly label + one-line description shown in the field-picker list. */
// Blocks rendered as scheduled flowsheets (slot-based rows, not a "new reading" draft).
const FLOWSHEET_BLOCKS = new Set(["cv_a", "cv_a_temp", "met_a", "gi_a", "growth_a", "resp_a"]);
const CV_A_BP_KEYS = ["sbp", "dbp", "map_value"];
const CV_A_TEMP_KEYS = ["axillary_temp"];
const CV_A_BLANK = { axillary_temp: "", sbp: "", dbp: "", map_value: "" };

const BLOCK_META = {
  cv_a: { code: "5.1.A", label: "Blood Pressure", desc: "SBP / DBP / MAP — same hourly cadence as temperature" },
  cv_a_temp: { code: "5.1.B", label: "Temperature", desc: "Skin/axillary temperature — same cadence, ranges, and before-birth rules as 5.1.A" },
  cv_b: { code: "5.1.C", label: "Fluid Bolus", desc: "Fluid bolus volume given" },
  cv_c: { code: "5.1.D", label: "Vasoactive Drugs", desc: "Agent, dose & unit" },
  cv_d: { code: "5.1.E", label: "PDA Medical Rx", desc: "Agent for medical Rx of PDA & dose" },
  resp_a: {
    code: "5.2.A",
    label: "Respiratory Support",
    desc: "Hourly sheet: mode, CPAP/MAP, max FiO₂ (like feeds; FiO₂ syncs to Form J)",
  },
  resp_a_hourly: {
    code: "5.2.A",
    label: "Hourly max FiO₂",
    desc: "Shown inside Respiratory Support",
  },
  resp_b: { code: "5.2.B", label: "Blood Gas", desc: "pH, PaO₂, PaCO₂" },
  resp_c: { code: "5.2.C", label: "Apnea / Desaturation", desc: "Apnea and desaturation episodes" },
  resp_d: { code: "5.2.D", label: "Postnatal Steroids", desc: "Agent & dose" },
  met_a: { code: "5.3.A", label: "Glucose", desc: "Spot glucose reading" },
  met_b: { code: "5.3.B", label: "Lab Reports — ALP, Total Ca, P", desc: "ALP, total calcium & phosphorus" },
  gi_a: { code: "5.4.A", label: "Feed Volume", desc: "EF/NPO, milk type, and volume — logged on a chosen hourly cadence" },
  gi_b: { code: "5.4.B", label: "Direct Bilirubin", desc: "Direct bilirubin value" },
  neuro_combined: {
    code: "5.5",
    label: "Neurological",
    desc: "Ventriculomegaly (severity, VI, AHW) and Doppler (TOD, ACA RI, MCA RI)",
  },
  heme_a: { code: "5.6.A", label: "Transfusion", desc: "Products, count, PRBC volume" },
  growth_a: {
    code: "5.7.A", label: "Weight",
    desc: "Daily weight — logged on a chosen cadence, feeds Helper 3's ml/kg/day feed calculation",
  },
};

const LEGACY_FLUID_BOLUS_NOT_INDICATED = /^should\s+not\s+have\s+been\s+done$/i;

function normalizeFluidBolusValue(value) {
  if (value == null || value === "") return "";
  if (typeof value === "string" && LEGACY_FLUID_BOLUS_NOT_INDICATED.test(value.trim())) return "";
  return value;
}

function sanitizeFluidBolusInEntries(entries) {
  (entries.cv_b || []).forEach((entry) => {
    if (entry && "fluid_bolus_given" in entry) {
      entry.fluid_bolus_given = normalizeFluidBolusValue(entry.fluid_bolus_given);
    }
  });
  return entries;
}

const pad2 = n => String(n).padStart(2, "0");
const nowTime = (d = new Date()) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
const uid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/** Parse stored respiratory time range ("08:00–14:00", "8:00 AM - 2:00 PM", or a single time). */
function parseTimeRange(value) {
  const s = String(value || "").trim();
  if (!s) return { from: "", to: "" };
  const parts = s.split(/\s*[–—−-]\s*|\s+to\s+/i).map(p => p.trim()).filter(Boolean);
  const toHHmm = raw => {
    const t = String(raw || "").trim();
    const ampm = t.match(/^(\d{1,2}):(\d{2})(?:\s*(AM|PM))?$/i);
    if (!ampm) return "";
    let h = Number(ampm[1]);
    const min = ampm[2];
    const ap = (ampm[3] || "").toUpperCase();
    if (ap === "PM" && h < 12) h += 12;
    if (ap === "AM" && h === 12) h = 0;
    if (!Number.isFinite(h) || h < 0 || h > 23) return "";
    return `${pad2(h)}:${min}`;
  };
  if (parts.length === 1) return { from: toHHmm(parts[0]), to: "" };
  return { from: toHHmm(parts[0]), to: toHHmm(parts[1]) };
}

function joinTimeRange(from, to) {
  if (from && to) return `${from}–${to}`;
  return from || to || "";
}

function formatTimeRangeAmPm(value) {
  const { from, to } = parseTimeRange(value);
  if (!from && !to) return "";
  const a = from ? formatTimeAmPm(from) : "—";
  const b = to ? formatTimeAmPm(to) : "";
  return b ? `${a} – ${b}` : a;
}

const ans = v => v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0);
const listToString = v => Array.isArray(v) ? v.join(",") : (v || "");
const stringToList = v => Array.isArray(v) ? v : String(v || "").split(",").map(s => s.trim()).filter(Boolean);
const listFirst = v => stringToList(v)[0] || "";
const asSingleList = v => (v ? [v] : []);
const asNumber = v => v === "" || v === null || v === undefined ? null : Number(v);
const asInteger = v => v === "" || v === null || v === undefined ? null : parseInt(v, 10);

const SEVERE_DESAT_EXCEEDS_MSG = "Severe desaturations can't exceed total desaturation episodes";

/** Same soft ranges as Helper 2 (RespCVNeuroLog) blood gas fields #8–#10. */
function mmlValidatePh(value) {
  if (value === "" || value == null) return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return "Enter a valid number";
  if (num < 6.5 || num > 7.9) return "pH must be 6.5–7.9 (PI range 2026-11-12)";
  return null;
}

function mmlValidateBloodGasMmHg(value, { min, max, label }) {
  if (value === "" || value == null) return null;
  const num = Number(value);
  if (!Number.isFinite(num)) return "Enter a valid number";
  if (num < min || num > max) {
    return `${label} must be ${min}–${max} mmHg (PI range 2026-11-12)`;
  }
  return null;
}

/** Live soft warnings for 5.2.B (draft row + saved readings table). */
/* ── Drug rows (PI 2026-11-06): one drug per row; a dose change is a new row
   with the same drug, a stop is a row ticked "Stopped at this time". ── */
const DRUG_BLOCKS = {
  cv_c: { drug: "vasoactive_drugs", dose: "vasoactive_dose", unit: "vasoactive_unit" },
  cv_d: { drug: "pda_agent", dose: "pda_dose", fixedUnit: "mg/kg" },
  resp_d: { drug: "postnatal_steroids", dose: "steroid_dose", fixedUnit: "mg/kg" },
};

function drugsOf(entry, cfg) {
  const v = entry?.[cfg.drug];
  return Array.isArray(v) ? v.filter(Boolean) : stringToList(v);
}

/** "Dopamine: 10 → 15 → 20 mcg/kg/min (10:18 · 10:23 · 10:24)", one per drug. */
function drugTimelines(entries, cfg) {
  const byDrug = new Map();
  (entries || []).filter(hasEntryData).forEach(e => {
    drugsOf(e, cfg).forEach(d => {
      if (!byDrug.has(d)) byDrug.set(d, []);
      byDrug.get(d).push(e);
    });
  });
  return [...byDrug.entries()].map(([drug, rows]) => {
    const sorted = rows.slice().sort((a, b) => `${a.date} ${a.time}`.localeCompare(`${b.date} ${b.time}`));
    const unit = cfg.fixedUnit || [...sorted].reverse().map(r => r[cfg.unit]).find(Boolean) || "";
    const steps = sorted.map(r => (r.stopped ? "stopped" : (ans(r[cfg.dose]) ? String(r[cfg.dose]) : "no dose")));
    return { drug, text: `${steps.join(" → ")}${unit ? ` ${unit}` : ""}`, times: sorted.map(r => r.time || "?").join(" · "),
             running: !sorted[sorted.length - 1].stopped };
  });
}

function buildDrugDoseWarnings(entries) {
  const next = {};
  Object.entries(DRUG_BLOCKS).forEach(([block, cfg]) => {
    const list = entries[block] || [];
    list.forEach((e, i) => {
      if (i === list.length - 1) return;   // the reading being typed in the form
      if (drugsOf(e, cfg).length && !e.stopped && !ans(e[cfg.dose])) {
        next[`${block}.${i}.${cfg.dose}`] = "Dose not entered";
      }
    });
  });
  return next;
}

function buildRespBBloodGasWarnings(entries) {
  const next = {};
  const list = entries.resp_b || [];
  list.forEach((e, i) => {
    const isOpenDraft = i === list.length - 1 && !hasEntryData(e);
    if (isOpenDraft) return;
    const phErr = mmlValidatePh(e.ph);
    if (phErr) next[`resp_b.${i}.ph`] = phErr;
    const pao2Err = mmlValidateBloodGasMmHg(e.pao2, {
      min: 10, max: 600, label: "PaO₂",
    });
    if (pao2Err) next[`resp_b.${i}.pao2`] = pao2Err;
    const paco2Err = mmlValidateBloodGasMmHg(e.paco2, {
      min: 10, max: 150, label: "PaCO₂",
    });
    if (paco2Err) next[`resp_b.${i}.paco2`] = paco2Err;
  });
  return next;
}

/** Keep severe_desaturation_episodes ≤ desaturation_episodes when both are set. */
function applyRespCEpisodeConstraints(entry) {
  const next = { ...entry };
  const desatRaw = next.desaturation_episodes;
  const severeRaw = next.severe_desaturation_episodes;
  if (desatRaw === "" || desatRaw == null || severeRaw === "" || severeRaw == null) return next;
  const desat = Number(desatRaw);
  const severe = Number(severeRaw);
  if (!Number.isFinite(desat) || !Number.isFinite(severe) || severe <= desat) return next;
  next.severe_desaturation_episodes = String(desat);
  return next;
}

/** New entries always get today's date + the current clock time — this is
 *  what makes the date/time on a freshly-opened field "autofill". */
function freshEntry(fields = {}, sheetDateYmd = null) {
  const d = new Date();
  const dateStr = sheetDateYmd || toDateOnlyValue(d);
  return { id: uid(), date: dateStr, time: nowTime(d), ...fields };
}

function emptyEntries() {
  return {
    // cv_a, met_a and gi_a are Scheduled Flowsheet blocks: no seed draft
    // row — rows are generated from the chosen frequency + whatever real
    // entries already exist (see buildFlowsheetRows), not the generic
    // "always ends with a blank draft" pattern every other block uses.
    cv_a: [],
    cv_b: [freshEntry({ fluid_bolus_given: "" })],
    cv_c: [freshEntry({ vasoactive_drugs: [], vasoactive_dose: "", vasoactive_unit: "" })],
    cv_d: [freshEntry({ pda_agent: [], pda_dose: "" })],
    resp_a: [],
    resp_a_hourly: [],
    resp_b: [freshEntry({ ph: "", pao2: "", paco2: "" })],
    resp_c: [freshEntry({ apnea_episodes: "", desaturation_episodes: "", severe_desaturation_episodes: "" })],
    resp_d: [freshEntry({ postnatal_steroids: [], steroid_dose: "", steroid_other: "" })],
    met_a: [],
    met_b: [freshEntry({ alp: "", total_calcium: "", phosphorus: "" })],
    gi_a: [],
    gi_b: [freshEntry({ direct_bilirubin: "" })],
    neuro_a: [freshEntry({ ventriculomegaly_severity: "", vi: "", ahw: "" })],
    neuro_b: [freshEntry({ tod: "", aca_ri: "", mca_ri: "" })],
    heme_a: [freshEntry({ transfusion_products: [], transfusion_count: "", prbc_volume: "" })],
    // growth_a is a Scheduled Flowsheet block like met_a/cv_a: no seed
    // draft row, and no legacy flat column either — Weight is a brand-new
    // DMS field, so there's no pre-existing single-value row shape to
    // migrate on load (unlike gi_a/met_a/cv_a's legacy migrations below).
    growth_a: [],
  };
}

function formatGestation(weeks, days) {
  if (weeks === null || weeks === undefined || weeks === "") return "";
  return `${weeks} wks ${days || 0} days`;
}

function hydrateEntries(d) {
  if (d?.entries_json) {
    try {
      const parsed = typeof d.entries_json === "string" ? JSON.parse(d.entries_json) : d.entries_json;
      if (parsed && typeof parsed === "object") {
        const base = emptyEntries();
        Object.keys(base).forEach(k => {
          if (Array.isArray(parsed[k]) && parsed[k].length) base[k] = parsed[k];
        });
        return sanitizeFluidBolusInEntries(base);
      }
    } catch (_) { /* fall through */ }
  }
  // Legacy flat-row → single entry per block
  const e = emptyEntries();
  // Legacy cv_a/met_a had one flat reading per day (no multi-entry
  // slot/flowsheet structure at all) — migrate a real value into one
  // synthetic slot-00:00 entry rather than silently dropping it, same
  // pattern as gi_a's legacy migration below. A row where every one of
  // these fields is blank needs no synthetic entry (the new default is
  // simply empty, matching gi_a).
  if (d.axillary_temp != null || d.sbp != null || d.dbp != null || d.map_value != null) {
    e.cv_a = [freshEntry({
      slot_time: "00:00", axillary_temp: d.axillary_temp ?? "", sbp: d.sbp ?? "",
      dbp: d.dbp ?? "", map_value: d.map_value ?? "",
    }, d.record_date)];
  }
  e.cv_b[0] = {
    ...e.cv_b[0],
    fluid_bolus_given: normalizeFluidBolusValue(d.fluid_bolus_given),
  };
  e.cv_c[0] = { ...e.cv_c[0], vasoactive_drugs: stringToList(d.vasoactive_drugs), vasoactive_dose: d.vasoactive_dose || "", vasoactive_unit: d.vasoactive_unit || "" };
  e.cv_d[0] = { ...e.cv_d[0], pda_agent: stringToList(d.pda_agent), pda_dose: d.pda_dose ?? "" };
  if (d.respiratory_time != null || d.respiratory_modes != null
    || d.max_map_cpap != null || d.max_map_cpap_secondary != null || d.max_fio2 != null) {
    e.resp_a = [freshEntry({
      time_range: d.respiratory_time || "",
      respiratory_modes: stringToList(d.respiratory_modes),
      max_map_cpap: d.max_map_cpap ?? "",
      max_map_cpap_secondary: d.max_map_cpap_secondary ?? "",
      max_fio2: d.max_fio2 ?? "",
    }, d.record_date)];
  }
  e.resp_b[0] = { ...e.resp_b[0], ph: d.ph ?? "", pao2: d.pao2 ?? "", paco2: d.paco2 ?? "" };
  e.resp_c[0] = { ...e.resp_c[0], apnea_episodes: d.apnea_episodes ?? "", desaturation_episodes: d.desaturation_episodes ?? "", severe_desaturation_episodes: d.severe_desaturation_episodes ?? "" };
  e.resp_d[0] = { ...e.resp_d[0], postnatal_steroids: stringToList(d.postnatal_steroids), steroid_dose: d.steroid_dose ?? "", steroid_other: d.steroid_other || "" };
  if (d.glucose != null && d.glucose !== "") {
    e.met_a = [freshEntry({ slot_time: "00:00", glucose: String(d.glucose) }, d.record_date)];
  }
  e.met_b[0] = { ...e.met_b[0], alp: d.alp ?? "", total_calcium: d.total_calcium ?? "", phosphorus: d.phosphorus ?? "" };
  // Legacy gi_a had one flat cumulative_feed_volume number, no status/type/
  // slot structure at all — migrate a real value into one EF entry (type
  // unknown) rather than silently dropping it. A blank/zero legacy value
  // needs no synthetic entry (gi_a's new default is simply empty).
  if (d.cumulative_feed_volume != null && d.cumulative_feed_volume !== "") {
    e.gi_a = [freshEntry({
      slot_time: "00:00", status: "EF", milk_type: "",
      volume_ml: String(d.cumulative_feed_volume),
    }, d.record_date)];
  }
  e.gi_b[0] = { ...e.gi_b[0], direct_bilirubin: d.direct_bilirubin ?? "" };
  e.neuro_a[0] = { ...e.neuro_a[0], date: d.imaging_date || e.neuro_a[0].date, ventriculomegaly_severity: d.ventriculomegaly_severity || "", vi: d.vi ?? "", ahw: d.ahw ?? "" };
  e.neuro_b[0] = { ...e.neuro_b[0], tod: d.tod ?? "", aca_ri: d.aca_ri ?? "", mca_ri: d.mca_ri ?? "" };
  e.heme_a[0] = { ...e.heme_a[0], transfusion_products: stringToList(d.transfusion_products), transfusion_count: d.transfusion_count ?? "", prbc_volume: d.prbc_volume ?? "" };
  return sanitizeFluidBolusInEntries(e);
}

function flattenEntries(entries) {
  const g = (key, i = 0) => (entries[key] && entries[key][i]) || {};
  const cvA = g("cv_a"); const cvB = g("cv_b"); const cvC = g("cv_c"); const cvD = g("cv_d");
  const rA = g("resp_a"); const rB = g("resp_b"); const rC = g("resp_c"); const rD = g("resp_d");
  const respAForAgg = [
    ...(entries.resp_a || []).filter(hasEntryData),
    ...(entries.resp_a_hourly || []).filter(hasEntryData),
  ];
  const respAgg = computeRespAAutofillFromMml(respAForAgg, (n) => (n == null ? null : String(n)));
  const mA = g("met_a"); const mB = g("met_b");
  const giB = g("gi_b");
  // gi_a is now a per-slot flowsheet (many real entries, not just the
  // first) — the flat mirror column is the day's total EF volume.
  const giAEfVolumeMl = (entries.gi_a || [])
    .filter(e => hasEntryData(e) && e.status === "EF")
    .reduce((sum, e) => sum + (Number(e.volume_ml) || 0), 0);
  const nA = g("neuro_a"); const nB = g("neuro_b"); const hA = g("heme_a");
  return {
    record_date: cvA.date || "",
    shift: "",
    axillary_temp: asNumber(cvA.axillary_temp),
    sbp: asNumber(cvA.sbp),
    dbp: asNumber(cvA.dbp),
    map_value: asNumber(cvA.map_value),
    fluid_bolus_given: cvB.fluid_bolus_given || "",
    vasoactive_drugs: listToString(cvC.vasoactive_drugs),
    vasoactive_dose: cvC.vasoactive_dose || "",
    vasoactive_unit: cvC.vasoactive_unit || "",
    pda_agent: listToString(cvD.pda_agent),
    pda_dose: cvD.pda_dose === "" || cvD.pda_dose == null ? null : String(cvD.pda_dose),
    respiratory_time: rA.time_range || (rA.time ? rA.time : ""),
    respiratory_modes: respAgg.hasRows
      ? listToString(respAgg.modesUnion)
      : listToString(rA.respiratory_modes),
    max_map_cpap: respAgg.hasRows ? asNumber(respAgg.map_cpap) : asNumber(rA.max_map_cpap),
    max_map_cpap_secondary: respAgg.hasRows
      ? asNumber(respAgg.map_cpap_secondary)
      : asNumber(rA.max_map_cpap_secondary),
    max_fio2: respAgg.hasRows ? asNumber(respAgg.max_fio2) : asNumber(rA.max_fio2),
    ph: asNumber(rB.ph),
    pao2: asNumber(rB.pao2),
    paco2: asNumber(rB.paco2),
    apnea_shift: "",
    apnea_episodes: asInteger(rC.apnea_episodes),
    desaturation_episodes: asInteger(rC.desaturation_episodes),
    severe_desaturation_episodes: asInteger(rC.severe_desaturation_episodes),
    postnatal_steroids: listToString(rD.postnatal_steroids),
    steroid_dose: rD.steroid_dose === "" || rD.steroid_dose == null ? null : String(rD.steroid_dose),
    steroid_other: rD.steroid_other || "",
    glucose: asNumber(mA.glucose),
    alp: asNumber(mB.alp),
    total_calcium: asNumber(mB.total_calcium),
    phosphorus: asNumber(mB.phosphorus),
    feed_shift: "",
    cumulative_feed_volume: giAEfVolumeMl > 0 ? giAEfVolumeMl : null,
    direct_bilirubin: asNumber(giB.direct_bilirubin),
    imaging_date: nA.date || "",
    ventriculomegaly_severity: nA.ventriculomegaly_severity || "",
    vi: asNumber(nA.vi),
    ahw: asNumber(nA.ahw),
    tod: asNumber(nB.tod),
    aca_ri: asNumber(nB.aca_ri),
    mca_ri: asNumber(nB.mca_ri),
    transfusion_products: listToString(hA.transfusion_products),
    transfusion_count: asInteger(hA.transfusion_count),
    prbc_volume: asNumber(hA.prbc_volume),
    entries_json: JSON.stringify(entriesForPersist(entries)),
  };
}

/** True if an entry has at least one real clinical value filled in — the
 *  auto-stamped id/date/time on a freshly-opened blank row don't count. This
 *  is what distinguishes a "previously added" reading (shown in the history
 *  table) from the still-blank draft row waiting for new input. */
function hasEntryData(entry) {
  if (!entry) return false;
  return Object.entries(entry).some(([k, v]) => {
    // slot_time is a Scheduled Flowsheet's slot bookkeeping tag (which
    // scheduled row this entry belongs to) — like id/date/time, it's
    // metadata stamped automatically, never itself a clinical answer.
    if (k === "id" || k === "date" || k === "time" || k === "slot_time") return false;
    return ans(v);
  });
}

function entriesForPersist(entries) {
  const out = {};
  Object.keys(entries || {}).forEach((blockKey) => {
    out[blockKey] = (entries[blockKey] || []).filter(hasEntryData);
  });
  return out;
}

/** A reading whose clock time still fails the sheet rules stays on the server
 *  as it is. The rest of the sheet, including a corrected 8–9 AM hour, saves. */
function omitRowsWithStampWarnings(entries, warnings) {
  const drop = new Map();
  Object.keys(warnings || {}).forEach((key) => {
    const [block, idx] = String(key).split(".");
    const n = Number(idx);
    if (!block || Number.isNaN(n)) return;
    if (!drop.has(block)) drop.set(block, new Set());
    drop.get(block).add(n);
  });
  if (!drop.size) return { entries, heldIds: new Set() };
  const heldIds = new Set();
  const next = { ...entries };
  drop.forEach((idxs, block) => {
    next[block] = (entries[block] || []).filter((e, i) => {
      if (!idxs.has(i)) return true;
      if (e?.id) heldIds.add(String(e.id));
      return false;
    });
  });
  return { entries: next, heldIds };
}

/** Stored date follows the date box: clock time on this sheet, not "today". */
function alignEntriesToSheet(entries, sheetDateYmd, dobYmd, tobHm) {
  if (!entries || !sheetDateYmd) return entries;
  let changed = false;
  const next = { ...entries };
  Object.keys(next).forEach((block) => {
    const list = next[block];
    if (!Array.isArray(list)) return;
    let blockChanged = false;
    const copy = list.map((e) => {
      const aligned = alignEntryDateToSheet(e, sheetDateYmd, dobYmd, tobHm);
      if (aligned !== e) blockChanged = true;
      return aligned;
    });
    if (blockChanged) {
      next[block] = copy;
      changed = true;
    }
  });
  return changed ? next : entries;
}

/** Save used to append a blank draft (parked the filled row in history).
 *  Keep the filled row on the form; "Log another reading" still appends. */
function commitFilledDraftRows(entries, _sheetDateYmd) {
  return entries;
}

/** After load: every block ends with an empty draft row for new readings. */
function ensureTrailingDraftRows(entries, sheetDateYmd) {
  const next = { ...entries };
  let changed = false;
  Object.keys(emptyEntries()).forEach(blockKey => {
    let list = [...(next[blockKey] || [])];
    if (list.length === 0) {
      const template = emptyEntries()[blockKey]?.[0];
      if (!template) {
        next[blockKey] = [];
      } else {
        const fieldDefaults = { ...template };
        delete fieldDefaults.id;
        delete fieldDefaults.date;
        delete fieldDefaults.time;
        const row = freshEntry(fieldDefaults, sheetDateYmd);
        const date = sheetDateYmd && row.time
          ? dmsCalendarDateForStamp(sheetDateYmd, row.time)
          : row.date;
        next[blockKey] = [{ ...row, date }];
      }
      changed = true;
      return;
    }
    const last = list[list.length - 1];
    if (!hasEntryData(last)) {
      if (sheetDateYmd && last?.time) {
        const date = dmsCalendarDateForStamp(sheetDateYmd, last.time);
        if (date && last.date !== date) {
          list[list.length - 1] = { ...last, date };
          next[blockKey] = list;
          changed = true;
        }
      }
      return;
    }
    const template = emptyEntries()[blockKey]?.[0];
    if (!template) return;
    const fieldDefaults = { ...template };
    delete fieldDefaults.id;
    delete fieldDefaults.date;
    delete fieldDefaults.time;
    list.push(freshEntry(fieldDefaults, sheetDateYmd));
    next[blockKey] = list;
    changed = true;
  });
  return changed ? next : entries;
}

/** After a save: keep the on-screen entries exactly as they are and only add
 *  readings the server has that this screen doesn't (another nurse's rows,
 *  kept by the backend's union merge). Replacing state wholesale with the
 *  server copy dropped a just-tapped blank row (blanks are never persisted),
 *  undid anything typed while the save was in flight, and appended a fresh
 *  draft under the row being typed. `skipIds` = rows this screen already sent
 *  or deleted, so a delete isn't undone by the server's older copy. */
function mergeServerOnlyEntries(local, server, skipIds) {
  const next = { ...local };
  let changed = false;
  Object.keys(server || {}).forEach(blockKey => {
    const list = local[blockKey] || [];
    const localIds = new Set(list.map(e => e?.id).filter(Boolean));
    const incoming = (server[blockKey] || []).filter(e =>
      e?.id && !localIds.has(e.id) && !skipIds.has(e.id) && hasEntryData(e));
    if (!incoming.length) return;
    // Prepend: the last row of a block is its open draft (EntryBlock).
    next[blockKey] = [...incoming, ...list];
    changed = true;
  });
  return changed ? next : local;
}

/** Stored blocks behind a picker block (5.5 Neurological = neuro_a + neuro_b).
 *  5.1.B Temperature is a UI block; readings still live on cv_a. */
function storedBlocks(blockKey) {
  if (blockKey === "neuro_combined") return ["neuro_a", "neuro_b"];
  if (blockKey === "resp_a") return ["resp_a", "resp_a_hourly"];
  return [blockKey];
}

function entryHasKeys(entry, keys) {
  return (keys || []).some(k => ans(entry?.[k]));
}

const blockHasData = (entries, block) => {
  if (block === "cv_a_temp") return (entries.cv_a || []).some(e => entryHasKeys(e, CV_A_TEMP_KEYS));
  if (block === "cv_a") return (entries.cv_a || []).some(e => entryHasKeys(e, CV_A_BP_KEYS));
  if (block === "resp_a") {
    return (entries.resp_a_hourly || []).some(hasEntryData)
      || (entries.resp_a || []).some(hasEntryData);
  }
  return (entries[block] || []).some(hasEntryData);
};

/** Blocks marked "Not required today" that still have no reading — a block
 *  that gets a reading drops out of the list (PI 2026-10-20). */
function activeNotRequired(entries, notRequired) {
  return (notRequired || []).filter(b => BLOCK_TO_SECTION[b] && !blockHasData(entries, b));
}

/** Progress: every filled field of every reading, plus one item per block
 *  with no reading today, settled only by marking it "Not required today"
 *  (PI 2026-10-20: a test or treatment not indicated that day showed the
 *  section as incomplete with no way to say so). */
function countProgress(entries, notRequired = []) {
  let total = 0;
  let done = 0;
  const bySection = Object.fromEntries(SECTION_KEYS.map(k => [k, { done: 0, total: 0 }]));
  const byBlock = {};
  Object.keys(BLOCK_TO_SECTION).forEach(b => { byBlock[b] = { done: 0, total: 0 }; });

  const bump = (section, block, ok) => {
    total += 1;
    bySection[section].total += 1;
    byBlock[block].total += 1;
    if (ok) { done += 1; bySection[section].done += 1; byBlock[block].done += 1; }
  };

  const nr = new Set(notRequired);
  Object.entries(entries).forEach(([block, list]) => {
    const section = BLOCK_TO_SECTION[block];
    const arr = list || [];
    arr.forEach((entry, idx) => {
      // The last entry in a block is always kept as an open "new reading"
      // placeholder (see openBlock/emptyEntries) — while it's still blank it
      // isn't a pending field to fill, it's just waiting room, so it must not
      // drag the completion badge down.
      if (idx === arr.length - 1 && !hasEntryData(entry)) return;
      Object.entries(entry).forEach(([k, v]) => {
        if (k === "id") return;
        // date/time are auto-stamped to "now" on every new entry (see freshEntry) —
        // they are bookkeeping metadata, not a clinical answer, so they must not
        // count toward "filled" progress.
        if (k === "date" || k === "time") return;
        // slot_time is a Scheduled Flowsheet's slot bookkeeping tag (which
        // scheduled slot this real entry was recorded against) — not a
        // clinical answer.
        if (k === "slot_time") return;
        // Conditional slots
        if (block === "gi_a" && (k === "milk_type" || k === "volume_ml") && entry.status !== "EF") return;
        if (k === "steroid_other" && !(entry.postnatal_steroids || []).includes("Other")) return;
        if ((k === "vasoactive_dose" || k === "vasoactive_unit") && !(entry.vasoactive_drugs || []).length) return;
        if (k === "stopped") return;
        if (entry.stopped && DRUG_BLOCKS[block]
            && (k === DRUG_BLOCKS[block].dose || k === DRUG_BLOCKS[block].unit)) return;
        if (k === "prbc_volume" && !(entry.transfusion_products || []).includes("PRBC")) return;
        if (block === "cv_a" && k === "axillary_temp") {
          if (nr.has("cv_a_temp") && !ans(v)) return;
          bump(section, "cv_a_temp", ans(v));
          return;
        }
        if (block === "cv_a" && CV_A_BP_KEYS.includes(k) && nr.has("cv_a") && !ans(v)) return;
        bump(section, block, ans(v));
      });
    });
  });

  Object.keys(BLOCK_TO_SECTION).forEach(block => {
    if (block === "neuro_combined") return;
    if (block === "cv_a" || block === "cv_a_temp") {
      if ((entries.cv_a || []).some(hasEntryData)) return;
      bump(BLOCK_TO_SECTION[block], block, nr.has(block));
      return;
    }
    if (blockHasData(entries, block)) return;
    bump(BLOCK_TO_SECTION[block], block, nr.has(block));
  });

  return {
    done,
    total,
    pct: total ? Math.round((done / total) * 100) : 0,
    bySection,
    byBlock,
    canSubmit: ans(entries.cv_a?.[0]?.date),
  };
}

/* ── Presentational primitives ── */

function MetricCard({ label, value, tone = "blue" }) {
  return (
    <div className={`rcn-pcard rcn-pcard--${tone}`}>
      <span className="rcn-pcard-icon"><Heart size={16} /></span>
      <div className="rcn-pcard-body">
        <span className="rcn-pcard-label">{label}</span>
        <span className="rcn-pcard-value">{value || "-"}</span>
      </div>
    </div>
  );
}

const MML_DATE_STAMP_HINT =
  "Must be on or before the active sheet date — cannot be in the future";
const MML_TIME_STAMP_HINT =
  "Not before birth on the birth date; not before 08:00 on other sheet dates. Cannot be later than the current time on the selected date.";

/** Info icon + popover for field validation rules (hover, tap, keyboard). */
function FieldValidationInfo({ hint }) {
  const [open, setOpen] = useState(false);
  const pinnedRef = useRef(false);
  const rootRef = useRef(null);
  const tooltipId = useId();

  const close = useCallback(() => {
    pinnedRef.current = false;
    setOpen(false);
  }, []);

  useEffect(() => {
    if (!open) return;
    const onPointerDown = (e) => {
      if (rootRef.current && !rootRef.current.contains(e.target)) {
        close();
      }
    };
    const onKeyDown = (e) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("mousedown", onPointerDown);
    document.addEventListener("touchstart", onPointerDown, { passive: true });
    document.addEventListener("keydown", onKeyDown);
    return () => {
      document.removeEventListener("mousedown", onPointerDown);
      document.removeEventListener("touchstart", onPointerDown);
      document.removeEventListener("keydown", onKeyDown);
    };
  }, [open, close]);

  if (!hint) return null;

  return (
    <span className="mml-field-info" ref={rootRef}>
      <button
        type="button"
        className="mml-field-info-btn"
        aria-label="Field validation info"
        aria-expanded={open}
        aria-describedby={open ? tooltipId : undefined}
        onClick={(e) => {
          e.preventDefault();
          e.stopPropagation();
          if (open) {
            close();
          } else {
            pinnedRef.current = true;
            setOpen(true);
          }
        }}
        onMouseEnter={() => setOpen(true)}
        onMouseLeave={() => {
          if (!pinnedRef.current) setOpen(false);
        }}
        onFocus={() => setOpen(true)}
        onBlur={(e) => {
          if (!rootRef.current?.contains(e.relatedTarget)) {
            close();
          }
        }}
      >
        <Info size={13} strokeWidth={2.25} aria-hidden="true" />
      </button>
      {open && (
        <div className="mml-field-info-popover" role="tooltip" id={tooltipId}>
          {hint}
        </div>
      )}
    </span>
  );
}

function Item({ n, label, sub, error, children, wide, hint }) {
  return (
    <div className={`rcn-field-group${wide ? " mml-item-wide" : ""}`}>
      <div className="rcn-field-label-row mml-field-label-row">
        <span className="rcn-field-label rcn-field-label--exact-case mml-field-label-text">
          {n != null && <span className="mml-item-num">{n}.</span>} {label}
          {sub && <span className="rcn-field-sub">{sub}</span>}
        </span>
        <FieldValidationInfo hint={hint} />
      </div>
      {children}
      {error && <span className="rcn-field-error">{error}</span>}
    </div>
  );
}

function Num({ value, onChange, disabled, unit, placeholder = "0", step, error, range }) {
  return (
    <div className={`rcn-num-input${error ? " rcn-num-input--error" : ""}`}>
      <input type="number" value={value ?? ""} placeholder={placeholder} step={step} data-range={range}
        disabled={disabled} onChange={e => onChange(e.target.value)} />
      {unit && <span className="rcn-num-unit">{unit}</span>}
    </div>
  );
}

function Txt({ value, onChange, disabled, placeholder, type = "text", error }) {
  return (
    <input type={type} className={`rcn-text-input${error ? " rcn-text-input--error" : ""}`}
      value={value ?? ""} placeholder={placeholder} disabled={disabled}
      onChange={e => onChange(e.target.value)} />
  );
}

function AmPmTimeInput({ value, onChange, disabled, ariaLabel, placeholder = "— : —", max }) {
  const ref = useRef(null);
  const label = value ? formatTimeAmPm(value) : "";
  const open = () => { if (!disabled) openNativeDatePicker(ref.current); };
  return (
    <div
      className={`mml-ampm-time${value ? "" : " mml-ampm-time--empty"}${disabled ? " mml-ampm-time--disabled" : ""}`}
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-label={ariaLabel}
      aria-disabled={disabled || undefined}
      onClick={open}
      onKeyDown={e => {
        if (e.key === "Enter" || e.key === " ") {
          e.preventDefault();
          open();
        }
      }}
    >
      <Clock size={14} strokeWidth={2.2} />
      <span>{label || placeholder}</span>
      <input
        ref={ref}
        type="time"
        value={value || ""}
        max={max || undefined}
        disabled={disabled}
        tabIndex={-1}
        aria-hidden="true"
        className="mml-ampm-time-native"
        onChange={e => onChange(e.target.value)}
      />
    </div>
  );
}

function TimeRangePicker({ value, onChange, disabled, dateYmd }) {
  const { from, to } = parseTimeRange(value);
  const timeMax = mmlMaxAllowedTimeForSheetDate(dateYmd);
  const setPart = (which, next) => {
    const clamped = mmlClampTimeForSheetDate(dateYmd, next);
    onChange(which === "from" ? joinTimeRange(clamped, to) : joinTimeRange(from, clamped));
  };
  return (
    <div className="mml-time-range">
      <div className="mml-time-range-slot">
        <span className="mml-time-range-label">From</span>
        <AmPmTimeInput
          value={from}
          onChange={v => setPart("from", v)}
          disabled={disabled}
          ariaLabel="From time"
          placeholder="From"
          max={timeMax}
        />
      </div>
      <span className="mml-time-range-sep" aria-hidden="true">to</span>
      <div className="mml-time-range-slot">
        <span className="mml-time-range-label">To</span>
        <AmPmTimeInput
          value={to}
          onChange={v => setPart("to", v)}
          disabled={disabled}
          ariaLabel="To time"
          placeholder="To"
          max={timeMax}
        />
      </div>
    </div>
  );
}

function PillMulti({ options, value = [], onChange, disabled }) {
  const toggle = opt => {
    if (disabled) return;
    onChange(value.includes(opt) ? value.filter(v => v !== opt) : [...value, opt]);
  };
  return (
    <div className="rcn-pills">
      {options.map(opt => (
        <button key={opt} type="button" className={`rcn-pill${value.includes(opt) ? " rcn-pill--on" : ""}`}
          onClick={() => toggle(opt)} disabled={disabled}>{opt}</button>
      ))}
    </div>
  );
}

// labels: optional {value: shown text}; the saved value stays the short code.
function PillSingle({ options, value, onChange, disabled, labels }) {
  return (
    <div className="rcn-pills mml-pills-compact">
      {options.map(opt => (
        <button key={opt} type="button" className={`rcn-pill${value === opt ? " rcn-pill--on" : ""}`}
          onClick={() => !disabled && onChange(value === opt ? "" : opt)} disabled={disabled}>{labels?.[opt] ?? opt}</button>
      ))}
    </div>
  );
}

function respAMapCpapCellValue(entry, which) {
  const modes = Array.isArray(entry?.respiratory_modes)
    ? entry.respiratory_modes
    : stringToList(entry?.respiratory_modes);
  const mode = getMapCpapMode(modes);
  if (which === "cpap") {
    if (mode === "BOTH") return entry?.max_map_cpap_secondary;
    if (mode === "CPAP") return entry?.max_map_cpap;
    return null;
  }
  if (mode === "BOTH" || mode === "MAP") return entry?.max_map_cpap;
  return null;
}

function RespAMapCpapFields({ entry, disabled, fieldErr, onChangeField }) {
  const modes = entry.respiratory_modes || [];
  const mapCpapMode = getMapCpapMode(modes);
  const isNA = mapCpapMode === "NA";
  const isBoth = mapCpapMode === "BOTH";
  const singleLabel = mapCpapMode === "CPAP"
    ? "Max CPAP of the hour"
    : mapCpapMode === "MAP"
      ? "Max MAP of the hour"
      : "Max MAP/CPAP of the hour";
  const primaryValidateMode = isBoth ? "MAP" : (mapCpapMode || "MAP");
  const mapErr = fieldErr("max_map_cpap") || validateMapCpap(entry.max_map_cpap, primaryValidateMode);
  const cpapErr = isBoth
    ? (fieldErr("max_map_cpap_secondary") || validateMapCpap(entry.max_map_cpap_secondary, "CPAP"))
    : null;

  if (isNA) {
    return (
      <Item n={3} label="Max MAP/CPAP of the hour">
        <div className="rcn-num-input rcn-num-input--na">
          <span className="rcn-na-value">NA</span>
          <span className="rcn-num-unit">mode doesn&apos;t generate pressure</span>
        </div>
      </Item>
    );
  }

  if (isBoth) {
    return (
      <>
        <Item n={3} label="Max CPAP of the hour" error={cpapErr}>
          <Num
            value={entry.max_map_cpap_secondary}
            onChange={v => onChangeField("max_map_cpap_secondary", v)}
            disabled={disabled}
            unit="cm H₂O"
            error={cpapErr}
          />
        </Item>
        <Item n="3b" label="Max MAP of the hour" error={mapErr}>
          <Num
            value={entry.max_map_cpap}
            onChange={v => onChangeField("max_map_cpap", v)}
            disabled={disabled}
            unit="cm H₂O"
            error={mapErr}
          />
        </Item>
      </>
    );
  }

  return (
    <Item n={3} label={singleLabel} error={mapErr}>
      <Num
        value={entry.max_map_cpap}
        onChange={v => onChangeField("max_map_cpap", v)}
        disabled={disabled}
        unit="cm H₂O"
        error={mapErr}
      />
    </Item>
  );
}

/** Column metadata for every lettered field block — drives the read-only
 *  "previously added" summary table under each field's blank entry form.
 *  Keys match the entry object keys used throughout renderBlockBody. */
const BLOCK_FIELDS = {
  cv_a: [
    { key: "axillary_temp", label: "Skin/Axillary Temp", unit: "°C", group: "Temperature" },
    { key: "sbp", label: "SBP", unit: "mm Hg" },
    { key: "dbp", label: "DBP", unit: "mm Hg" },
    { key: "map_value", label: "MAP", unit: "mm Hg" },
  ],
  cv_b: [
    { key: "fluid_bolus_given", label: "Fluid Bolus" },
  ],
  cv_c: [
    { key: "vasoactive_drugs", label: "Vasoactive", list: true },
    { key: "vasoactive_dose", label: "Dose" },
    { key: "vasoactive_unit", label: "Unit" },
    { key: "stopped", label: "Stopped", bool: true },
  ],
  cv_d: [
    { key: "pda_agent", label: "PDA Agent", list: true },
    { key: "pda_dose", label: "Dose", unit: "mg/kg" },
    { key: "stopped", label: "Stopped", bool: true },
  ],
  resp_a: [
    { key: "time_range", label: "Time" },
    { key: "respiratory_modes", label: "Mode", list: true },
    { key: "max_map_cpap", label: "Max MAP/CPAP", unit: "cm H₂O" },
    { key: "max_fio2", label: "Max FiO₂", unit: "%" },
  ],
  resp_a_hourly: [
    { key: "slot_time", label: "Hour" },
    { key: "max_fio2", label: "Max FiO₂", unit: "%" },
  ],
  resp_b: [
    { key: "ph", label: "pH" },
    { key: "pao2", label: "PaO₂", unit: "mm Hg" },
    { key: "paco2", label: "PaCO₂", unit: "mm Hg" },
  ],
  resp_c: [
    { key: "apnea_episodes", label: "Apnea eps." },
    { key: "desaturation_episodes", label: "Desat eps." },
    { key: "severe_desaturation_episodes", label: "Sev. desat eps." },
  ],
  resp_d: [
    { key: "postnatal_steroids", label: "Steroids", list: true },
    { key: "steroid_dose", label: "Dose", unit: "mg/kg" },
    { key: "steroid_other", label: "Other" },
    { key: "stopped", label: "Stopped", bool: true },
  ],
  met_a: [
    { key: "glucose", label: "Glucose", unit: "mg/dL" },
  ],
  met_b: [
    { key: "alp", label: "ALP", unit: "IU/L" },
    { key: "total_calcium", label: "Total Ca", unit: "mg/dL" },
    { key: "phosphorus", label: "Phosphorus", unit: "mg/dL" },
  ],
  gi_a: [
    { key: "cumulative_feed_volume", label: "Cum. Feed Vol.", unit: "ml" },
  ],
  gi_b: [
    { key: "direct_bilirubin", label: "Direct Bilirubin", unit: "mg/dL" },
  ],
  neuro_a: [
    { key: "ventriculomegaly_severity", label: "Severity" },
    { key: "vi", label: "VI", unit: "mm" },
    { key: "ahw", label: "AHW", unit: "mm" },
  ],
  neuro_b: [
    { key: "tod", label: "TOD", unit: "mm" },
    { key: "aca_ri", label: "ACA RI" },
    { key: "mca_ri", label: "MCA RI" },
  ],
  heme_a: [
    { key: "transfusion_products", label: "Products", list: true },
    { key: "transfusion_count", label: "No. of Transfusions" },
    { key: "prbc_volume", label: "PRBC Volume", unit: "ml/kg" },
  ],
};

/** Columns shown in the live summary table (form may have more fields). */
function tableFieldsForBlock(blockKey) {
  if (blockKey === "resp_a") {
    return [
      { key: "time_range", label: "Time" },
      { key: "respiratory_modes", label: "Respiratory support", list: true },
      { key: "max_cpap_display", label: "Max CPAP", unit: "cm H₂O", respPressure: "cpap" },
      { key: "max_map_display", label: "Max MAP", unit: "cm H₂O", respPressure: "map" },
      { key: "max_fio2", label: "Max FiO₂", unit: "%" },
    ];
  }
  return BLOCK_FIELDS[blockKey] || [];
}

/** Renders one summary-table cell for a field, using its column metadata. */
function formatCell(field, entry) {
  if (field.respPressure) {
    const v = respAMapCpapCellValue(entry, field.respPressure);
    if (!ans(v)) return "—";
    return field.unit ? `${v} ${field.unit}` : String(v);
  }
  const v = entry ? entry[field.key] : undefined;
  if (field.key === "time_range") {
    return formatTimeRangeAmPm(v) || "—";
  }
  if (field.key === "stopped") return v === true ? "Stopped" : "";
  if (field.bool) {
    if (v === true) return "Yes";
    if (v === false) return "No";
    return "—";
  }
  if (field.list) {
    const arr = Array.isArray(v) ? v : stringToList(v);
    return arr.length ? arr.join(", ") : "—";
  }
  if (!ans(v)) return "—";
  return field.unit ? `${v} ${field.unit}` : String(v);
}

/** One lettered CRF block (5.x.Y): a single blank "new reading" form (date/time
 *  auto-filled to now) on top, and a read-only summary table of every reading
 *  already added for this field underneath. Used inside the single-field
 *  detail screen (e.g. Metabolic → Glucose). */
function blockProgressForPicker(blockKey, counts) {
  if (blockKey === "neuro_combined") {
    const a = counts.byBlock.neuro_a || { done: 0, total: 0 };
    const b = counts.byBlock.neuro_b || { done: 0, total: 0 };
    return { done: a.done + b.done, total: a.total + b.total };
  }
  if (blockKey === "resp_a") {
    const r = counts.byBlock.resp_a || { done: 0, total: 0 };
    const h = counts.byBlock.resp_a_hourly || { done: 0, total: 0 };
    return { done: r.done + h.done, total: r.total + h.total };
  }
  return counts.byBlock[blockKey] || { done: 0, total: 0 };
}

function hhmmToMinutes(hhmm) {
  const m = String(hhmm || "").match(/^(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const mins = Number(m[1]) * 60 + Number(m[2]);
  return Number.isFinite(mins) ? mins : null;
}

function minutesToHHmm(mins) {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return formatTimeAmPm(`${pad2(h)}:${pad2(m)}`);
}

/** A reading's position on the 24h coverage strip — a single point for most
 *  blocks (stamped `time`), or a span for resp_a's "From–To" time range. */
function coverageSpanForEntry(entry, blockKey) {
  if (blockKey === "resp_a") {
    const { from, to } = parseTimeRange(entry.time_range);
    const fromMin = hhmmToMinutes(from);
    if (fromMin == null) return null;
    return { from: fromMin, to: hhmmToMinutes(to) };
  }
  const t = hhmmToMinutes(entry.time);
  if (t == null) return null;
  return { from: t, to: null };
}

const COVERAGE_HOUR_MARKS_MIDNIGHT = [0, 4, 8, 12, 16, 20, 24];

/** Horizontal 24h strip marking WHEN today's saved readings landed, so a gap
 *  is obvious at a glance without implying every hour needs an entry — DMS
 *  is event-driven ("jot spot values as they occur"), not a fixed schedule,
 *  so this is a coverage reference, not a must-fill grid. */
function CoverageTimeline({ tableRows, blockKey, sheetDateYmd = "" }) {
  const useNicuStrip = blockKey !== "resp_a";
  const spans = tableRows
    .map(({ entry, idx }) => {
      const span = coverageSpanForEntry(entry, blockKey);
      if (!span || span.from == null) return null;
      if (!useNicuStrip) return { idx, ...span };
      const from = minutesOnNicuDayTimeline(span.from);
      const to = span.to != null ? minutesOnNicuDayTimeline(span.to) : null;
      return { idx, from, to };
    })
    .filter(Boolean);
  const coverageLabel = sheetDateYmd && sheetDateYmd !== realCalendarDateYmd()
    ? `this sheet (${formatDateToDDMMYYYY(sheetDateYmd)} · ${DMS_FLOWSHEET_DAY_LABEL})`
    : `today (${DMS_FLOWSHEET_DAY_LABEL})`;

  if (!spans.length) {
    return (
      <div className="mml-coverage">
        <div className="mml-coverage-empty">No readings logged yet for {coverageLabel}</div>
      </div>
    );
  }

  return (
    <div className="mml-coverage">
      <div className="mml-coverage-track">
        {spans.map(s => {
          const leftPct = (s.from / 1440) * 100;
          if (s.to != null && s.to > s.from) {
            const widthPct = ((s.to - s.from) / 1440) * 100;
            return (
              <div key={s.idx} className="mml-coverage-range"
                style={{ left: `${leftPct}%`, width: `${widthPct}%` }}
                title={`${minutesToHHmm(s.from)} – ${minutesToHHmm(s.to)}`} />
            );
          }
          return (
            <div key={s.idx} className="mml-coverage-dot"
              style={{ left: `${leftPct}%` }}
              title={minutesToHHmm(s.from)} />
          );
        })}
      </div>
      <div className="mml-coverage-hours">
        {(useNicuStrip ? NICU_COVERAGE_HOUR_MARKS : COVERAGE_HOUR_MARKS_MIDNIGHT).map((h) => {
          const leftPct = useNicuStrip
            ? ((minutesOnNicuDayTimeline(h * 60) / 1440) * 100)
            : ((h / 24) * 100);
          return (
            <span key={h} className="mml-coverage-hour-label" style={{ left: `${leftPct}%` }}>
              {pad2(h % 24)}
            </span>
          );
        })}
      </div>
    </div>
  );
}

/* ── Scheduled Flowsheet infrastructure (5.1.A Vitals, 5.3.A Glucose,
   5.4.A GI Feed Volume) ──────────────────────────────────────────────────
   Unlike an event-driven DMS block (log a reading whenever one occurs,
   visualized with CoverageTimeline above), these three are SCHEDULED,
   recurring activities — reconstructing a 12x-a-day record via "log
   another reading" with no sense of the day's coverage is genuinely
   painful. Each instead generates rows from a chosen cadence (1/2/3/6/8/12-
   hourly) and only asks the nurse to fill in that slot's value(s). Real
   entries are still a plain array like every other block — a frequency
   change never touches or merges stored entries, it only changes which
   "expected slot" placeholders get generated/flagged around them, so
   nothing already logged can be lost or silently reassigned by toggling
   the cadence. GI Feed Volume needs EF/NPO status + milk type branching
   (GiFeedFlowsheet, below); Glucose/Vitals are plain numeric-column
   readings (the generic ScheduledFlowsheet, further below) — both share
   the same expectedSlots/buildFlowsheetRows row-building. */

const GI_MILK_TYPES = ["FM", "EBM", "BM", "PDHM"];
const GI_MILK_LABELS = {};
// "Log every" cadences for the hourly flowsheets (feeds, glucose, vitals);
// 6/8/12 h added for stable babies (PI 2026-10-20).
const HOURLY_FREQUENCY_OPTIONS = [1, 2, 3, 6, 8];

function minutesTo24h(mins) {
  const h = Math.floor(mins / 60);
  const m = Math.round(mins % 60);
  return `${pad2(h)}:${pad2(m)}`;
}

/** 8am–8am NICU day slot starts for a given hourly cadence. */
function expectedSlots(frequencyHours) {
  return dmsExpectedSlots(frequencyHours);
}

/** Full displayed row list: every entry currently in state (including one
 *  just added blank via "tap to add" — it must render as an editable row
 *  immediately, not disappear until filled; hasEntryData only matters for
 *  what counts as "real" for progress/summary/persistence, never for
 *  whether a row is shown) matched to its scheduled slot, blank "missing"
 *  placeholders for past/current slots with nothing logged yet, greyed
 *  "upcoming" placeholders for future slots on today's sheet (never
 *  flagged as missing — it hasn't happened yet), and any entry whose
 *  slot_time doesn't match the current frequency's own boundaries (e.g. left
 *  over from a since-changed cadence) shown as its own row rather than
 *  dropped. */
function occupiesFlowsheetView(entry, valueKeys, openedSlots, showAllSavedRows = false) {
  if (!valueKeys || !valueKeys.length) return true;
  if (valueKeys.some(k => ans(entry?.[k]))) return true;
  // A just-tapped blank row has no clinical values yet — still render it.
  if (!hasEntryData(entry)) return true;
  if (showAllSavedRows && hasEntryData(entry)) return true;
  const slot = entry.slot_time || "";
  return !!(openedSlots && slot && openedSlots.has(slot));
}

function deriveOpenedVitalsSlots(cvAList) {
  const bp = new Set();
  const temp = new Set();
  for (const e of cvAList || []) {
    const slot = e?.slot_time || "";
    if (!slot) continue;
    if (!hasEntryData(e)) continue;
    if (entryHasKeys(e, CV_A_BP_KEYS)) bp.add(slot);
    if (entryHasKeys(e, CV_A_TEMP_KEYS)) temp.add(slot);
    if (!entryHasKeys(e, CV_A_BP_KEYS) && !entryHasKeys(e, CV_A_TEMP_KEYS)) {
      bp.add(slot);
      temp.add(slot);
    }
  }
  return { bp, temp };
}

function buildFlowsheetRows(
  entries, frequencyHours, isToday, nowMinutes, minTimeHm = null,
  valueKeys = null, openedSlots = null, showAllSavedRows = false,
  anchorYmd = "", dobYmd = null, tobHm = null,
) {
  const real = entries || [];
  const slots = expectedSlots(frequencyHours);
  const bySlot = new Map();
  const orphans = [];
  const stepMin = Math.max(1, Number(frequencyHours) || 2) * 60;
  for (const e of real) {
    if (!occupiesFlowsheetView(e, valueKeys, openedSlots, showAllSavedRows)) continue;
    // A reading from the tablet has a time but no slot_time (the app has no
    // slots): file it under the slot its time falls in (PI 2026-10-21).
    let slot = e.slot_time;
    if (!slot && anchorYmd) {
      const step = Math.max(1, Number(frequencyHours) || 2);
      const ymd = e.date || anchorYmd;
      const pos = minutesFromWindowStart(anchorYmd, ymd, e.time, dobYmd, tobHm);
      if (pos != null && pos >= 0) {
        const idx = Math.floor(pos / (step * 60));
        const slotList = dmsExpectedSlots(frequencyHours);
        if (idx < slotList.length) slot = slotList[idx];
      }
    }
    if (!slot) {
      const t = hhmmToMinutes(e.time);
      if (t != null) slot = minutesTo24h(Math.floor(t / stepMin) * stepMin);
    }
    if (slots.includes(slot)) {
      if (!bySlot.has(slot)) bySlot.set(slot, []);
      bySlot.get(slot).push(e);
    } else {
      orphans.push(e);
    }
  }
  const rows = [];
  for (const slot of slots) {
    const matched = bySlot.get(slot);
    if (matched && matched.length) {
      matched.forEach(e => rows.push({ kind: "filled", slot, entry: e }));
    } else {
      const slotMin = hhmmToMinutes(slot);
      const slotYmd = anchorYmd ? dmsSlotCalendarDate(anchorYmd, slot) : anchorYmd;
      const isBeforeBirth = flowsheetSlotIsBeforeBirth(
        anchorYmd, slot, minTimeHm, dobYmd, tobHm,
      );
      let isFuture = false;
      if (!isBeforeBirth && isToday && anchorYmd) {
        const d = new Date();
        const nowHm = `${String(d.getHours()).padStart(2, "0")}:${String(d.getMinutes()).padStart(2, "0")}`;
        const slotPos = minutesFromWindowStart(anchorYmd, slotYmd, slot, dobYmd, tobHm);
        const nowPos = minutesFromWindowStart(anchorYmd, realCalendarDateYmd(), nowHm, dobYmd, tobHm);
        if (slotPos != null && nowPos != null) isFuture = slotPos > nowPos;
      } else if (isToday && slotMin != null) {
        isFuture = slotMin > nowMinutes;
      }
      rows.push({
        kind: isBeforeBirth ? "before-birth" : isFuture ? "upcoming" : "missing",
        slot,
      });
    }
  }
  orphans.forEach(e => rows.push({ kind: "filled", slot: e.slot_time || "", entry: e, orphan: true }));

  const flowsheetRowSortPos = (row) => {
    const hm = row.entry?.time || row.entry?.slot_time || row.slot;
    if (!hm) return 1e9;
    if (anchorYmd) {
      let ymd = row.entry?.date || anchorYmd;
      const slotHm = row.entry?.slot_time || row.slot;
      if (slotHm) ymd = dmsSlotCalendarDate(anchorYmd, slotHm);
      const pos = minutesFromWindowStart(anchorYmd, ymd, hm, dobYmd, tobHm);
      if (pos != null) return pos;
      const idx = slots.indexOf(row.slot || row.entry?.slot_time || "");
      if (idx >= 0) return idx;
    }
    return hhmmToMinutes(hm) ?? 1e9;
  };

  rows.sort((a, b) => flowsheetRowSortPos(a) - flowsheetRowSortPos(b));
  return rows;
}

/** Divider row where the day of life changes on this sheet (PI 2026-11-03):
 *  placed before the first row timed at or after the switch. */
function withDolDivider(rows, dolSwitch) {
  if (!dolSwitch) return rows;
  const at = hhmmToMinutes(dolSwitch.time);
  const pos = rows.findIndex(r => (hhmmToMinutes(r.entry ? r.entry.time : r.slot) ?? 0) >= at);
  const divider = { kind: "dol", time: dolSwitch.time, day: dolSwitch.day };
  const out = [...rows];
  out.splice(pos < 0 ? out.length : pos, 0, divider);
  return out;
}

function DolDividerRow({ row, colSpan }) {
  return (
    <tr className="mml-flowsheet-row mml-dol-divider">
      <td colSpan={colSpan}>Day {row.day} of life begins {formatTimeAmPm(row.time)}</td>
    </tr>
  );
}

/** Day totals — NPO/EF hours only ever come from EXPLICITLY marked rows.
 *  A blank/missing slot contributes to neither pool: unlogged is not
 *  evidence of fasting, matching the same never-invent-data-for-gaps rule
 *  used for the FiO2 AUC prefill. */
function computeGiSummary(entries, frequencyHours) {
  const real = (entries || []).filter(hasEntryData);
  const byType = { FM: 0, EBM: 0, BM: 0, PDHM: 0 };
  let totalVolume = 0;
  let efCount = 0;
  let npoCount = 0;
  for (const e of real) {
    if (e.status === "EF") {
      efCount += 1;
      const v = Number(e.volume_ml) || 0;
      totalVolume += v;
      if (e.milk_type && byType[e.milk_type] != null) byType[e.milk_type] += v;
    } else if (e.status === "NPO") {
      npoCount += 1;
    }
  }
  const freq = Math.max(1, Number(frequencyHours) || 2);
  return {
    totalVolume,
    byType,
    efHours: efCount * freq,
    npoHours: npoCount * freq,
  };
}

function GiFeedFlowsheet({
  entries, frequencyHours, onChangeFrequency, onChangeField, onAdd, onRemove,
  disabled, sheetDate, errors, allowAdd = true, dolSwitch = null, showAllSavedRows = false,
  minTimeHm = "08:00", dobYmd = null, tobHm = null,
}) {
  const isToday = sheetDate === mmlMaxCalendarDate();
  const nowMinutes = (() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  })();
  const rows = withDolDivider(
    buildFlowsheetRows(
      entries, frequencyHours, isToday, nowMinutes, minTimeHm, null, null, showAllSavedRows, sheetDate,
      dobYmd, tobHm,
    ),
    dolSwitch,
  );
  const summary = computeGiSummary(entries, frequencyHours);
  const timeMax = mmlMaxAllowedTimeForSheetDate(sheetDate);
  const slotLabel = (slot) => formatDmsSlotStart(slot);

  return (
    <div className="mml-flowsheet">
      <div className="mml-flowsheet-freq-row">
        <span className="mml-flowsheet-freq-label">Log every</span>
        <div className="mml-flowsheet-freq-pills">
          {HOURLY_FREQUENCY_OPTIONS.map(h => (
            <button key={h} type="button"
              className={`mml-flowsheet-freq-btn${Number(frequencyHours) === h ? " mml-flowsheet-freq-btn--on" : ""}`}
              onClick={() => !disabled && onChangeFrequency(h)}
              disabled={disabled}>{h}h</button>
          ))}
        </div>
        <span className="mml-flowsheet-freq-note">
          {expectedSlots(frequencyHours).length} rows · {DMS_FLOWSHEET_DAY_LABEL} (NICU day)
        </span>
      </div>

      <div className="mml-flowsheet-table-wrap">
        <table className="mml-flowsheet-table">
          <thead>
            <tr>
              <th>Sched.</th>
              <th>Actual</th>
              <th>Status</th>
              <th>Type</th>
              <th>Vol&nbsp;(ml)</th>
              <th aria-hidden="true" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              if (row.kind === "dol") return <DolDividerRow key={`dol-${i}`} row={row} colSpan={6} />;
              if (row.kind === "upcoming" || row.kind === "before-birth") {
                return (
                  <tr key={`up-${row.slot}-${i}`} className="mml-flowsheet-row mml-flowsheet-row--upcoming">
                    <td className="mml-flowsheet-slot">{slotLabel(row.slot)}</td>
                    <td colSpan={4} className="mml-flowsheet-placeholder-label">
                      {row.kind === "before-birth" ? "Before birth —" : "Upcoming"}
                    </td>
                    <td />
                  </tr>
                );
              }
              if (row.kind === "missing") {
                return (
                  <tr key={`miss-${row.slot}-${i}`}
                    className={`mml-flowsheet-row mml-flowsheet-row--missing${disabled || !allowAdd ? "" : " mml-flowsheet-row--clickable"}`}
                    onClick={() => !disabled && allowAdd && onAdd(row.slot)}>
                    <td className="mml-flowsheet-slot">{slotLabel(row.slot)}</td>
                    <td colSpan={4} className="mml-flowsheet-placeholder-label">
                      {disabled || !allowAdd ? "Not logged" : "Not logged — tap to add"}
                    </td>
                    <td />
                  </tr>
                );
              }
              const e = row.entry;
              const isEF = e.status === "EF";
              const err = errors[`gi_a.${e.id}.volume_ml`] || errors[`gi_a.${e.id}.milk_type`];
              return (
                <tr key={e.id}
                  className={`mml-flowsheet-row${err ? " mml-flowsheet-row--error" : ""}`}
                  title={row.orphan ? "Doesn't match the current frequency's slots — kept as its own reading" : undefined}>
                  <td className="mml-flowsheet-slot">{row.slot ? slotLabel(row.slot) : "—"}</td>
                  <td>
                    <input type="time" className="mml-flowsheet-time-input" value={e.time || ""}
                      max={timeMax} disabled={disabled}
                      onChange={ev => onChangeField(e.id, "time", ev.target.value)} />
                  </td>
                  <td>
                    <div className="mml-gi-status-toggle">
                      <button type="button"
                        className={`mml-gi-status-btn${e.status === "EF" ? " mml-gi-status-btn--ef" : ""}`}
                        onClick={() => !disabled && onChangeField(e.id, "status", "EF")}
                        disabled={disabled}>EF</button>
                      <button type="button"
                        className={`mml-gi-status-btn${e.status === "NPO" ? " mml-gi-status-btn--npo" : ""}`}
                        onClick={() => !disabled && onChangeField(e.id, "status", "NPO")}
                        disabled={disabled}>NPO</button>
                    </div>
                  </td>
                  <td>
                    {isEF ? (
                      <select className="mml-gi-select" value={e.milk_type || ""} disabled={disabled}
                        onChange={ev => onChangeField(e.id, "milk_type", ev.target.value)}>
                        <option value="">—</option>
                        {GI_MILK_TYPES.map(t => (
                          <option key={t} value={t}>{GI_MILK_LABELS[t] ?? t}</option>
                        ))}
                      </select>
                    ) : <span className="mml-flowsheet-dash">—</span>}
                  </td>
                  <td>
                    {isEF ? (
                      <input type="number" min="0" className="mml-flowsheet-num-input" value={e.volume_ml || ""}
                        disabled={disabled}
                        onChange={ev => onChangeField(e.id, "volume_ml", ev.target.value)} />
                    ) : <span className="mml-flowsheet-dash">—</span>}
                  </td>
                  <td className="mml-flowsheet-row-action">
                    {!disabled && (
                      <button type="button" className="mml-flowsheet-remove-btn" title="Remove this reading"
                        onClick={() => onRemove(e.id)}>
                        <Trash2 size={11} />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mml-flowsheet-summary">
        <div className="mml-flowsheet-summary-item">
          <span className="mml-flowsheet-summary-label">Total EF Vol.</span>
          <span className="mml-flowsheet-summary-value">{summary.totalVolume || 0} ml</span>
        </div>
        {GI_MILK_TYPES.filter(t => summary.byType[t] > 0).map(t => (
          <div className="mml-flowsheet-summary-item" key={t}>
            <span className="mml-flowsheet-summary-label">{t}</span>
            <span className="mml-flowsheet-summary-value">{summary.byType[t]} ml</span>
          </div>
        ))}
        <div className="mml-flowsheet-summary-item">
          <span className="mml-flowsheet-summary-label">EF Hours</span>
          <span className="mml-flowsheet-summary-value">{summary.efHours}h</span>
        </div>
        <div className="mml-flowsheet-summary-item">
          <span className="mml-flowsheet-summary-label">NPO Hours</span>
          <span className="mml-flowsheet-summary-value">{summary.npoHours}h</span>
        </div>
      </div>
      <p className="mml-flowsheet-legend">FM = Formula Milk · EBM = Expressed Breast Milk · BM = Breast milk · PDHM = Pasteurized Donor Human Milk</p>
    </div>
  );
}

function applyRespHourlyModeFields(entry, nextModes) {
  const prevMode = getMapCpapMode(entry?.respiratory_modes || []);
  const nextMode = getMapCpapMode(nextModes);
  const patch = { respiratory_modes: nextModes };
  if (prevMode === "CPAP" && nextMode === "BOTH") {
    patch.max_map_cpap_secondary = entry.max_map_cpap || "";
    patch.max_map_cpap = "";
  } else if (prevMode === "BOTH" && nextMode === "CPAP") {
    patch.max_map_cpap = entry.max_map_cpap_secondary || "";
    patch.max_map_cpap_secondary = "";
  } else if (nextMode === "NA") {
    patch.max_map_cpap = "";
    patch.max_map_cpap_secondary = "";
  } else if (nextMode !== "BOTH") {
    patch.max_map_cpap_secondary = "";
  }
  return patch;
}

/** 5.2.A — hourly sheet (mode, CPAP/MAP, FiO₂) like feeds; syncs FiO₂ to Helper 3. */
function RespiratorySupportFlowsheet({
  entries, onChangeField, onAdd, onRemove, disabled, sheetDate, errors, allowAdd = true,
  dolSwitch = null, minTimeHm = "08:00", showAllSavedRows = false, dobYmd = null, tobHm = null,
}) {
  const isToday = sheetDate === mmlMaxCalendarDate();
  const nowMinutes = (() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  })();
  const valueKeys = ["respiratory_modes", "max_map_cpap", "max_map_cpap_secondary", "max_fio2"];
  const slotLabel = (slot) => formatDmsSlotRange(slot, 1);
  const undoTimer = useRef(null);
  const [undo, setUndo] = useState(null);
  useEffect(() => () => clearTimeout(undoTimer.current), []);
  const rows = withDolDivider(
    buildFlowsheetRows(
      entries, 1, isToday, nowMinutes, minTimeHm, valueKeys, null, showAllSavedRows, sheetDate,
      dobYmd, tobHm,
    ),
    dolSwitch,
  );

  const entryBySlot = (slot) =>
    (entries || []).find((e) => (e.slot_time || e.time) === slot);

  const writePatch = (id, patch) => {
    Object.entries(patch).forEach(([key, value]) => onChangeField(id, key, value));
  };

  const armUndo = (message, steps) => {
    clearTimeout(undoTimer.current);
    setUndo({ message, steps });
    undoTimer.current = setTimeout(() => setUndo(null), 8000);
  };

  const snapshotFields = (entry) => ({
    respiratory_modes: Array.isArray(entry?.respiratory_modes) ? [...entry.respiratory_modes] : [],
    max_map_cpap: entry?.max_map_cpap ?? "",
    max_map_cpap_secondary: entry?.max_map_cpap_secondary ?? "",
    max_fio2: entry?.max_fio2 ?? "",
  });

  const copyIntoRow = (row, patch) => {
    const before = row.entry ? snapshotFields(row.entry) : null;
    if (row.entry) writePatch(row.entry.id, patch);
    else onAdd(row.slot, patch);
    return { slot: row.slot, created: !row.entry, before };
  };

  const performUndo = (record) => {
    clearTimeout(undoTimer.current);
    setUndo(null);
    for (const step of [...record.steps].reverse()) {
      const current = entryBySlot(step.slot);
      if (!current) continue;
      if (step.created) onRemove(current.id);
      else writePatch(current.id, step.before);
    }
  };

  const copyFromSource = (row, sourceRow) => {
    if (disabled || !sourceRow) return;
    const patch = respHourCopyFromPrevious(sourceRow.entry);
    if (!patch) return;
    if (!row.entry && !allowAdd) return;
    const label = slotLabel(sourceRow.slot);
    const summary = respHourCopySummary(sourceRow.entry);
    if (respHourHasCopyableData(row.entry)) {
      const ok = window.confirm(
        `Replace this hour with ${label}?${summary ? `\n${summary}` : ""}`,
      );
      if (!ok) return;
    }
    const step = copyIntoRow(row, patch);
    armUndo(`Copied ${label} into this hour`, [step]);
  };

  return (
    <div className="mml-flowsheet mml-flowsheet--resp">
      <div className="mml-flowsheet-freq-row">
        <span className="mml-flowsheet-freq-label">Log every</span>
        <div className="mml-flowsheet-freq-pills">
          <span className="mml-flowsheet-freq-btn mml-flowsheet-freq-btn--on">1h</span>
        </div>
        <span className="mml-flowsheet-freq-note">
          24 rows · {DMS_RESP_FLOWSHEET_DAY_LABEL} (NICU day) · max FiO₂ saves to Form J Oxygen Related Outcomes
        </span>
      </div>

      {undo && (
        <div className="mml-resp-undo" role="status">
          <span>{undo.message}</span>
          <button type="button" onClick={() => performUndo(undo)}>Undo</button>
        </div>
      )}

      <div className="mml-flowsheet-table-wrap mml-flowsheet-table-wrap--wide">
        <table className="mml-flowsheet-table mml-flowsheet-table--resp">
          <colgroup>
            <col className="mml-resp-col-slot" />
            <col className="mml-resp-col-mode" />
            <col className="mml-resp-col-num" />
            <col className="mml-resp-col-num" />
            <col className="mml-resp-col-num" />
            <col className="mml-resp-col-act" />
          </colgroup>
          <thead>
            <tr>
              <th>Sched.</th>
              <th>Mode</th>
              <th>Max CPAP<br /><span className="mml-flowsheet-th-unit">cm H₂O</span></th>
              <th>Max MAP<br /><span className="mml-flowsheet-th-unit">cm H₂O</span></th>
              <th>Max FiO₂<br /><span className="mml-flowsheet-th-unit">%</span></th>
              <th aria-hidden="true" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              const sourceHour = earlierRespHourSource(rows, i);
              const sourceSummary = respHourCopySummary(sourceHour?.entry);
              const showCopy = String(row.slot || "").slice(0, 5) !== "08:00";
              if (row.kind === "dol") return <DolDividerRow key={`dol-${i}`} row={row} colSpan={6} />;
              if (row.kind === "upcoming" || row.kind === "before-birth") {
                return (
                  <tr key={`up-${row.slot}-${i}`} className="mml-flowsheet-row mml-flowsheet-row--upcoming">
                    <td className="mml-flowsheet-slot">{slotLabel(row.slot)}</td>
                    <td colSpan={4} className="mml-flowsheet-placeholder-label">
                      {row.kind === "before-birth" ? "Before birth —" : "Upcoming"}
                    </td>
                    <td />
                  </tr>
                );
              }
              if (row.kind === "missing") {
                return (
                  <tr key={`miss-${row.slot}-${i}`}
                    className={`mml-flowsheet-row mml-flowsheet-row--missing${disabled || !allowAdd ? "" : " mml-flowsheet-row--clickable"}`}
                    onClick={() => !disabled && allowAdd && onAdd(row.slot)}>
                    <td className="mml-flowsheet-slot">{slotLabel(row.slot)}</td>
                    <td colSpan={4} className="mml-flowsheet-placeholder-label">
                      <span>{disabled || !allowAdd ? "Not logged" : "Not logged — tap to add"}</span>
                      {showCopy && (
                        <button
                          type="button"
                          className="mml-resp-copy-prev"
                          disabled={disabled || !allowAdd || !sourceHour}
                          title={sourceHour ? `Copy ${sourceSummary || "the previous hour"}` : "No previous hour on this sheet"}
                          onClick={(event) => {
                            event.stopPropagation();
                            copyFromSource(row, sourceHour);
                          }}
                        >
                          <Copy size={11} strokeWidth={2.4} />
                          <span className="mml-resp-copy-prev-text">
                            <span>{sourceHour ? `Same as ${slotLabel(sourceHour.slot)}` : "Same as previous hour"}</span>
                            {sourceSummary ? <small>{sourceSummary}</small> : null}
                          </span>
                        </button>
                      )}
                    </td>
                    <td />
                  </tr>
                );
              }
              const e = row.entry;
              const mapMode = getMapCpapMode(e.respiratory_modes || []);
              const isNA = mapMode === "NA";
              const isBoth = mapMode === "BOTH";
              const rowErr = errors[`resp_a_hourly.${e.id}.max_fio2`]
                || errors[`resp_a_hourly.${e.id}.max_map_cpap`]
                || errors[`resp_a_hourly.${e.id}.max_map_cpap_secondary`];
              return (
                <tr key={e.id}
                  className={`mml-flowsheet-row${rowErr ? " mml-flowsheet-row--error" : ""}`}
                  title={row.orphan ? "Outside scheduled slots — kept as saved" : undefined}>
                  <td className="mml-flowsheet-slot">{row.slot ? slotLabel(row.slot) : "—"}</td>
                  <td className="mml-resp-flowsheet-mode">
                    <PillMulti
                      options={RESP_MODE_OPTIONS}
                      value={Array.isArray(e.respiratory_modes) ? e.respiratory_modes : stringToList(e.respiratory_modes)}
                      disabled={disabled}
                      onChange={(v) => {
                        Object.entries(applyRespHourlyModeFields(e, v)).forEach(([k, val]) => {
                          onChangeField(e.id, k, val);
                        });
                      }}
                    />
                    {showCopy && (
                      <div className="mml-resp-hour-actions">
                        <button
                          type="button"
                          className="mml-resp-copy-prev"
                          disabled={disabled || !sourceHour}
                          title={sourceHour ? `Copy ${sourceSummary || "the previous hour"}` : "No previous hour on this sheet"}
                          onClick={() => copyFromSource(row, sourceHour)}
                        >
                          <Copy size={11} strokeWidth={2.4} />
                          <span className="mml-resp-copy-prev-text">
                            <span>{sourceHour ? `Same as ${slotLabel(sourceHour.slot)}` : "Same as previous hour"}</span>
                            {sourceSummary ? <small>{sourceSummary}</small> : null}
                          </span>
                        </button>
                      </div>
                    )}
                  </td>
                  <td>
                    {!isNA && (isBoth || mapMode === "CPAP") ? (
                      <input type="number" step="any" className="mml-flowsheet-num-input"
                        value={isBoth ? (e.max_map_cpap_secondary ?? "") : (e.max_map_cpap ?? "")}
                        disabled={disabled}
                        onChange={ev => onChangeField(
                          e.id,
                          isBoth ? "max_map_cpap_secondary" : "max_map_cpap",
                          ev.target.value,
                        )} />
                    ) : <span className="mml-flowsheet-dash">—</span>}
                  </td>
                  <td>
                    {!isNA && (isBoth || mapMode === "MAP") ? (
                      <input type="number" step="any" className="mml-flowsheet-num-input"
                        value={e.max_map_cpap ?? ""}
                        disabled={disabled}
                        onChange={ev => onChangeField(e.id, "max_map_cpap", ev.target.value)} />
                    ) : <span className="mml-flowsheet-dash">—</span>}
                  </td>
                  <td>
                    <input type="number" step="any" className="mml-flowsheet-num-input"
                      data-range={DMS_RANGE_KEYS["resp_a_hourly.max_fio2"]}
                      value={e.max_fio2 ?? ""}
                      disabled={disabled}
                      onChange={ev => onChangeField(e.id, "max_fio2", ev.target.value)} />
                  </td>
                  <td className="mml-flowsheet-row-action">
                    {!disabled && (
                      <button type="button" className="mml-flowsheet-remove-btn" title="Remove this reading"
                        onClick={() => onRemove(e.id)}>
                        <Trash2 size={11} />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/* ── Generic numeric-column Scheduled Flowsheet (Glucose 5.3.A, Vitals
   5.1.A) — the same cadence-driven row/slot infrastructure as the GI Feed
   Flowsheet above, but for blocks that are plain repeated-measurement
   readings with no EF/NPO-style branching: just one or more numeric
   columns filled in per scheduled slot. */

const MET_A_COLUMNS = [
  { key: "glucose", label: "Glucose", unit: "mg/dL" },
];

const RESP_A_HOURLY_COLUMNS = [
  { key: "max_fio2", label: "Max FiO₂", unit: "%" },
];

// utils/valueRanges.js keys for the flowsheet columns (PI 2026-11-12)
const DMS_RANGE_KEYS = {
  "cv_a.axillary_temp": "dms_temp", "cv_a.sbp": "dms_sbp", "cv_a.dbp": "dms_dbp",
  "cv_a.map_value": "dms_map", "cv_a_temp.axillary_temp": "dms_temp",
  "met_a.glucose": "dms_glucose", "growth_a.weight_g": "dms_weight",
  "resp_a_hourly.max_fio2": "h2_max_fio2",
};

const CV_A_BP_COLUMNS = [
  { key: "sbp", label: "SBP", unit: "mm Hg" },
  { key: "dbp", label: "DBP", unit: "mm Hg" },
  { key: "map_value", label: "MAP", unit: "mm Hg" },
];

const CV_A_TEMP_COLUMNS = [
  { key: "axillary_temp", label: "Skin/Axillary", unit: "°C" },
];

const GROWTH_A_COLUMNS = [
  { key: "weight_g", label: "Weight", unit: "g" },
];
// Weight is normally once-daily (occasionally twice for an unstable baby) —
// a different cadence menu than the hourly GI/Glucose/Vitals flowsheets.
const GROWTH_A_FREQUENCY_OPTIONS = [12, 24];

/** The day's last weight (grams) from the 5.7.A rows, by slot/entry time. */
function lastDayWeightGrams(rows) {
  const real = (rows || [])
    .filter(e => ans(e.weight_g) && Number.isFinite(Number(e.weight_g)))
    .sort((a, b) => String(a.slot_time || a.time || "").localeCompare(String(b.slot_time || b.time || "")));
  return real.length ? Number(real[real.length - 1].weight_g) : null;
}

/** Day-on-day weight change check, moved here from Helper 2's retired 2.1
 *  Weight field (PI 2026-09-29) with the same rules: age < 2 weeks flag a
 *  change of more than 2% either way; age >= 2 weeks flag any loss, or a
 *  gain of 2% or more. Advisory only - saving is still allowed. */
function weightChangeWarning({ todayG, prevG, ageDays }) {
  if (ageDays == null || ageDays < 0 || todayG == null || prevG == null || prevG === 0) return null;
  const pct = ((todayG - prevG) / prevG) * 100;
  const absPct = Math.abs(pct);
  const dir = pct > 0 ? "gain" : "loss";
  const vs = `vs yesterday (${prevG} g → ${todayG} g)`;
  if (ageDays < 14) {
    return absPct > 2
      ? `Weight ${dir} of ${absPct.toFixed(1)}% ${vs}: threshold 2% at age < 2 weeks. Check the reading — save is still allowed.`
      : null;
  }
  if (pct < 0) return `Weight loss of ${absPct.toFixed(1)}% ${vs}: any loss is flagged at age ≥ 2 weeks. Check the reading — save is still allowed.`;
  if (pct >= 2) return `Weight gain of ${absPct.toFixed(1)}% ${vs}: threshold 2% at age ≥ 2 weeks. Check the reading — save is still allowed.`;
  return null;
}

/** Min/max per numeric column across the day's real entries — a blank slot
 *  contributes to neither bound, same never-invent-data-for-gaps rule as
 *  every other DMS aggregate this session. */
function computeMinMaxSummary(entries, columns) {
  const real = (entries || []).filter(hasEntryData);
  const out = {};
  columns.forEach(col => {
    // A vitals-style row can fill only SOME of its columns — must check
    // ans() first, since Number("") is 0 (finite), which would otherwise
    // count an unfilled column as a genuine "0" reading.
    const vals = real
      .filter(e => ans(e[col.key]))
      .map(e => Number(e[col.key]))
      .filter(v => Number.isFinite(v));
    out[col.key] = {
      min: vals.length ? Math.min(...vals) : null,
      max: vals.length ? Math.max(...vals) : null,
      count: vals.length,
    };
  });
  return out;
}

function columnGroups(columns) {
  const groups = [];
  (columns || []).forEach((col) => {
    const label = col.group || "";
    if (!groups.length || groups[groups.length - 1].label !== label) {
      groups.push({ label, span: 1 });
    } else {
      groups[groups.length - 1].span += 1;
    }
  });
  return groups;
}

function ScheduledFlowsheet({
  blockKey, columns, entries, frequencyHours, onChangeFrequency, onChangeField, onAdd, onRemove,
  disabled, sheetDate, errors, frequencyOptions = HOURLY_FREQUENCY_OPTIONS,
  allowAdd = true, dolSwitch = null, minTimeHm = "08:00", openedSlots = null,
  showAllSavedRows = false, dobYmd = null, tobHm = null,
}) {
  const isToday = sheetDate === mmlMaxCalendarDate();
  const nowMinutes = (() => {
    const d = new Date();
    return d.getHours() * 60 + d.getMinutes();
  })();
  const valueKeys = (columns || []).map(c => c.key);
  const slotLabel = (slot) => formatDmsSlotStart(slot);
  const rows = withDolDivider(
    buildFlowsheetRows(
      entries, frequencyHours, isToday, nowMinutes, minTimeHm, valueKeys, openedSlots, showAllSavedRows,
      sheetDate, dobYmd, tobHm,
    ),
    dolSwitch,
  );
  const summary = computeMinMaxSummary(entries, columns);
  const groups = columnGroups(columns);
  const hasGroups = groups.some(g => g.label);
  const timeMax = mmlMaxAllowedTimeForSheetDate(sheetDate);

  return (
    <div className="mml-flowsheet">
      <div className="mml-flowsheet-freq-row">
        <span className="mml-flowsheet-freq-label">Log every</span>
        <div className="mml-flowsheet-freq-pills">
          {frequencyOptions.map(h => (
            <button key={h} type="button"
              className={`mml-flowsheet-freq-btn${Number(frequencyHours) === h ? " mml-flowsheet-freq-btn--on" : ""}`}
              onClick={() => !disabled && onChangeFrequency(h)}
              disabled={disabled}>{h}h</button>
          ))}
        </div>
        <span className="mml-flowsheet-freq-note">
          {expectedSlots(frequencyHours).length} rows · {DMS_FLOWSHEET_DAY_LABEL} (NICU day)
        </span>
      </div>

      <div className="mml-flowsheet-table-wrap">
        <table className="mml-flowsheet-table">
          <thead>
            {hasGroups && (
              <tr>
                <th rowSpan={2}>Sched.</th>
                <th rowSpan={2}>Actual</th>
                {groups.map((g, i) => (
                  <th key={`${g.label}-${i}`} colSpan={g.span}>{g.label || ""}</th>
                ))}
                <th rowSpan={2} aria-hidden="true" />
              </tr>
            )}
            <tr>
              {!hasGroups && <th>Sched.</th>}
              {!hasGroups && <th>Actual</th>}
              {columns.map(col => (
                <th key={col.key}>{col.label}{col.unit ? ` (${col.unit})` : ""}</th>
              ))}
              {!hasGroups && <th aria-hidden="true" />}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => {
              if (row.kind === "dol") return <DolDividerRow key={`dol-${i}`} row={row} colSpan={columns.length + 3} />;
              if (row.kind === "upcoming" || row.kind === "before-birth") {
                return (
                  <tr key={`up-${row.slot}-${i}`} className="mml-flowsheet-row mml-flowsheet-row--upcoming">
                    <td className="mml-flowsheet-slot">{slotLabel(row.slot)}</td>
                    <td colSpan={columns.length + 1} className="mml-flowsheet-placeholder-label">
                      {row.kind === "before-birth" ? "Before birth —" : "Upcoming"}
                    </td>
                    <td />
                  </tr>
                );
              }
              if (row.kind === "missing") {
                return (
                  <tr key={`miss-${row.slot}-${i}`}
                    className={`mml-flowsheet-row mml-flowsheet-row--missing${disabled || !allowAdd ? "" : " mml-flowsheet-row--clickable"}`}
                    onClick={() => !disabled && allowAdd && onAdd(row.slot)}>
                    <td className="mml-flowsheet-slot">{slotLabel(row.slot)}</td>
                    <td colSpan={columns.length + 1} className="mml-flowsheet-placeholder-label">
                      {disabled || !allowAdd ? "Not logged" : "Not logged — tap to add"}
                    </td>
                    <td />
                  </tr>
                );
              }
              const e = row.entry;
              const err = columns.some(col => errors[`${blockKey}.${e.id}.${col.key}`]);
              return (
                <tr key={e.id}
                  className={`mml-flowsheet-row${err ? " mml-flowsheet-row--error" : ""}`}
                  title={row.orphan ? "Doesn't match the current frequency's slots — kept as its own reading" : undefined}>
                  <td className="mml-flowsheet-slot">{row.slot ? slotLabel(row.slot) : "—"}</td>
                  <td>
                    <input type="time" className="mml-flowsheet-time-input" value={e.time || ""}
                      max={timeMax} disabled={disabled}
                      onChange={ev => onChangeField(e.id, "time", ev.target.value)} />
                  </td>
                  {columns.map(col => (
                    <td key={col.key}>
                      <input type="number" step="any" className="mml-flowsheet-num-input"
                        data-range={DMS_RANGE_KEYS[`${blockKey}.${col.key}`]}
                        value={e[col.key] ?? ""} disabled={disabled}
                        onChange={ev => onChangeField(e.id, col.key, ev.target.value)} />
                    </td>
                  ))}
                  <td className="mml-flowsheet-row-action">
                    {!disabled && (
                      <button type="button" className="mml-flowsheet-remove-btn" title="Remove this reading"
                        onClick={() => onRemove(e.id)}>
                        <Trash2 size={11} />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      <div className="mml-flowsheet-summary">
        {columns.map(col => {
          const s = summary[col.key];
          if (!s.count) return null;
          return (
            <React.Fragment key={col.key}>
              <div className="mml-flowsheet-summary-item">
                <span className="mml-flowsheet-summary-label">{col.label} Min</span>
                <span className="mml-flowsheet-summary-value">{s.min}{col.unit ? ` ${col.unit}` : ""}</span>
              </div>
              <div className="mml-flowsheet-summary-item">
                <span className="mml-flowsheet-summary-label">{col.label} Max</span>
                <span className="mml-flowsheet-summary-value">{s.max}{col.unit ? ` ${col.unit}` : ""}</span>
              </div>
            </React.Fragment>
          );
        })}
      </div>
    </div>
  );
}

function EntryBlock({
  blockKey, code, subsectionTitle, entries, onChangeEntry, onAdd, onRemove, disabled, blankFactory, children, fixedDate,
  errors = {}, allowNew = true, addLabel = "Log another reading", drugCfg = null, onStartDrugRow = null,
  sheetDateYmd = "", dobYmd = "", tobHm = "", birth = null, onEntryStampError = null,
}) {
  const fieldErr = (idx, key) => errors[`${blockKey}.${idx}.${key}`];
  const rowHasErr = (idx) =>
    fieldErr(idx, "date")
    || fieldErr(idx, "time")
    || fieldErr(idx, "time_range")
    || tableFieldsForBlock(blockKey).some(f => fieldErr(idx, f.key));
  // Edit (PI 2026-11-03): a saved reading from the table opens in the form
  // above, by id (rows from another nurse are prepended, so indexes move).
  // An earlier sheet (allowNew false) shows the form only while editing.
  const [editId, setEditId] = useState(null);
  const editIdx = editId && !disabled ? entries.findIndex(e => e.id === editId) : -1;
  const lastIdx = entries.length - 1;
  const draftIdx = editIdx >= 0 ? editIdx : lastIdx;
  const draft = entries[draftIdx] || {};
  const showForm = editIdx >= 0 || allowNew || disabled;
  const editedAt = editIdx >= 0
    ? [draft.date ? formatDateToDDMMYYYY(draft.date) : "", draft.time_range || draft.time || ""].filter(Boolean).join(" ")
    : "";
  /** Prior readings. The last row stays in the form; Save keeps it there. */
  const tableRows = entries
    .map((entry, idx) => ({ entry, idx, isDraft: false }))
    .filter(({ entry, idx }) => hasEntryData(entry) && (idx !== lastIdx || !showForm || editIdx >= 0));
  const fieldsMeta = tableFieldsForBlock(blockKey);
  // Drug blocks: the latest reading of each drug offers Change dose / Stop.
  const latestByDrug = {};
  if (drugCfg) {
    entries.forEach((e, idx) => {
      if (!hasEntryData(e)) return;
      drugsOf(e, drugCfg).forEach(d => {
        const cur = latestByDrug[d];
        if (!cur || `${e.date} ${e.time}` >= `${entries[cur].date} ${entries[cur].time}`) latestByDrug[d] = idx;
      });
    });
  }
  // Same readings as the table: not the one being typed in the form.
  const timelines = drugCfg ? drugTimelines(tableRows.map(r => r.entry), drugCfg) : [];
  /** 5.2.A uses time range in the form; other blocks use stamp time here + in the table. */
  const hideStampTime = blockKey === "resp_a";
  const sheetAnchor = sheetDateYmd || fixedDate || "";
  const entryDate = fixedDate
    ? dmsCalendarDateForStamp(sheetAnchor, draft.time || "")
    : (draft.date || sheetAnchor || "");
  const maxSheetDate = realCalendarDateYmd();
  const nextSheetYmd = sheetAnchor ? addDaysYmd(sheetAnchor, 1) : null;
  const onNextMorning = !!(fixedDate && nextSheetYmd && entryDate === nextSheetYmd);
  const stampTimeMin = onNextMorning
    ? "00:00"
    : mmlMinAllowedTimeForSheetDate(entryDate, dobYmd, tobHm);
  const stampTimeMax = onNextMorning
    ? mmlMaxTimeOnDmsNextMorning(sheetAnchor, entryDate)
    : mmlMaxAllowedTimeForSheetDate(entryDate);
  const historyDayLabel = sheetDateYmd && sheetDateYmd !== realCalendarDateYmd()
    ? `this sheet (${formatDateToDDMMYYYY(sheetDateYmd)})`
    : "today";

  return (
    <div className="rcn-subsection mml-subblock">
      {(subsectionTitle || code) && (
        <div className="mml-subblock-head">
          {subsectionTitle ? (
            <span className="mml-subblock-subtitle">{subsectionTitle}</span>
          ) : (
            <span className="mml-subblock-code">{code}</span>
          )}
        </div>
      )}

      {!showForm && (
        <p className="mml-correction-hint">
          Older sheet: tap <strong>Edit</strong> on a reading below to correct it. New readings go on the current sheet or any of the 5 sheets before it.
        </p>
      )}
      {showForm && (
      <div className={`mml-entry mml-entry--draft${editIdx >= 0 ? " mml-entry--editing" : ""}`}>
        {!hideStampTime && fieldErr(draftIdx, "time") && (
          <p className="mml-stamp-error-alert" role="alert">
            {fieldErr(draftIdx, "time")}
          </p>
        )}
        <div className="mml-entry-head">
          <div className="mml-entry-meta">
            <span className="mml-draft-badge">
              {editIdx >= 0 ? `Editing reading${editedAt ? ` of ${editedAt}` : ""}`
                : hasEntryData(draft) ? "Current reading" : "New reading"}
            </span>
            <label className="mml-meta-field">
              <span className="mml-meta-label">
                <span>Date</span>
                <FieldValidationInfo hint={MML_DATE_STAMP_HINT} />
              </span>
              <PortalDateInput
                className={`rcn-text-input mml-date-input${fieldErr(draftIdx, "date") ? " rcn-text-input--error" : ""}`}
                value={entryDate}
                max={maxSheetDate}
                readOnly={!!fixedDate}
                disabled={disabled || !!fixedDate}
                aria-invalid={fieldErr(draftIdx, "date") ? "true" : undefined}
                onChange={e => {
                  if (fixedDate) return;
                  const v = e.target.value;
                  if (v && v > maxSheetDate) return;
                  onChangeEntry(draftIdx, "date", v);
                }}
                />
              {fieldErr(draftIdx, "date") && (
                <span className="rcn-field-error">{fieldErr(draftIdx, "date")}</span>
              )}
            </label>
            {!hideStampTime && (
              <label className="mml-meta-field">
                <span className="mml-meta-label">
                  <span>Time</span>
                  <FieldValidationInfo hint={MML_TIME_STAMP_HINT} />
                </span>
                <input
                  type="time"
                  className={`rcn-text-input mml-time-input${fieldErr(draftIdx, "time") ? " rcn-text-input--error" : ""}`}
                  value={draft.time || ""}
                  min={stampTimeMin}
                  max={stampTimeMax}
                  disabled={disabled}
                  aria-invalid={fieldErr(draftIdx, "time") ? "true" : undefined}
                  onChange={e => {
                    const raw = e.target.value;
                    const stampDate = fixedDate && sheetAnchor
                      ? dmsCalendarDateForStamp(sheetAnchor, raw)
                      : entryDate;
                    if (fixedDate && stampDate !== draft.date) {
                      onChangeEntry(draftIdx, "date", stampDate);
                    }
                    const v = mmlClampStampTimeForSheetDate(
                      stampDate,
                      raw,
                      dobYmd,
                      tobHm,
                    );
                    const warn = mmlStampTimeErrorMessage(v || raw, stampDate, {
                      birth, dobYmd, tobHm, sheetAnchor: sheetAnchor || null,
                    });
                    onChangeEntry(draftIdx, "time", v);
                    onEntryStampError?.(blockKey, draftIdx, "time", warn || null);
                  }}
                />
                {fieldErr(draftIdx, "time") && (
                  <span className="rcn-field-error mml-stamp-field-error">{fieldErr(draftIdx, "time")}</span>
                )}
              </label>
            )}
          </div>
          {editIdx >= 0 ? (
            <button type="button" className="mml-add-btn" onClick={() => setEditId(null)}>
              <CheckCircle2 size={14} /> Done editing
            </button>
          ) : !disabled && allowNew && hasEntryData(draft) && (
            <button type="button" className="mml-add-btn"
              onClick={() => onAdd(blankFactory ? blankFactory() : freshEntry({}, fixedDate))}>
              <Plus size={14} /> {addLabel}
            </button>
          )}
        </div>
        <div className="rcn-grid-3">{children(draft, draftIdx)}</div>
        {editIdx >= 0 && (
          <p className="mml-correction-note">Changes save automatically. The old value is kept in the audit trail.</p>
        )}
      </div>
      )}

      <div className="mml-coverage-section">
        <h4 className="mml-history-title">Coverage ({historyDayLabel})</h4>
        <CoverageTimeline tableRows={tableRows} blockKey={blockKey} sheetDateYmd={sheetDateYmd || fixedDate} />
      </div>

      <div className="mml-history">
        <h4 className="mml-history-title">Readings on {historyDayLabel} ({tableRows.length})</h4>
        {timelines.length > 0 && (
          <ul className="mml-drug-timelines" aria-label="Dose over time, per drug">
            {timelines.map(t => (
              <li key={t.drug}>
                <strong>{t.drug}:</strong> {t.text} <span className="mml-drug-times">({t.times})</span>
                {!t.running && <span className="mml-drug-stopped">stopped</span>}
              </li>
            ))}
          </ul>
        )}
        {tableRows.length === 0 ? (
          <p className="mml-history-empty">No entries yet for this field on {historyDayLabel}.</p>
        ) : (
          <div className="mml-history-table-wrap">
            <table className="mml-history-table">
              <thead>
                <tr>
                  <th>Date</th>
                  {!hideStampTime && <th>Time</th>}
                  {fieldsMeta.map(f => <th key={f.key}>{f.label}</th>)}
                  {!disabled && <th className="mml-history-th-action" aria-hidden="true" />}
                </tr>
              </thead>
              <tbody>
                {tableRows.slice().reverse().map(({ entry, idx, isDraft }) => (
                  <tr
                    key={entry.id || idx}
                    className={[
                      isDraft ? "mml-history-row--draft" : "",
                      idx === editIdx ? "mml-history-row--editing" : "",
                      rowHasErr(idx) ? "mml-history-row--error" : "",
                    ].filter(Boolean).join(" ") || undefined}
                  >
                    <td>{entry.date ? formatDateToDDMMYYYY(entry.date) : "—"}</td>
                    {!hideStampTime && (
                      <td
                        className={fieldErr(idx, "time") ? "mml-history-cell--warn mml-history-time-cell" : "mml-history-time-cell"}
                        title={fieldErr(idx, "time") || undefined}
                      >
                        <span>{entry.time ? formatTimeAmPm(entry.time) : "—"}</span>
                        {fieldErr(idx, "time") && (
                          <span className="mml-history-time-error" role="alert">{fieldErr(idx, "time")}</span>
                        )}
                      </td>
                    )}
                    {fieldsMeta.map(f => {
                      const cellErr = fieldErr(idx, f.key);
                      return (
                        <td
                          key={f.key}
                          className={cellErr ? "mml-history-cell--warn" : undefined}
                          title={cellErr || undefined}
                        >
                          {formatCell(f, entry)}
                        </td>
                      );
                    })}
                    {!disabled && !isDraft && (
                      <td className="mml-history-td-action">
                       <div className="mml-history-actions">
                        {drugCfg && onStartDrugRow && allowNew && !entry.stopped
                          && drugsOf(entry, drugCfg).length === 1 && latestByDrug[drugsOf(entry, drugCfg)[0]] === idx && (
                          <>
                            <button type="button" className="mml-history-edit-btn" title="New reading: same drug, new dose"
                              onClick={() => { setEditId(null); onStartDrugRow({ [drugCfg.drug]: drugsOf(entry, drugCfg),
                                ...(drugCfg.unit ? { [drugCfg.unit]: entry[drugCfg.unit] || "" } : {}) }, false); }}>
                              Change dose
                            </button>
                            <button type="button" className="mml-history-edit-btn" title="Record that this drug was stopped now"
                              onClick={() => { setEditId(null); onStartDrugRow({ [drugCfg.drug]: drugsOf(entry, drugCfg), stopped: true }, true); }}>
                              Stop
                            </button>
                          </>
                        )}
                        {entry.id && (
                          <button type="button" className="mml-history-edit-btn"
                            title={idx === editIdx ? "Being edited above" : "Edit this reading"}
                            aria-pressed={idx === editIdx}
                            onClick={() => setEditId(idx === editIdx ? null : entry.id)}>
                            <Pencil size={13} /> Edit
                          </button>
                        )}
                        <button type="button" className="mml-history-remove-btn" title="Remove this reading"
                          aria-label="Remove this reading"
                          onClick={() => { if (idx === editIdx) setEditId(null); onRemove(idx); }}>
                          <Trash2 size={13} />
                        </button>
                       </div>
                      </td>
                    )}
                    {!disabled && isDraft && (
                      <td className="mml-history-td-action" aria-hidden="true" />
                    )}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

/* ── Level 1: heading tiles (CVS, Respiratory, Metabolic, ...) ── */
function SectionsGrid({ counts, onOpen }) {
  return (
    <div className="mml-sections-grid">
      {SECTION_KEYS.map(key => {
        const meta = SECTION_META[key];
        const Icon = meta.icon;
        const prog = counts.bySection[key] || { done: 0, total: 0 };
        const pct = prog.total ? Math.round((prog.done / prog.total) * 100) : 0;
        const complete = prog.total > 0 && prog.done >= prog.total;
        return (
          <button type="button" key={key}
            className={`mml-section-tile${complete ? " mml-section-tile--done" : ""}`}
            onClick={() => onOpen(key)}>
            <div className="mml-section-tile-icon"><Icon size={22} /></div>
            <div className="mml-section-tile-body">
              <span className="mml-subblock-code mml-section-tile-code">{meta.code}</span>
              <h3 className="mml-section-tile-title">{meta.title}</h3>
              <div className="rcn-card-prog-bar mml-section-tile-bar">
                <div className="rcn-card-prog-fill" style={{ width: `${pct}%` }} />
              </div>
              <span className="mml-section-tile-count">{prog.done}/{prog.total} filled</span>
            </div>
            {complete ? <CheckCircle2 size={18} className="mml-section-tile-check" /> : <ChevronRight size={18} className="mml-section-tile-arrow" />}
          </button>
        );
      })}
    </div>
  );
}

/* ── Level 2: field/variable list within a chosen heading ── */
function FieldsList({ sectionKey, counts, notRequired, onOpen, onBack }) {
  const meta = SECTION_META[sectionKey];
  const Icon = meta.icon;
  return (
    <div className="mml-fields-list">
      <button type="button" className="mml-back-btn" onClick={onBack}>
        <ArrowLeft size={14} /> All sections
      </button>
      <div className="mml-fields-list-title">
        <div className="mml-card-icon-wrap"><Icon size={18} /></div>
        <h2>{meta.code} {meta.title}</h2>
      </div>
      <p className="mml-fields-list-hint">Choose what you want to fill in right now.</p>
      <div className="mml-field-rows">
        {BLOCKS_BY_SECTION[sectionKey].map(blockKey => {
          const bMeta = BLOCK_META[blockKey];
          const prog = blockProgressForPicker(blockKey, counts);
          const complete = prog.total > 0 && prog.done >= prog.total;
          const allNotRequired = storedBlocks(blockKey).every(b => notRequired.includes(b));
          return (
            <button type="button" key={blockKey}
              className={`mml-field-row${complete ? " mml-field-row--done" : ""}`}
              onClick={() => onOpen(blockKey)}>
              <span className="mml-subblock-code">{bMeta.code}</span>
              <span className="mml-field-row-text">
                <span className="mml-field-row-label">{bMeta.label}</span>
                <span className="mml-field-row-desc">{bMeta.desc}</span>
              </span>
              <span className="mml-field-row-right">
                <span className="mml-quicknav-badge">{allNotRequired ? "Not required" : `${prog.done}/${prog.total}`}</span>
                <ChevronRight size={16} />
              </span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

/* ══════════════════════════════════════════════════════
   MAIN COMPONENT
══════════════════════════════════════════════════════ */

export default function MinimalMonitoringLog() {
  const params = useParams();
  const navigate = useNavigate();
  const { user } = useAuth();
  const enrollmentId = params.enrollmentId || localStorage.getItem("current_enrollment_id") || "";

  const [entries, setEntries] = useState(emptyEntries);
  const [sheetDate, setSheetDate] = useState("");
  const [stayEnd, setStayEnd] = useState(null);
  const [showEndForm, setShowEndForm] = useState(false);
  const [endForm, setEndForm] = useState({ outcome: "Died", date: toDateOnlyValue(new Date()), time: "" });
  const [endError, setEndError] = useState("");
  const [giFeedFrequencyHours, setGiFeedFrequencyHours] = useState(2);
  const [glucoseFrequencyHours, setGlucoseFrequencyHours] = useState(2);
  const [vitalsFrequencyHours, setVitalsFrequencyHours] = useState(2);
  const [openedVitalsSlots, setOpenedVitalsSlots] = useState({ bp: new Set(), temp: new Set() });
  const [weightFrequencyHours, setWeightFrequencyHours] = useState(24);
  const [notRequiredBlocks, setNotRequiredBlocks] = useState([]);
  const [patientInfo, setPatientInfo] = useState({ enrollmentId, motherName: "", babyUid: "", gestation: "" });
  const [dobYmd, setDobYmd] = useState("");
  const [tobHm, setTobHm] = useState("");
  // Sheet dates from the server (dms_sheets.py): open = new readings,
  // correction = edit / remove only, closed = view only (Helper day locked).
  const [sheetDates, setSheetDates] = useState(null);
  // Yesterday's last DMS weight, for the day-on-day weight change warning.
  const [prevDayWeightG, setPrevDayWeightG] = useState(null);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState("");
  const [errors, setErrors] = useState({});
  const [saveTick, setSaveTick] = useState(0);
  const hydratedRef = useRef(false);
  const autosaveTimer = useRef(null);
  // Tracks whether the user has made a real edit since the last successful
  // save — used so navigating away or an incidental background save does not
  // get treated as "the user changed something".
  const dirtyRef = useRef(false);
  const entriesRef = useRef(entries);
  // Row ids removed on this screen since the sheet was loaded — see
  // mergeServerOnlyEntries.
  const deletedIdsRef = useRef(new Set());
  // Readings merged in from the next calendar record. A correction is stored
  // on this sheet; those ids are then removed from the next record so the
  // old 8–9 AM copy cannot come back or stay in Helper 2.
  const nextSheetIdsRef = useRef(new Set());
  const sheetDateRef = useRef(sheetDate);
  entriesRef.current = entries;
  sheetDateRef.current = sheetDate;

  /* Drill-down navigation: sections → fields (within a section) → detail (a single field) */
  const [view, setView] = useState("sections"); // "sections" | "fields" | "detail"
  const [activeSection, setActiveSection] = useState(null);
  const [activeBlock, setActiveBlock] = useState(null);
  const [showTableView, setShowTableView] = useState(false);
  const [tableViewLoading, setTableViewLoading] = useState(false);
  const [tableViewAllDays, setTableViewAllDays] = useState([]);

  const openSection = (key) => { setActiveSection(key); setActiveBlock(null); setView("fields"); };
  const openBlock = (key) => {
    if (key === "resp_a_hourly") key = "resp_a";
    // Guarantee a blank "new reading" row is waiting at the end of this
    // field's array before showing it — if the last reading already has data
    // (e.g. it was filled in a previous visit today), start a fresh one so
    // the field always opens on a blank form with history below it.
    // Scheduled flowsheets (vitals, glucose, feeds, weight) are slot-based:
    // rows are added by tapping a slot, and an extra unscheduled blank row
    // showed up as a stray "— <time>" line every time the field was reopened
    // (found in live testing 2026-09-26). Only free-entry blocks get a draft.
    if (FLOWSHEET_BLOCKS.has(key)) {
      setActiveBlock(key);
      setView("detail");
      return;
    }
    setEntries(prev => {
      const list = prev[key] || [];
      const last = list[list.length - 1];
      if (last && hasEntryData(last)) {
        const base = emptyEntries()[key][0];
        const time = nowTime(new Date());
        const date = sheetDate ? dmsCalendarDateForStamp(sheetDate, time) : sheetDate;
        return {
          ...prev,
          [key]: [...list, { ...base, id: uid(), date, time }],
        };
      }
      return prev;
    });
    setActiveBlock(key);
    setView("detail");
  };
  const backToSections = () => { setView("sections"); setActiveSection(null); setActiveBlock(null); };
  const backToFields = () => { setView("fields"); setActiveBlock(null); };

  // End of stay (backend/stay_end.py): the sheet closes after the day of death or discharge.
  const stayClosed = !!stayEnd && !!sheetDate && sheetDate > stayEnd.date;
  const recordEndOfStay = async () => {
    setEndError("");
    try {
      const res = await api.post(`/enrollment/${enrollmentId}/end-of-stay`, endForm);
      setStayEnd({ date: res.data.date, died: res.data.outcome === "Died", time: res.data.time || "" });
      setShowEndForm(false);
      loadSheetDates();
      window.dispatchEvent(new Event("portal:death-recorded"));
    } catch (err) {
      const d = err?.response?.data?.detail;
      setEndError(typeof d === "string" ? d : "Could not save. Please try again.");
    }
  };
  const sheetInfo = (sheetDates || []).find(d => d.date === sheetDate) || null;
  const sheetMode = sheetInfo?.mode || "open";
  const allowNew = sheetMode === "open";
  const isEditable = !stayClosed && sheetMode !== "closed";
  /** Past / correction sheets: show every saved slot and reading (not only opened today). */
  const showAllSavedFlowsheet = !allowNew;
  // Day of life from date + time of birth (utils/dayOfLife.js), display only.
  const birth = useMemo(() => birthMoment(dobYmd, tobHm), [dobYmd, tobHm]);
  const dolSwitch = useMemo(() => dayOfLifeSwitchOn(birth, sheetDate), [birth, sheetDate]);
  const sheetDol = useMemo(() => {
    if (!birth || !sheetDate) return null;
    const from = dmsWindowStart(sheetDate, dobYmd, tobHm);
    const to = dmsWindowEnd(sheetDate, dobYmd, tobHm);
    if (!from || !to) {
      const cal = new Date(`${sheetDate}T00:00:00`);
      return dayOfLifeSpan(birth, cal, new Date(cal.getTime() + 86400000));
    }
    return dayOfLifeSpan(birth, from, to);
  }, [birth, sheetDate, dobYmd, tobHm]);
  const sheetWindowBanner = useMemo(
    () => (sheetDate ? describeDmsSheetWindowBanner(sheetDate, dobYmd, tobHm) : null),
    [sheetDate, dobYmd, tobHm],
  );
  const notRequiredNow = useMemo(
    () => activeNotRequired(entries, notRequiredBlocks),
    [entries, notRequiredBlocks],
  );
  const counts = useMemo(() => countProgress(entries, notRequiredNow), [entries, notRequiredNow]);
  const liveFieldWarnings = useMemo(
    () => ({
      ...buildRespBBloodGasWarnings(entries),
      ...buildDrugDoseWarnings(entries),
      ...buildMmlStampTimeWarnings(entries, { birth, dobYmd, tobHm, sheetDate }),
    }),
    [entries, birth, dobYmd, tobHm, sheetDate],
  );
  const entryBlockErrors = useMemo(() => {
    const merged = { ...errors, ...liveFieldWarnings };
    Object.keys(merged).forEach((key) => {
      if (!key.endsWith(".time") && !key.endsWith(".time_range")) return;
      if (liveFieldWarnings[key]) return;
      if (String(errors[key] || "").includes("outside this sheet")) delete merged[key];
    });
    return merged;
  }, [liveFieldWarnings, errors]);
  const drugErrors = entryBlockErrors;

  const setEntryStampError = useCallback((block, idx, key, msg) => {
    const id = `${block}.${idx}.${key}`;
    setErrors(prev => {
      if (!msg) {
        if (!(id in prev)) return prev;
        const next = { ...prev };
        delete next[id];
        return next;
      }
      return { ...prev, [id]: msg };
    });
  }, []);

  const setEntryField = (block, idx, key, value) => {
    setEntries(prev => {
      const list = [...(prev[block] || [])];
      let row = { ...list[idx], [key]: value };
      if (block === "resp_c") row = applyRespCEpisodeConstraints(row);
      if (sheetDate && key !== "date") {
        row = alignEntryDateToSheet(row, sheetDate, dobYmd, tobHm);
      }
      list[idx] = row;
      return { ...prev, [block]: list };
    });
    setErrors(prev => ({ ...prev, [`${block}.${idx}.${key}`]: null }));
    setSaveTick((t) => t + 1);
    dirtyRef.current = true;
  };

  // Adding a blank row changes nothing the server stores (blank rows are
  // never persisted), so it must not trigger an autosave — that save fired
  // before the nurse had typed anything.
  const addEntry = (block, blank) => {
    setEntries(prev => ({ ...prev, [block]: [...(prev[block] || []), blank] }));
  };

  /** Change dose / Stop (PI 2026-11-06): a new reading of the same drug, now.
   *  Replaces a still-blank draft. A stop is complete as it is, so it saves. */
  const startDrugRow = (block, fields, save) => {
    setEntries(prev => {
      const list = [...(prev[block] || [])];
      const row = freshEntry(fields, sheetDate);
      if (list.length && !hasEntryData(list[list.length - 1])) list[list.length - 1] = row;
      else list.push(row);
      return { ...prev, [block]: list };
    });
    if (save) {
      setSaveTick((t) => t + 1);
      dirtyRef.current = true;
    }
  };

  const stoppedItem = (block, e, i, n) => (
    <Item n={n} label="Stopped at this time">
      <label className="mml-stopped-check">
        <input type="checkbox" checked={e.stopped === true} disabled={!isEditable}
          onChange={ev => setEntryField(block, i, "stopped", ev.target.checked ? true : undefined)} />
        Drug stopped (no dose needed)
      </label>
    </Item>
  );

  const removeEntry = (block, idx) => {
    setEntries(prev => {
      const list = [...(prev[block] || [])];
      if (list.length <= 1) return prev;
      if (list[idx]?.id) deletedIdsRef.current.add(list[idx].id);
      list.splice(idx, 1);
      return { ...prev, [block]: list };
    });
    setSaveTick((t) => t + 1);
    dirtyRef.current = true;
  };

  /* ── Scheduled-flowsheet mutation (gi_a, met_a, cv_a) — keyed by id, not
     index, since a flowsheet's row order is slot-computed (slot-sorted +
     placeholders), not raw array order. */
  const setFlowsheetEntryField = (block, id, key, value) => {
    setEntries(prev => ({
      ...prev,
      [block]: (prev[block] || []).map(e => {
        if (e.id !== id) return e;
        // gi_a-only: clearing to NPO also clears the now-hidden milk-type/
        // volume fields, so a stale value can't silently resurface if the
        // nurse flips back to EF later.
        if (block === "gi_a" && key === "status" && value !== "EF") {
          return { ...e, status: value, milk_type: "", volume_ml: "" };
        }
        if (key === "time" && sheetDate && value) {
          const date = dmsCalendarDateForStamp(sheetDate, value);
          return { ...e, time: value, date: date || e.date };
        }
        return { ...e, [key]: value };
      }),
    }));
    setErrors(prev => ({ ...prev, [`${block}.${id}.${key}`]: null }));
    setSaveTick(t => t + 1);
    dirtyRef.current = true;
  };

  const addFlowsheetEntry = (block, slotTime, extraFields = {}) => {
    setEntries(prev => {
      const list = prev[block] || [];
      if (list.some(e => (e.slot_time || "") === slotTime)) return prev;
      return {
        ...prev,
        [block]: [
          ...list,
          freshEntry(
            { slot_time: slotTime, time: slotTime, ...extraFields },
            dmsSlotCalendarDate(sheetDate, slotTime),
          ),
        ],
      };
    });
    // No autosave for a blank row — see addEntry.
  };

  const removeFlowsheetEntry = (block, id) => {
    deletedIdsRef.current.add(id);
    setEntries(prev => ({ ...prev, [block]: (prev[block] || []).filter(e => e.id !== id) }));
    setSaveTick(t => t + 1);
    dirtyRef.current = true;
  };

  const openVitalsSlot = (view, slot) => {
    setOpenedVitalsSlots(prev => {
      const next = new Set(prev[view]);
      next.add(slot);
      return { ...prev, [view]: next };
    });
  };

  const addVitalsSlot = (view, slot) => {
    addFlowsheetEntry("cv_a", slot, { ...CV_A_BLANK });
    openVitalsSlot(view, slot);
  };

  /** 5.1.A / 5.1.B share cv_a rows: clearing one view must not wipe the other. */
  const removeVitalsView = (id, keys, view) => {
    let slotToClose = "";
    setEntries(prev => {
      const list = prev.cv_a || [];
      const next = [];
      list.forEach(e => {
        if (e.id !== id) {
          next.push(e);
          return;
        }
        slotToClose = e.slot_time || "";
        const cleared = { ...e };
        keys.forEach(k => { cleared[k] = ""; });
        if (hasEntryData(cleared)) next.push(cleared);
        else if (e.id) deletedIdsRef.current.add(e.id);
      });
      return { ...prev, cv_a: next };
    });
    if (slotToClose) {
      setOpenedVitalsSlots(prevOpen => {
        const n = new Set(prevOpen[view]);
        n.delete(slotToClose);
        return { ...prevOpen, [view]: n };
      });
    }
    setSaveTick(t => t + 1);
    dirtyRef.current = true;
  };

  const toggleNotRequired = (blockKey) => {
    const blocks = storedBlocks(blockKey).filter(b => !blockHasData(entriesRef.current, b));
    if (!blocks.length) return;
    setNotRequiredBlocks(prev => {
      const on = blocks.every(b => prev.includes(b));
      return on ? prev.filter(b => !blocks.includes(b)) : [...new Set([...prev, ...blocks])];
    });
    setSaveTick(t => t + 1);
    dirtyRef.current = true;
  };

  const changeGiFrequency = (hours) => {
    setGiFeedFrequencyHours(hours);
    setSaveTick(t => t + 1);
    dirtyRef.current = true;
  };

  const changeGlucoseFrequency = (hours) => {
    setGlucoseFrequencyHours(hours);
    setSaveTick(t => t + 1);
    dirtyRef.current = true;
  };

  const changeVitalsFrequency = (hours) => {
    setVitalsFrequencyHours(hours);
    setSaveTick(t => t + 1);
    dirtyRef.current = true;
  };

  const changeWeightFrequency = (hours) => {
    setWeightFrequencyHours(hours);
    setSaveTick(t => t + 1);
    dirtyRef.current = true;
  };

  useEffect(() => {
    if (!enrollmentId) return;
    const loadPatient = async () => {
      try {
        const birth = await api.get(`/birth-resuscitation/${enrollmentId}`);
        const b = birth?.data || {};
        setDobYmd(b.date_of_birth ? String(b.date_of_birth).slice(0, 10) : "");
        setTobHm(normalizeClockTimeHm(b.time_of_birth));
        setStayEnd(b.discharge_date
          ? { date: String(b.discharge_date).slice(0, 10), died: !!b.died, time: b.death_time || "" } : null);
        setPatientInfo(prev => ({
          ...prev, enrollmentId,
          babyUid: b.baby_uid || "",
          gestation: formatGestation(b.gestation_weeks, b.gestation_days),
        }));
      } catch (_) {}
      try {
        const pii = await api.get(`/pii/enrollment/${enrollmentId}`);
        const p = pii?.data || {};
        setPatientInfo(prev => ({
          ...prev,
          motherName: `${p.mother_first_name || ""} ${p.mother_surname || ""}`.trim(),
        }));
      } catch (_) {}
    };
    loadPatient();
  }, [enrollmentId]);

  useEffect(() => {
    let cancelled = false;
    setPrevDayWeightG(null);
    if (!enrollmentId || !sheetDate) return undefined;
    const d = new Date(`${sheetDate}T00:00:00`);
    d.setDate(d.getDate() - 1);
    const yesterday = toDateOnlyValue(d);
    api.get(`/minimal-monitoring/${enrollmentId}/latest-weight-kg/${yesterday}`)
      .then(res => {
        const kg = res?.data?.weight_kg;
        // Same rule as the old Helper 2 check: compare with yesterday only.
        if (!cancelled && res?.data?.date === yesterday && typeof kg === "number") {
          setPrevDayWeightG(Math.round(kg * 1000));
        }
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, [enrollmentId, sheetDate]);

  const loadSheetDates = async () => {
    let list = null;
    try {
      const res = await api.get(`/minimal-monitoring/${enrollmentId}/sheet-dates`);
      list = res?.data?.dates;
    } catch (_) {}
    if (!Array.isArray(list) || !list.length) {
      list = mmlDropdownDateOptions().reverse().map(o => ({ date: o.value, mode: "open", reason: null }));
    }
    setSheetDates(list);
    return list;
  };
  const sheetDateOptions = (sheetDates || []).map(d => ({
    value: d.date,
    label: `${formatDateToDDMMYYYY(d.date)}${d.mode === "correction" ? " · corrections only" : d.mode === "closed" ? " · view only" : ""}`,
  }));

  const loadSheetForDate = async (ymd) => {
    if (!enrollmentId || !ymd) return;
    setLoading(true);
    setErrors({});
    hydratedRef.current = false;
    setSaveTick(0);
    deletedIdsRef.current = new Set();
    try {
      const nextYmd = toDateOnlyValue(new Date(new Date(`${ymd}T12:00:00`).getTime() + 86400000));
      const [res, resNext] = await Promise.all([
        api.get(`/minimal-monitoring/${enrollmentId}/on/${ymd}`),
        api.get(`/minimal-monitoring/${enrollmentId}/on/${nextYmd}`).catch(() => ({ data: null })),
      ]);
      const data = res?.data || {};
      const recordDate = data.record_date || ymd;
      setSheetDate(recordDate);
      const hydratedRaw = hydrateEntries(data);
      const hydratedNext = resNext?.data ? hydrateEntries(resNext.data) : {};
      nextSheetIdsRef.current = new Set(
        idsInSheetWindow(recordDate, hydratedNext, nextYmd, dobYmd, tobHm),
      );
      const hydrated = ensureTrailingDraftRows(
        mergeHydratedEntries(
          recordDate,
          hydratedRaw,
          hydratedNext,
          nextYmd,
          dobYmd,
          tobHm,
        ),
        recordDate,
      );
      setEntries(hydrated);
      setOpenedVitalsSlots(deriveOpenedVitalsSlots(hydrated.cv_a));
      setGiFeedFrequencyHours(data.gi_feed_frequency_hours || 2);
      setGlucoseFrequencyHours(data.glucose_frequency_hours || 2);
      setVitalsFrequencyHours(data.vitals_frequency_hours || 2);
      setWeightFrequencyHours(data.weight_frequency_hours || 24);
      setNotRequiredBlocks(Array.isArray(data.not_required_blocks) ? data.not_required_blocks : []);
      rememberMmlSheetDate(enrollmentId, recordDate);
      dirtyRef.current = false;
    } catch (_) {
      setSheetDate(ymd);
      setEntries(emptyEntries());
      setGiFeedFrequencyHours(2);
      setGlucoseFrequencyHours(2);
      setVitalsFrequencyHours(2);
      setOpenedVitalsSlots({ bp: new Set(), temp: new Set() });
      setWeightFrequencyHours(24);
      setNotRequiredBlocks([]);
      setMessage("Could not load sheet for this date. Please try again.");
    } finally {
      setLoading(false);
      requestAnimationFrame(() => { hydratedRef.current = true; });
    }
  };

  const loadMmlTableView = async () => {
    setShowTableView(true);
    setTableViewLoading(true);
    try {
      let dates = sheetDates;
      if (!dates?.length) dates = await loadSheetDates();
      const modeMap = Object.fromEntries((dates || []).map(d => [d.date, d.mode || "open"]));
      const ymds = (dates || []).map(d => d.date).filter(Boolean);
      // A sheet runs 08:00 -> 08:00, so its readings sit on two calendar-date
      // records: fetch the day after the last sheet too (PI 2026-12-01).
      const lastYmd = [...ymds].sort().pop();
      const fetchYmds = lastYmd ? [...new Set([...ymds, addDaysYmd(lastYmd, 1)])] : ymds;
      const results = await Promise.all(
        fetchYmds.map(date =>
          api.get(`/minimal-monitoring/${enrollmentId}/on/${date}`)
            .then(res => ({ date, data: res?.data }))
            .catch(() => ({ date, data: null })),
        ),
      );
      // Each column = one sheet: its readings from the two calendar-date
      // records, by clock time (the first sheet starts at birth). Before this
      // the 07:11 reading of a 07:00 birth showed under the next day's column.
      const byDate = Object.fromEntries(results.map(r => [r.date, r.data ? mmlEntriesFromSheet(r.data) : {}]));
      const allDays = ymds
        .map((date) => {
          const merged = mergeSheetEntriesForAnchor(
            date,
            { ...(byDate[date] || {}), recordDate: date },
            { ...(byDate[addDaysYmd(date, 1)] || {}), recordDate: addDaysYmd(date, 1) },
            dobYmd || null,
            tobHm || null,
          );
          const entries = Object.fromEntries(Object.entries(merged).filter(([, v]) => Array.isArray(v) && v.length));
          return {
            date,
            entries,
            mode: modeMap[date] || "open",
            hasData: Object.keys(entries).length > 0,
          };
        })
        .sort((a, b) => a.date.localeCompare(b.date));
      setTableViewAllDays(allDays);
    } catch (err) {
      console.error("DMS table view load failed:", err);
      setTableViewAllDays([]);
    } finally {
      setTableViewLoading(false);
    }
  };

  const gotoSheetDateFromTable = (ymd) => {
    setShowTableView(false);
    if (ymd && ymd !== sheetDate) requestSheetDateChange(ymd);
  };

  const drillRowFromTable = async (ymd, row) => {
    const block = mmlTableDrillBlock(row);
    const section = block ? BLOCK_TO_SECTION[block] : null;
    if (!block || !section) return;
    setShowTableView(false);
    if (ymd && ymd !== sheetDate) await requestSheetDateChange(ymd);
    openSection(section);
    openBlock(block);
  };

  const requestSheetDateChange = async (nextYmd) => {
    if (!nextYmd || nextYmd === sheetDate) return;
    if (dirtyRef.current) {
      const ok = window.confirm(
        "You have unsaved changes on this date. Switch anyway? Unsaved edits will be lost.",
      );
      if (!ok) return;
    }
    setMessage("");
    rememberMmlSheetDate(enrollmentId, nextYmd);
    await loadSheetForDate(nextYmd);
  };

  useEffect(() => {
    if (!enrollmentId) return undefined;
    let cancelled = false;
    (async () => {
      const list = await loadSheetDates();
      if (cancelled) return;
      // Always open the current sheet (PI 2026-12-04): a sheet runs 08:00 ->
      // 07:59 next morning, so before 08:00 it is yesterday's date, from
      // 08:00 today's. A sheet opened earlier for a correction (remembered
      // in this tab) no longer greets the next visit; the date picker
      // still reaches the earlier sheets.
      const open = list.filter(d => d.mode === "open");
      const def = mmlDefaultSheetDate();
      const ymd = (list.find(d => d.date === def && d.mode !== "closed")
        || open[0] || list.find(d => d.mode !== "closed") || list[0])?.date || def;
      loadSheetForDate(ymd);
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enrollmentId]);

  const buildValidationErrors = () => {
    const next = {};
    const maxEntryDate = toDateOnlyValue(new Date());
    (entries.resp_a || []).forEach((e, i) => {
      const isOpenDraft = i === entries.resp_a.length - 1 && !hasEntryData(e);
      if (isOpenDraft) return;
      const modes = e.respiratory_modes || [];
      const mode = getMapCpapMode(modes);
      if (mode === "BOTH") {
        const cpapErr = validateMapCpap(e.max_map_cpap_secondary, "CPAP");
        if (cpapErr) next[`resp_a.${i}.max_map_cpap_secondary`] = cpapErr;
        const mapErr = validateMapCpap(e.max_map_cpap, "MAP");
        if (mapErr) next[`resp_a.${i}.max_map_cpap`] = mapErr;
      } else if (mode && mode !== "NA") {
        const err = validateMapCpap(e.max_map_cpap, mode);
        if (err) next[`resp_a.${i}.max_map_cpap`] = err;
      }
      if (e.max_fio2 !== "" && e.max_fio2 != null && (Number(e.max_fio2) < 21 || Number(e.max_fio2) > 100)) {
        next[`resp_a.${i}.max_fio2`] = "Enter 21 to 100";
      }
    });
    (entries.resp_a_hourly || []).filter(hasEntryData).forEach((e) => {
      const mode = getMapCpapMode(e.respiratory_modes || []);
      if (mode === "BOTH") {
        const cpapErr = validateMapCpap(e.max_map_cpap_secondary, "CPAP");
        if (cpapErr) next[`resp_a_hourly.${e.id}.max_map_cpap_secondary`] = cpapErr;
        const mapErr = validateMapCpap(e.max_map_cpap, "MAP");
        if (mapErr) next[`resp_a_hourly.${e.id}.max_map_cpap`] = mapErr;
      } else if (mode && mode !== "NA") {
        const mapErr = validateMapCpap(e.max_map_cpap, mode);
        if (mapErr) next[`resp_a_hourly.${e.id}.max_map_cpap`] = mapErr;
      }
      if (e.max_fio2 !== "" && e.max_fio2 != null
        && (Number(e.max_fio2) < 21 || Number(e.max_fio2) > 100)) {
        next[`resp_a_hourly.${e.id}.max_fio2`] = "Enter 21 to 100";
      }
    });
    (entries.resp_b || []).forEach((e, i) => {
      const isOpenDraft = i === entries.resp_b.length - 1 && !hasEntryData(e);
      if (isOpenDraft) return;
      const phErr = mmlValidatePh(e.ph);
      if (phErr) next[`resp_b.${i}.ph`] = phErr;
      const pao2Err = mmlValidateBloodGasMmHg(e.pao2, {
        min: 10, max: 600, label: "PaO₂",
      });
      if (pao2Err) next[`resp_b.${i}.pao2`] = pao2Err;
      const paco2Err = mmlValidateBloodGasMmHg(e.paco2, {
        min: 10, max: 150, label: "PaCO₂",
      });
      if (paco2Err) next[`resp_b.${i}.paco2`] = paco2Err;
    });
    (entries.resp_c || []).forEach((e, i) => {
      ["apnea_episodes", "desaturation_episodes", "severe_desaturation_episodes"].forEach(k => {
        if (e[k] !== "" && e[k] != null && (!Number.isInteger(Number(e[k])) || Number(e[k]) < 0)) {
          next[`resp_c.${i}.${k}`] = "Enter a non-negative whole number";
        }
      });
      const desat = e.desaturation_episodes;
      const severe = e.severe_desaturation_episodes;
      if (
        desat !== "" && desat != null && severe !== "" && severe != null
        && Number.isInteger(Number(desat)) && Number.isInteger(Number(severe))
        && Number(severe) > Number(desat)
      ) {
        next[`resp_c.${i}.severe_desaturation_episodes`] = SEVERE_DESAT_EXCEEDS_MSG;
      }
    });
    (entries.resp_d || []).forEach((e, i) => {
      if ((e.postnatal_steroids || []).includes("Other") && !e.steroid_other) {
        next[`resp_d.${i}.steroid_other`] = "Specify other steroid";
      }
    });
    (entries.heme_a || []).forEach((e, i) => {
      if (e.transfusion_count !== "" && e.transfusion_count != null
        && (!Number.isInteger(Number(e.transfusion_count)) || Number(e.transfusion_count) < 0)) {
        next[`heme_a.${i}.transfusion_count`] = "Enter a non-negative whole number";
      }
    });
    (entries.gi_a || []).filter(hasEntryData).forEach((e) => {
      if (e.status === "EF") {
        if (!ans(e.volume_ml)) next[`gi_a.${e.id}.volume_ml`] = "Enter feed volume";
        if (!ans(e.milk_type)) next[`gi_a.${e.id}.milk_type`] = "Select milk type";
      }
    });

    Object.assign(
      next,
      buildMmlStampTimeWarnings(entries, { birth, dobYmd, tobHm, sheetDate }),
    );

    return next;
  };

  const validate = () => {
    const next = buildValidationErrors();
    setErrors(next);
    return Object.keys(next).length === 0;
  };

  const buildPayload = (entriesSnapshot = entries) => ({
    enrollment_id: enrollmentId,
    ...flattenEntries(entriesSnapshot),
    record_date: sheetDate,
    gi_feed_frequency_hours: giFeedFrequencyHours,
    glucose_frequency_hours: glucoseFrequencyHours,
    vitals_frequency_hours: vitalsFrequencyHours,
    weight_frequency_hours: weightFrequencyHours,
    not_required_blocks: activeNotRequired(entriesSnapshot, notRequiredBlocks),
    // Rows removed on this screen: the backend's union merge keeps any row a
    // save omits (it may be another nurse's), so deletions must be explicit.
    deleted_entry_ids: [...deletedIdsRef.current],
    saved_at: new Date().toISOString(),
    saved_by: user?.name || user?.username || "Site User",
  });

  const persist = async ({
    silent = false,
    runValidate = false,
    entriesSnapshot = null,
    commitDrafts = false,
  } = {}) => {
    const dateYmd = sheetDateRef.current;
    if (!enrollmentId || !dateYmd) return false;
    if (runValidate && !validate()) return false;
    let snapshot = entriesSnapshot ?? entriesRef.current;
    if (commitDrafts && dirtyRef.current) {
      snapshot = commitFilledDraftRows(snapshot, dateYmd);
    }
    const aligned = alignEntriesToSheet(snapshot, dateYmd, dobYmd, tobHm);
    if (aligned !== snapshot) {
      snapshot = aligned;
      entriesRef.current = snapshot;
      setEntries(snapshot);
    } else if (commitDrafts && dirtyRef.current) {
      entriesRef.current = snapshot;
      setEntries(snapshot);
    }
    const stampIssues = buildMmlStampTimeWarnings(snapshot, {
      birth,
      dobYmd,
      tobHm,
      sheetDate: dateYmd,
    });
    const stampNote = stampIssues[Object.keys(stampIssues)[0]] || "";
    if (stampNote) setErrors(prev => ({ ...prev, ...stampIssues }));
    // One reading with a bad time must not throw away the hour the nurse just
    // corrected. That reading is left as it is on the server.
    const { entries: toSave, heldIds } = omitRowsWithStampWarnings(snapshot, stampIssues);
    const savedIds = collectEntryIds(toSave);
    const deleteFromNext = [];
    nextSheetIdsRef.current.forEach((id) => {
      if (heldIds.has(id)) return;
      if (savedIds.has(id) || deletedIdsRef.current.has(id)) deleteFromNext.push(id);
    });
    setSaving(true);
    try {
      const res = await api.put(
        `/minimal-monitoring/${enrollmentId}/on/${dateYmd}`,
        buildPayload(toSave),
      );
      if (deleteFromNext.length) {
        const nextYmd = addDaysYmd(dateYmd, 1);
        try {
          await api.put(
            `/minimal-monitoring/${enrollmentId}/on/${nextYmd}`,
            {
              enrollment_id: enrollmentId,
              record_date: nextYmd,
              entries_json: "{}",
              deleted_entry_ids: deleteFromNext,
              saved_at: new Date().toISOString(),
              saved_by: user?.name || user?.username || "Site User",
              submission_status: "draft",
            },
          );
          deleteFromNext.forEach((id) => nextSheetIdsRef.current.delete(id));
        } catch (_) {
          // The correction is already on this sheet. Helper 2 reads that copy.
        }
      }
      const savedDate = res?.data?.record_date || dateYmd;
      setSheetDate(savedDate);
      sheetDateRef.current = savedDate;
      rememberMmlSheetDate(enrollmentId, savedDate);
      // Edits made while this save was in flight are still unsaved.
      if (entriesRef.current === snapshot) dirtyRef.current = false;
      if (res?.data) {
        const sentIds = new Set(
          Object.values(snapshot || {}).flat().map(e => e?.id).filter(Boolean),
        );
        deletedIdsRef.current.forEach(id => sentIds.add(id));
        const serverEntries = hydrateEntries(res.data);
        setEntries(prev => mergeServerOnlyEntries(prev, serverEntries, sentIds));
      }
      // No green tick for the DMS (PI decision 2026-09-26): it's a scratchpad
      // with nothing mandatory. The sidebar shows a "Today: logged / not yet
      // logged" note instead, refreshed by the portal-mml-saved event below.
      if (!silent || stampNote) {
        const saved = `Sheet saved (${formatDateToDDMMYYYY(sheetDate)}).`;
        setMessage(stampNote
          ? `${saved} ${stampNote}`
          : (allowNew
            ? `${saved} This reading stays on the form — use Log another reading to start a new one.`
            : saved));
        setTimeout(() => setMessage(""), stampNote ? 7000 : 5000);
      }
      markMmlRespDirtyForHelper(enrollmentId, savedDate);
      window.dispatchEvent(
        new CustomEvent("portal-mml-saved", {
          detail: { enrollmentId, sheetDate: savedDate },
        }),
      );
      return true;
    } catch (err) {
      setMessage(err?.response?.data?.detail || "Error saving. Please try again.");
      return false;
    } finally {
      setSaving(false);
    }
  };

  // Save validates the whole sheet, but only problems in the block the nurse
  // is working in may block it. Before 2026-09-26 an unfinished feed row in
  // 5.4.A blocked Save in Cardiovascular with "Enter feed volume — check
  // highlighted fields in this block" though nothing in that block was wrong
  // (PI-reported). Problems elsewhere now save anyway and name their block.
  const blockNameOf = (errorKey) => {
    const meta = BLOCK_META[String(errorKey).split(".")[0]];
    return meta ? `${meta.code} ${meta.label}` : "another section";
  };

  const handleSave = async () => {
    const next = buildValidationErrors();
    setErrors(next);
    const isSoftRange = (k) => /double-check/i.test(String(next[k] || ""));
    const hardKeys = Object.keys(next).filter(k => !isSoftRange(k));
    const here = hardKeys.filter(k => activeBlock && k.startsWith(`${activeBlock}.`));
    const blocking = activeBlock ? here : hardKeys;
    if (blocking.length > 0) {
      const detail = next[blocking[0]];
      setMessage(detail
        ? `${detail} — check the highlighted fields in ${blockNameOf(blocking[0])}`
        : "Fix the highlighted fields before saving");
      setTimeout(() => setMessage(""), 5000);
      return;
    }
    const committed = commitFilledDraftRows(entries, sheetDate);
    setEntries(committed);
    const ok = await persist({ silent: false, runValidate: false, entriesSnapshot: committed });
    const elsewhere = hardKeys;
    if (ok && elsewhere.length > 0) {
      setMessage(`Sheet saved. Still to finish in ${blockNameOf(elsewhere[0])}: ${next[elsewhere[0]]}`);
      setTimeout(() => setMessage(""), 6000);
    }
  };

  const flushPersist = (opts = {}) =>
    persist({ silent: true, runValidate: false, commitDrafts: true, ...opts });

  const handlePrevious = async () => {
    try {
      if (dirtyRef.current) await flushPersist();
    } catch (err) {
      console.error("Save before back failed:", err);
    }
    navigate(`/metab-renal-vasc-eye-log/${enrollmentId}`);
  };

  useRegisterActiveFormSession(
    () => dirtyRef.current,
    () => (dirtyRef.current ? flushPersist() : Promise.resolve()),
  );

  /* Debounced autosave (~1.5s) after hydrate */
  useEffect(() => {
    if (!hydratedRef.current || !enrollmentId || saveTick === 0) return;
    if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    autosaveTimer.current = setTimeout(async () => {
      const ok = await persist({
        silent: true,
        runValidate: false,
        entriesSnapshot: entriesRef.current,
      });
      if (ok) {
        setMessage(`Sheet saved (${formatDateToDDMMYYYY(sheetDate)})`);
        setTimeout(() => setMessage(""), 2500);
      }
    }, 1500);
    return () => {
      if (autosaveTimer.current) clearTimeout(autosaveTimer.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [saveTick, enrollmentId]);

  const err = (block, idx, key) =>
    errors[`${block}.${idx}.${key}`] || liveFieldWarnings[`${block}.${idx}.${key}`];

  /** Renders the fields (Item/Num/PillSingle/etc.) for a single lettered
   *  block — this is what shows up once the user drills into one variable,
   *  e.g. Metabolic → Electrolyte abnormality. */
  const renderBlockBody = (blockKey) => {
    switch (blockKey) {
      case "cv_a":
        return (
          <ScheduledFlowsheet
            blockKey="cv_a"
            columns={CV_A_BP_COLUMNS}
            entries={entries.cv_a}
            frequencyHours={vitalsFrequencyHours}
            onChangeFrequency={changeVitalsFrequency}
            onChangeField={(id, k, v) => setFlowsheetEntryField("cv_a", id, k, v)}
            onAdd={slot => addVitalsSlot("bp", slot)}
            onRemove={id => removeVitalsView(id, CV_A_BP_KEYS, "bp")}
            disabled={!isEditable}
            sheetDate={sheetDate}
            allowAdd={allowNew}
            dolSwitch={dolSwitch}
            errors={errors}
            minTimeHm={mmlMinAllowedTimeForSheetDate(sheetDate, dobYmd, tobHm)}
            dobYmd={dobYmd}
            tobHm={tobHm}
            openedSlots={openedVitalsSlots.bp}
            showAllSavedRows={showAllSavedFlowsheet}
          />
        );
      case "cv_a_temp":
        return (
          <ScheduledFlowsheet
            blockKey="cv_a"
            columns={CV_A_TEMP_COLUMNS}
            entries={entries.cv_a}
            frequencyHours={vitalsFrequencyHours}
            onChangeFrequency={changeVitalsFrequency}
            onChangeField={(id, k, v) => setFlowsheetEntryField("cv_a", id, k, v)}
            onAdd={slot => addVitalsSlot("temp", slot)}
            onRemove={id => removeVitalsView(id, CV_A_TEMP_KEYS, "temp")}
            disabled={!isEditable}
            sheetDate={sheetDate}
            allowAdd={allowNew}
            dolSwitch={dolSwitch}
            errors={errors}
            minTimeHm={mmlMinAllowedTimeForSheetDate(sheetDate, dobYmd, tobHm)}
            dobYmd={dobYmd}
            tobHm={tobHm}
            openedSlots={openedVitalsSlots.temp}
            showAllSavedRows={showAllSavedFlowsheet}
          />
        );
      case "cv_b":
        return (
          <EntryBlock allowNew={allowNew} fixedDate={sheetDate || ""} sheetDateYmd={sheetDate} dobYmd={dobYmd} tobHm={tobHm} birth={birth} onEntryStampError={setEntryStampError} blockKey="cv_b" code="5.1.C" entries={entries.cv_b} disabled={!isEditable}
            errors={entryBlockErrors}
            onChangeEntry={(i, k, v) => setEntryField("cv_b", i, k, v)}
            onAdd={blank => addEntry("cv_b", blank)} onRemove={i => removeEntry("cv_b", i)}
            blankFactory={() => freshEntry({ fluid_bolus_given: "" }, sheetDate)}>
            {(e, i) => (
              <Item n={1} label="Fluid Bolus given">
                <Num
                  value={e.fluid_bolus_given}
                  onChange={v => setEntryField("cv_b", i, "fluid_bolus_given", v)}
                  disabled={!isEditable}
                  placeholder="e.g. 10"
                />
              </Item>
            )}
          </EntryBlock>
        );
      case "cv_c":
        return (
          <EntryBlock allowNew={allowNew} addLabel="Add" drugCfg={DRUG_BLOCKS.cv_c}
            onStartDrugRow={(fields, save) => startDrugRow("cv_c", fields, save)}
            fixedDate={sheetDate || ""} dobYmd={dobYmd} tobHm={tobHm} blockKey="cv_c" code="5.1.D" entries={entries.cv_c} disabled={!isEditable}
            errors={entryBlockErrors}
            birth={birth}
            onEntryStampError={setEntryStampError}
            onChangeEntry={(i, k, v) => setEntryField("cv_c", i, k, v)}
            onAdd={blank => addEntry("cv_c", blank)} onRemove={i => removeEntry("cv_c", i)}
            blankFactory={() => freshEntry({ vasoactive_drugs: [], vasoactive_dose: "", vasoactive_unit: "" }, sheetDate)}>
            {(e, i) => (
              <>
                <Item n={1} label="Vasoactive given">
                  <PillSingle options={["Dopamine", "Dobutamine", "Epinephrine", "Milrinone", "Vasopressin", "Norepinephrine"]}
                    value={listFirst(e.vasoactive_drugs)}
                    onChange={v => setEntryField("cv_c", i, "vasoactive_drugs", asSingleList(v))}
                    disabled={!isEditable} />
                </Item>
                <Item n={2} label="Dose administered" error={!e.stopped && err("cv_c", i, "vasoactive_dose")}>
                  <Txt value={e.vasoactive_dose} onChange={v => setEntryField("cv_c", i, "vasoactive_dose", v)}
                    disabled={!isEditable || e.stopped === true} />
                </Item>
                <Item n={3} label="Unit">
                  <PillSingle options={["mg/kg/min", "mcg/kg/min", "U/kg/min"]} value={e.vasoactive_unit}
                    onChange={v => setEntryField("cv_c", i, "vasoactive_unit", v)} disabled={!isEditable} />
                </Item>
                {stoppedItem("cv_c", e, i, 4)}
              </>
            )}
          </EntryBlock>
        );
      case "cv_d":
        return (
          <EntryBlock allowNew={allowNew} addLabel="Add" drugCfg={DRUG_BLOCKS.cv_d}
            onStartDrugRow={(fields, save) => startDrugRow("cv_d", fields, save)}
            fixedDate={sheetDate || ""} dobYmd={dobYmd} tobHm={tobHm} blockKey="cv_d" code="5.1.E" entries={entries.cv_d} disabled={!isEditable}
            errors={entryBlockErrors}
            birth={birth}
            onEntryStampError={setEntryStampError}
            onChangeEntry={(i, k, v) => setEntryField("cv_d", i, k, v)}
            onAdd={blank => addEntry("cv_d", blank)} onRemove={i => removeEntry("cv_d", i)}
            blankFactory={() => freshEntry({ pda_agent: [], pda_dose: "" }, sheetDate)}>
            {(e, i) => (
              <>
                <Item n={1} label="Agent for Medical Rx of PDA">
                  <PillSingle options={["Indo", "Ibu", "PCM"]}
                    labels={{ Indo: "Indomethacin", Ibu: "Ibuprofen", PCM: "Paracetamol" }}
                    value={listFirst(e.pda_agent)}
                    onChange={v => setEntryField("cv_d", i, "pda_agent", asSingleList(v))}
                    disabled={!isEditable} />
                </Item>
                <Item n={2} label="Dose administered" error={!e.stopped && err("cv_d", i, "pda_dose")}>
                  <Num value={e.pda_dose} onChange={v => setEntryField("cv_d", i, "pda_dose", v)}
                    disabled={!isEditable || e.stopped === true} unit="mg/kg" />
                </Item>
                {stoppedItem("cv_d", e, i, 3)}
              </>
            )}
          </EntryBlock>
        );
      case "resp_a":
      case "resp_a_hourly":
        return (
          <RespiratorySupportFlowsheet
            entries={entries.resp_a_hourly}
            onChangeField={(id, k, v) => setFlowsheetEntryField("resp_a_hourly", id, k, v)}
            onAdd={(slot, extra) => addFlowsheetEntry("resp_a_hourly", slot, {
              respiratory_modes: [],
              max_map_cpap: "",
              max_map_cpap_secondary: "",
              max_fio2: "",
              ...(extra || {}),
            })}
            onRemove={id => removeFlowsheetEntry("resp_a_hourly", id)}
            disabled={!isEditable}
            sheetDate={sheetDate}
            errors={entryBlockErrors}
            allowAdd={allowNew}
            dolSwitch={dolSwitch}
            minTimeHm={mmlMinAllowedTimeForSheetDate(sheetDate, dobYmd, tobHm)}
            dobYmd={dobYmd}
            tobHm={tobHm}
            showAllSavedRows={showAllSavedFlowsheet}
          />
        );
      case "resp_b":
        return (
          <EntryBlock allowNew={allowNew} fixedDate={sheetDate || ""} sheetDateYmd={sheetDate} dobYmd={dobYmd} tobHm={tobHm} birth={birth} onEntryStampError={setEntryStampError} blockKey="resp_b" code="5.2.B" entries={entries.resp_b} disabled={!isEditable}
            errors={entryBlockErrors}
            onChangeEntry={(i, k, v) => setEntryField("resp_b", i, k, v)}
            onAdd={blank => addEntry("resp_b", blank)} onRemove={i => removeEntry("resp_b", i)}
            blankFactory={() => freshEntry({ ph: "", pao2: "", paco2: "" }, sheetDate)}>
            {(e, i) => (
              <>
                <Item n={1} label="pH" hint="Usually 6.8–7.6" error={err("resp_b", i, "ph")}>
                  <Num value={e.ph} range="dms_ph" onChange={v => setEntryField("resp_b", i, "ph", v)}
                    disabled={!isEditable} step="0.01" error={err("resp_b", i, "ph")} />
                </Item>
                <Item n={2} label="PaO₂" hint="Usually 25–200 mmHg" error={err("resp_b", i, "pao2")}>
                  <Num value={e.pao2} range="dms_pao2" onChange={v => setEntryField("resp_b", i, "pao2", v)}
                    disabled={!isEditable} unit="mm Hg" error={err("resp_b", i, "pao2")} />
                </Item>
                <Item n={3} label="PaCO₂" hint="Usually 20–100 mmHg" error={err("resp_b", i, "paco2")}>
                  <Num value={e.paco2} range="dms_paco2" onChange={v => setEntryField("resp_b", i, "paco2", v)}
                    disabled={!isEditable} unit="mm Hg" error={err("resp_b", i, "paco2")} />
                </Item>
              </>
            )}
          </EntryBlock>
        );
      case "resp_c":
        return (
          <EntryBlock allowNew={allowNew} fixedDate={sheetDate || ""} sheetDateYmd={sheetDate} dobYmd={dobYmd} tobHm={tobHm} birth={birth} onEntryStampError={setEntryStampError} blockKey="resp_c" code="5.2.C" entries={entries.resp_c} disabled={!isEditable}
            errors={entryBlockErrors}
            onChangeEntry={(i, k, v) => setEntryField("resp_c", i, k, v)}
            onAdd={blank => addEntry("resp_c", blank)} onRemove={i => removeEntry("resp_c", i)}
            blankFactory={() => freshEntry({ apnea_episodes: "", desaturation_episodes: "", severe_desaturation_episodes: "" }, sheetDate)}>
            {(e, i) => (
              <>
                <Item n={1} label="Apnea episodes" hint="Whole number, 0 or more" error={err("resp_c", i, "apnea_episodes")}>
                  <Num value={e.apnea_episodes}
                    onChange={v => setEntryField("resp_c", i, "apnea_episodes", v)}
                    disabled={!isEditable} error={err("resp_c", i, "apnea_episodes")} />
                </Item>
                <Item n={2} label="Desaturation episodes" hint="Whole number, 0 or more" error={err("resp_c", i, "desaturation_episodes")}>
                  <Num value={e.desaturation_episodes}
                    onChange={v => setEntryField("resp_c", i, "desaturation_episodes", v)}
                    disabled={!isEditable} error={err("resp_c", i, "desaturation_episodes")} />
                </Item>
                <Item n={3} label="Sev. desaturation episodes" hint="Whole number, 0 or more — cannot exceed the desaturation episodes count above" error={err("resp_c", i, "severe_desaturation_episodes")}>
                  <Num value={e.severe_desaturation_episodes}
                    onChange={v => setEntryField("resp_c", i, "severe_desaturation_episodes", v)}
                    disabled={!isEditable} error={err("resp_c", i, "severe_desaturation_episodes")} />
                </Item>
              </>
            )}
          </EntryBlock>
        );
      case "resp_d":
        return (
          <EntryBlock allowNew={allowNew} addLabel="Add" drugCfg={DRUG_BLOCKS.resp_d}
            onStartDrugRow={(fields, save) => startDrugRow("resp_d", fields, save)}
            fixedDate={sheetDate || ""} dobYmd={dobYmd} tobHm={tobHm} birth={birth} onEntryStampError={setEntryStampError} blockKey="resp_d" code="5.2.D" entries={entries.resp_d} disabled={!isEditable}
            errors={entryBlockErrors}
            onChangeEntry={(i, k, v) => setEntryField("resp_d", i, k, v)}
            onAdd={blank => addEntry("resp_d", blank)} onRemove={i => removeEntry("resp_d", i)}
            blankFactory={() => freshEntry({ postnatal_steroids: [], steroid_dose: "", steroid_other: "" }, sheetDate)}>
            {(e, i) => (
              <>
                <Item n={1} label="Postnatal steroids">
                  <PillSingle options={["Hydrocortisone", "Dexamethasone", "Budesonide", "Other"]}
                    value={listFirst(e.postnatal_steroids)}
                    onChange={v => {
                      setEntryField("resp_d", i, "postnatal_steroids", asSingleList(v));
                      if (v !== "Other") setEntryField("resp_d", i, "steroid_other", "");
                    }}
                    disabled={!isEditable} />
                </Item>
                <Item n={2} label="Dose administered" error={!e.stopped && err("resp_d", i, "steroid_dose")}>
                  <Num value={e.steroid_dose} onChange={v => setEntryField("resp_d", i, "steroid_dose", v)}
                    disabled={!isEditable || e.stopped === true} unit="mg/kg" />
                </Item>
                {stoppedItem("resp_d", e, i, 4)}
                {listFirst(e.postnatal_steroids) === "Other" && (
                  <Item n={3} label="If Other, specify" hint="Required when 'Other' is selected above" error={err("resp_d", i, "steroid_other")}>
                    <Txt value={e.steroid_other}
                      onChange={v => setEntryField("resp_d", i, "steroid_other", v)}
                      disabled={!isEditable} error={err("resp_d", i, "steroid_other")}
                      placeholder="Other steroid name" />
                  </Item>
                )}
              </>
            )}
          </EntryBlock>
        );
      case "met_a":
        return (
          <ScheduledFlowsheet
            blockKey="met_a"
            columns={MET_A_COLUMNS}
            entries={entries.met_a}
            frequencyHours={glucoseFrequencyHours}
            onChangeFrequency={changeGlucoseFrequency}
            onChangeField={(id, k, v) => setFlowsheetEntryField("met_a", id, k, v)}
            onAdd={slot => addFlowsheetEntry("met_a", slot, { glucose: "" })}
            onRemove={id => removeFlowsheetEntry("met_a", id)}
            disabled={!isEditable}
            sheetDate={sheetDate}
            allowAdd={allowNew}
            dolSwitch={dolSwitch}
            errors={errors}
            minTimeHm={mmlMinAllowedTimeForSheetDate(sheetDate, dobYmd, tobHm)}
            dobYmd={dobYmd}
            tobHm={tobHm}
            showAllSavedRows={showAllSavedFlowsheet}
          />
        );
      case "met_b":
        return (
          <EntryBlock allowNew={allowNew} fixedDate={sheetDate || ""} sheetDateYmd={sheetDate} dobYmd={dobYmd} tobHm={tobHm} birth={birth} onEntryStampError={setEntryStampError} blockKey="met_b" code="5.3.B" entries={entries.met_b} disabled={!isEditable}
            errors={entryBlockErrors}
            onChangeEntry={(i, k, v) => setEntryField("met_b", i, k, v)}
            onAdd={blank => addEntry("met_b", blank)} onRemove={i => removeEntry("met_b", i)}
            blankFactory={() => freshEntry({ alp: "", total_calcium: "", phosphorus: "" }, sheetDate)}>
            {(e, i) => (
              <>
                <Item n={1} label="ALP">
                  <Num value={e.alp} onChange={v => setEntryField("met_b", i, "alp", v)}
                    disabled={!isEditable} unit="IU/L" />
                </Item>
                <Item n={2} label="Total Ca">
                  <Num value={e.total_calcium} onChange={v => setEntryField("met_b", i, "total_calcium", v)}
                    disabled={!isEditable} unit="mg/dL" />
                </Item>
                <Item n={3} label="Phosphorus P">
                  <Num value={e.phosphorus} onChange={v => setEntryField("met_b", i, "phosphorus", v)}
                    disabled={!isEditable} unit="mg/dL" />
                </Item>
              </>
            )}
          </EntryBlock>
        );
      case "gi_a":
        return (
          <GiFeedFlowsheet
            entries={entries.gi_a}
            frequencyHours={giFeedFrequencyHours}
            onChangeFrequency={changeGiFrequency}
            onChangeField={(id, k, v) => setFlowsheetEntryField("gi_a", id, k, v)}
            onAdd={slot => addFlowsheetEntry("gi_a", slot, { status: "", milk_type: "", volume_ml: "" })}
            onRemove={id => removeFlowsheetEntry("gi_a", id)}
            disabled={!isEditable}
            sheetDate={sheetDate}
            allowAdd={allowNew}
            dolSwitch={dolSwitch}
            errors={errors}
            minTimeHm={mmlMinAllowedTimeForSheetDate(sheetDate, dobYmd, tobHm)}
            dobYmd={dobYmd}
            tobHm={tobHm}
            showAllSavedRows={showAllSavedFlowsheet}
          />
        );
      case "gi_b":
        return (
          <EntryBlock allowNew={allowNew} fixedDate={sheetDate || ""} sheetDateYmd={sheetDate} dobYmd={dobYmd} tobHm={tobHm} birth={birth} onEntryStampError={setEntryStampError} blockKey="gi_b" code="5.4.B" entries={entries.gi_b} disabled={!isEditable}
            errors={entryBlockErrors}
            onChangeEntry={(i, k, v) => setEntryField("gi_b", i, k, v)}
            onAdd={blank => addEntry("gi_b", blank)} onRemove={i => removeEntry("gi_b", i)}
            blankFactory={() => freshEntry({ direct_bilirubin: "" }, sheetDate)}>
            {(e, i) => (
              <Item n={1} label="Direct Bilirubin">
                <Num value={e.direct_bilirubin}
                  onChange={v => setEntryField("gi_b", i, "direct_bilirubin", v)}
                  disabled={!isEditable} unit="mg/dL" />
              </Item>
            )}
          </EntryBlock>
        );
      case "neuro_combined":
        return (
          <>
            <EntryBlock
              allowNew={allowNew}
              fixedDate={sheetDate || ""}
              sheetDateYmd={sheetDate}
              dobYmd={dobYmd}
              tobHm={tobHm}
              birth={birth}
              onEntryStampError={setEntryStampError}
              blockKey="neuro_a"
              subsectionTitle="Ventriculomegaly"
              entries={entries.neuro_a}
              disabled={!isEditable}
              errors={entryBlockErrors}
              onChangeEntry={(i, k, v) => setEntryField("neuro_a", i, k, v)}
              onAdd={blank => addEntry("neuro_a", blank)}
              onRemove={i => removeEntry("neuro_a", i)}
              blankFactory={() => freshEntry({ ventriculomegaly_severity: "", vi: "", ahw: "" }, sheetDate)}
            >
              {(e, i) => (
                <>
                  <Item n={1} label="Severity of Ventriculomegaly">
                    <PillSingle options={["Mild", "Moderate", "Severe"]} value={e.ventriculomegaly_severity}
                      onChange={v => setEntryField("neuro_a", i, "ventriculomegaly_severity", v)}
                      disabled={!isEditable} />
                  </Item>
                  <Item n={2} label="VI">
                    <Num value={e.vi} onChange={v => setEntryField("neuro_a", i, "vi", v)}
                      disabled={!isEditable} unit="mm" />
                  </Item>
                  <Item n={3} label="AHW">
                    <Num value={e.ahw} onChange={v => setEntryField("neuro_a", i, "ahw", v)}
                      disabled={!isEditable} unit="mm" />
                  </Item>
                </>
              )}
            </EntryBlock>
            <EntryBlock
              allowNew={allowNew}
              fixedDate={sheetDate || ""}
              sheetDateYmd={sheetDate}
              dobYmd={dobYmd}
              tobHm={tobHm}
              birth={birth}
              onEntryStampError={setEntryStampError}
              blockKey="neuro_b"
              subsectionTitle="Doppler"
              entries={entries.neuro_b}
              disabled={!isEditable}
              errors={entryBlockErrors}
              onChangeEntry={(i, k, v) => setEntryField("neuro_b", i, k, v)}
              onAdd={blank => addEntry("neuro_b", blank)}
              onRemove={i => removeEntry("neuro_b", i)}
              blankFactory={() => freshEntry({ tod: "", aca_ri: "", mca_ri: "" }, sheetDate)}
            >
              {(e, i) => (
                <>
                  <Item n={1} label="TOD">
                    <Num value={e.tod} onChange={v => setEntryField("neuro_b", i, "tod", v)}
                      disabled={!isEditable} unit="mm" />
                  </Item>
                  <Item n={2} label="ACA RI">
                    <Num value={e.aca_ri} onChange={v => setEntryField("neuro_b", i, "aca_ri", v)}
                      disabled={!isEditable} step="0.01" />
                  </Item>
                  <Item n={3} label="MCA RI">
                    <Num value={e.mca_ri} onChange={v => setEntryField("neuro_b", i, "mca_ri", v)}
                      disabled={!isEditable} step="0.01" />
                  </Item>
                </>
              )}
            </EntryBlock>
          </>
        );
      case "heme_a":
        return (
          <EntryBlock allowNew={allowNew} addLabel="Add" fixedDate={sheetDate || ""} dobYmd={dobYmd} tobHm={tobHm} birth={birth} onEntryStampError={setEntryStampError} blockKey="heme_a" code="5.6.A" entries={entries.heme_a} disabled={!isEditable}
            errors={entryBlockErrors}
            onChangeEntry={(i, k, v) => setEntryField("heme_a", i, k, v)}
            onAdd={blank => addEntry("heme_a", blank)} onRemove={i => removeEntry("heme_a", i)}
            blankFactory={() => freshEntry({ transfusion_products: [], transfusion_count: "", prbc_volume: "" }, sheetDate)}>
            {(e, i) => (
              <>
                <Item n={1} label="Transfusion">
                  <PillSingle options={["PRBC", "Platelets", "FFP/Cryo"]}
                    value={listFirst(e.transfusion_products)}
                    onChange={v => {
                      setEntryField("heme_a", i, "transfusion_products", asSingleList(v));
                      if (v !== "PRBC") setEntryField("heme_a", i, "prbc_volume", "");
                    }}
                    disabled={!isEditable} />
                </Item>
                <Item n={2} label="No. of transfusions" hint="Whole number, 0 or more" error={err("heme_a", i, "transfusion_count")}>
                  <Num value={e.transfusion_count}
                    onChange={v => setEntryField("heme_a", i, "transfusion_count", v)}
                    disabled={!isEditable} error={err("heme_a", i, "transfusion_count")} />
                </Item>
                {listFirst(e.transfusion_products) === "PRBC" && (
                  <Item n={3} label="If PRBC, volume">
                    <Num value={e.prbc_volume} onChange={v => setEntryField("heme_a", i, "prbc_volume", v)}
                      disabled={!isEditable} unit="ml/kg" />
                  </Item>
                )}
              </>
            )}
          </EntryBlock>
        );
      case "growth_a": {
        const ageDays = (dobYmd && sheetDate)
          ? Math.round((new Date(`${sheetDate}T00:00:00`) - new Date(`${dobYmd}T00:00:00`)) / 86400000)
          : null;
        const weightWarn = weightChangeWarning({
          todayG: lastDayWeightGrams(entries.growth_a), prevG: prevDayWeightG, ageDays,
        });
        return (
          <>
          <ScheduledFlowsheet
            blockKey="growth_a"
            columns={GROWTH_A_COLUMNS}
            frequencyOptions={GROWTH_A_FREQUENCY_OPTIONS}
            entries={entries.growth_a}
            frequencyHours={weightFrequencyHours}
            onChangeFrequency={changeWeightFrequency}
            onChangeField={(id, k, v) => setFlowsheetEntryField("growth_a", id, k, v)}
            onAdd={slot => addFlowsheetEntry("growth_a", slot, { weight_g: "" })}
            onRemove={id => removeFlowsheetEntry("growth_a", id)}
            disabled={!isEditable}
            sheetDate={sheetDate}
            allowAdd={allowNew}
            dolSwitch={dolSwitch}
            errors={errors}
            minTimeHm={mmlMinAllowedTimeForSheetDate(sheetDate, dobYmd, tobHm)}
            dobYmd={dobYmd}
            tobHm={tobHm}
            showAllSavedRows={showAllSavedFlowsheet}
          />
          {weightWarn && (
            <div className="mml-weight-warn" role="status">⚠ {weightWarn}</div>
          )}
          </>
        );
      }
      default:
        return null;
    }
  };

  return (
    <>
      <div className="rcn-page">
        <div className="rcn-patient-header mml-page-header">
          <div className="mml-header-top">
            <div className="mml-header-brand">
              <div className="rcn-patient-header-badge">HELPER 1</div>
              <h2 className="rcn-patient-header-form-name">Daily Monitoring Sheet (DMS)</h2>
              <p className="rcn-patient-header-subtitle">
                Same-day scratchpad — jot spot values as they occur, then copy into the CRF helpers.
              </p>
            </div>
            <div className="rcn-patient-cards mml-header-cards">
              <MetricCard label="Enrolment ID" value={patientInfo.enrollmentId} tone="blue" />
              <MetricCard label="Gestation" value={patientInfo.gestation} tone="teal" />
              <MetricCard label="Mother's Name" value={patientInfo.motherName} tone="violet" />
              <MetricCard label="Baby UID" value={patientInfo.babyUid} tone="amber" />
            </div>
          </div>

          <div className="mml-header-toolbar">
            <div className="mml-header-toolbar-primary">
              <div className="mml-toolbar-field mml-toolbar-field--date">
                <span className="mml-toolbar-field-label" id="mml-sheet-date-label">Sheet date</span>
                <select
                  className="rcn-text-input mml-sheet-date-select mml-toolbar-control"
                  value={sheetDate}
                  disabled={loading || !sheetDate || !sheetDateOptions.length}
                  onChange={e => requestSheetDateChange(e.target.value)}
                  aria-describedby="mml-sheet-help"
                  aria-labelledby="mml-sheet-date-label"
                >
                  {(sheetDateOptions.length ? sheetDateOptions : [{ value: sheetDate, label: formatDateToDDMMYYYY(sheetDate) }])
                    .map(o => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                </select>
                {sheetWindowBanner && (
                  <p className="mml-sheet-window-banner" id="mml-sheet-window-banner">
                    <span className="mml-sheet-window-banner-line">{sheetWindowBanner.primary}</span>
                    <span className="mml-sheet-window-banner-line mml-sheet-window-banner-line--muted">
                      {sheetWindowBanner.secondary}
                    </span>
                  </p>
                )}
              </div>
              <div className="mml-toolbar-field mml-toolbar-field--table">
                <span className="mml-toolbar-field-label">Saved data</span>
                <button
                  type="button"
                  className="mml-table-view-btn mml-toolbar-control"
                  onClick={loadMmlTableView}
                  title="All saved days and parameters in one grid — filters and reading detail"
                >
                  <History size={15} strokeWidth={2.25} aria-hidden="true" />
                  <span className="mml-table-view-btn-text">
                    <span className="mml-table-view-btn-title">Table view</span>
                    <span className="mml-table-view-btn-sep" aria-hidden="true">·</span>
                    <span className="mml-table-view-btn-sub">All days</span>
                  </span>
                </button>
              </div>
            </div>
            {sheetMode !== "open" && (
              <span className={`mml-sheet-mode-pill mml-sheet-mode-pill--${sheetMode}`}>
                {sheetMode === "correction" ? "Corrections only" : "View only"}
              </span>
            )}
            {sheetDate && dobYmd && (
              <p className="mml-dol-line mml-dol-line--toolbar">
                {birth ? describeDayOfLife(sheetDol, { withDate: true }) : "Day of life: enter time of birth in Form B."}
              </p>
            )}
            {!stayEnd && !isReadOnlyUser(user) && !showEndForm && (
              <div className="mml-header-toolbar-actions">
                <button type="button" className="btn btn-draft mml-header-end-btn" onClick={() => setShowEndForm(true)}>
                  Record death or discharge
                </button>
              </div>
            )}
          </div>

          <p id="mml-sheet-help" className="mml-sheet-note mml-sheet-note--compact">
            New readings go on the current sheet or any of the 5 sheets before it (until that day&apos;s Helper is locked).
            Older sheets take corrections only.
          </p>

          {!stayEnd && showEndForm && (
            <div className="mml-end-form">
              <p>This updates Form H and closes the DMS and Helpers after this date.</p>
              <label>Outcome
                <select value={endForm.outcome} onChange={e => setEndForm(f => ({ ...f, outcome: e.target.value }))}>
                  {["Died", "Discharged", "Back referred", "Discharged home on request", "Left Against Medical Advice"]
                    .map(o => <option key={o} value={o}>{o}</option>)}
                </select>
              </label>
              <label>{endForm.outcome === "Died" ? "Date of death" : "Date"}
                <PortalDateInput value={endForm.date} max={realCalendarDateYmd()}
                  onChange={e => setEndForm(f => ({ ...f, date: e.target.value }))} />
              </label>
              {endForm.outcome === "Died" && (
                <label>Time of death (24 h)
                  <input type="time" value={endForm.time}
                    onChange={e => setEndForm(f => ({ ...f, time: e.target.value }))} />
                </label>
              )}
              <div>
                <button type="button" className="btn btn-save" onClick={recordEndOfStay}>Save</button>
                <button type="button" className="btn btn-draft" onClick={() => setShowEndForm(false)}>Cancel</button>
              </div>
              {endError && <div className="error-text" role="alert">{endError}</div>}
            </div>
          )}

          {stayClosed && (
            <div className="rcn-status-banner rcn-status-banner--discharged">
              <div className="rcn-status-banner-text">
                <strong>{stayEnd.died ? "Baby died" : "Patient Discharged"}</strong>
                <span>The last day was {stayEnd.date}. This sheet is closed for entries.</span>
              </div>
            </div>
          )}
          {stayEnd?.died && stayEnd.time && sheetDate === stayEnd.date && (
            <div className="rcn-status-banner rcn-status-banner--discharged">
              <div className="rcn-status-banner-text">
                <strong>Baby died at {stayEnd.time}</strong>
                <span>Readings timed after this are not accepted.</span>
              </div>
            </div>
          )}
          {sheetMode === "correction" && (
            <div className="rcn-status-banner mml-correction-banner">
              <div className="rcn-status-banner-text">
                <strong>Correcting {formatDateToDDMMYYYY(sheetDate)}</strong>
                <span>Edit or remove saved readings here. This sheet is older than the last 5: new readings go on a recent sheet.</span>
              </div>
            </div>
          )}
          {sheetMode === "closed" && sheetInfo?.reason && (
            <div className="rcn-status-banner rcn-status-banner--discharged">
              <div className="rcn-status-banner-text">
                <strong>View only</strong>
                <span>{sheetInfo.reason}</span>
              </div>
            </div>
          )}
        </div>

        {loading ? <div className="rcn-loading">Loading sheet…</div> : (
          <div className="rcn-sections">

            {view === "sections" && (
              <>
                <p className="mml-step-hint">Pick a heading to fill in its values.</p>
                <SectionsGrid counts={counts} onOpen={openSection} />
              </>
            )}

            {view === "fields" && activeSection && (
              <FieldsList
                sectionKey={activeSection}
                counts={counts}
                notRequired={notRequiredNow}
                onOpen={openBlock}
                onBack={backToSections}
              />
            )}

            {view === "detail" && activeSection && activeBlock && (
              <div className="mml-detail">
                <button type="button" className="mml-back-btn" onClick={backToFields}>
                  <ArrowLeft size={14} /> {SECTION_META[activeSection].title}
                </button>
                <div className="mml-detail-title">
                  <span className="mml-subblock-code">{BLOCK_META[activeBlock].code}</span>
                  <h2>{BLOCK_META[activeBlock].label}</h2>
                </div>
                <p className="mml-fields-list-hint">
                  {activeBlock === "resp_a" || activeBlock === "resp_a_hourly"
                    ? "One hourly sheet for the day: tap a row, set mode, CPAP/MAP, and max FiO₂ for that hour. Saving syncs FiO₂ to Form J."
                    : "Date is fixed to the sheet date above; time follows the sheet rules. Click Save to add readings to the table below."}
                </p>
                {storedBlocks(activeBlock).some(b => !blockHasData(entries, b)) && (() => {
                  const on = storedBlocks(activeBlock)
                    .filter(b => !blockHasData(entries, b))
                    .every(b => notRequiredNow.includes(b));
                  return (
                    <div className={`mml-not-required${on ? " mml-not-required--on" : ""}`}>
                      <button type="button" className="mml-not-required-btn"
                        onClick={() => toggleNotRequired(activeBlock)}>
                        {on ? "✓ Not required today (tap to undo)" : "Not required today"}
                      </button>
                      <span className="mml-not-required-note">
                        {on
                          ? "Counted as complete for this day. Adding a reading clears this."
                          : "Nothing to record today (test not done / treatment not given)? Mark it so the day is complete."}
                      </span>
                    </div>
                  );
                })()}
                {renderBlockBody(activeBlock)}
              </div>
            )}
          </div>
        )}

        {message && (
          <div className={`form-message${message.includes("saved") || message.includes("submitted") ? " form-message--success" : " form-message--error"}`}>
            {message}
          </div>
        )}
      </div>

      <div className="form-navigation">
        {view === "sections" && (
          <button type="button" className="btn btn-secondary btn-outline" onClick={handlePrevious}>
            <ArrowLeft size={15} /> Metab Helper Form
          </button>
        )}
        {view === "fields" && (
          <button type="button" className="btn btn-secondary btn-outline" onClick={backToSections}>
            <ArrowLeft size={15} /> All sections
          </button>
        )}
        {view === "detail" && (
          <button type="button" className="btn btn-secondary btn-outline" onClick={backToFields}>
            <ArrowLeft size={15} /> {activeSection ? SECTION_META[activeSection].title : "Back"}
          </button>
        )}
        <button type="button" className="btn btn-save btn-outline-blue" onClick={handleSave} disabled={saving}>
          <Save size={15} /> {saving ? "Saving..." : "Save"}
        </button>
      </div>

      <MmlTableViewModal
        open={showTableView}
        onClose={() => setShowTableView(false)}
        loading={tableViewLoading}
        allDays={tableViewAllDays}
        birth={birth}
        patientMeta={patientInfo}
        onGotoDate={gotoSheetDateFromTable}
        onDrillRow={drillRowFromTable}
      />
    </>
  );
}
