import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import api from "./api/axios";
import "./styles/global.css";
import "./styles/FormComponents.css";
import "./styles/FormY.css";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import { toDateOnlyValue, parseDateOnly } from "./utils/datetime";
import { dateProblem, dateBounds, showYmd } from "./utils/safetyDates";
import useDateLimits from "./utils/useDateLimits";
import { fallbackCompletedByDesignation as getDesignation, withMannatLast, completedByNameList, nameWithoutDr } from "./utils/completedByDesignation";
import FormNavBar from "./components/FormNavBar";
import { usePatient } from "./context/PatientContext";
import { useAuth } from "./context/AuthContext";
import { useFormProgress } from "./context/FormProgressContext";
import {
  Home,
  AlertTriangle,
  ClipboardList,
  Activity,
  ShieldAlert,
  Link2,
  Wrench,
  HeartPulse,
  FileText,
  UserRound,
  BadgeCheck,
  Plus,
} from "lucide-react";

const REPORT_TYPES = ["Initial", "Follow-up", "Final"];

const SERIOUSNESS_OPTIONS = [
  "Death",
  "Life-threatening",
  "Inpatient hospitalization/prolongation",
  "Persistent disability",
  "Congenital anomaly",
  "Other Medically Important Event",
];

/** Map legacy stored labels → current CRF labels (no data loss on reload). */
const SERIOUSNESS_ALIASES = {
  Hospitalization: "Inpatient hospitalization/prolongation",
  "Other medically important event": "Other Medically Important Event",
};

// INC Neonatal Adverse Event Severity Scale (NAESS) — the same 5-grade
// scale the AE-detection work uses, so an SAE that links to a recorded
// AE carries the same grade end-to-end.
const SEVERITY_OPTIONS = [
  "Grade 1 — Mild",
  "Grade 2 — Moderate",
  "Grade 3 — Severe",
  "Grade 4 — Life-threatening",
  "Grade 5 — Death",
];

// Legacy 3-level values (and bare grade digits) → current label, so
// already-saved reports reload without losing their severity.
const SEVERITY_ALIASES = {
  "Mild (Transient)": "Grade 1 — Mild",
  "Moderate (Interferes with activity)": "Grade 2 — Moderate",
  "Severe (Incapacitating)": "Grade 3 — Severe",
  "1": "Grade 1 — Mild",
  "2": "Grade 2 — Moderate",
  "3": "Grade 3 — Severe",
  "4": "Grade 4 — Life-threatening",
  "5": "Grade 5 — Death",
};

function normalizeSeverity(v) {
  if (!v) return "";
  const s = String(v).trim();
  if (SEVERITY_OPTIONS.includes(s)) return s;
  if (SEVERITY_ALIASES[s]) return SEVERITY_ALIASES[s];
  const m = s.match(/grade\s*([1-5])/i);
  return m ? SEVERITY_OPTIONS[Number(m[1]) - 1] : s;
}

// AE-detection grade digit → severity label (for the "prefill from a
// recorded AE" picker).
const gradeToSeverity = (g) => SEVERITY_ALIASES[String(g || "").trim()] || "";

// v1.1 (PI 2026-09-30): IEC form items that used to print blank.
const DEFAULT_DECHALLENGE =
  "Not applicable — the randomised oxygen intervention is titrated to physiological targets, "
  + "not withdrawn/re-administered as a discrete challenge; see the respiratory support log.";
const SPONSOR_CAUSALITY_OPTIONS = ["Related", "Unrelated", "Awaiting sponsor assessment"];

/** Copy of an AE row saved on the SAE report when it is linked. */
function aeSnapshot(e) {
  return {
    description: e.description || "",
    definition_no: e.definition_no || "",
    start_date: dateOnly(e.start_date) || "",
    end_date: dateOnly(e.end_date) || "",
    grade: e.grade != null ? String(e.grade) : "",
    severity_desc: e.severity_desc || "",
  };
}

/** The linked AE's current row in the AE list (same description + start). */
function findLinkedAeRow(aeRows, snap) {
  if (!snap) return null;
  return (aeRows || []).find((e) =>
    (e.description || e.definition_no || "") === (snap.description || snap.definition_no || "")
    && (dateOnly(e.start_date) || "") === (snap.start_date || "")) || null;
}

/** Initial SAE reporting is due within 24 h of onset (NDCT Rules 2019). */
function isReportDelayed(data) {
  if (!data.report_date || !data.onset_date) return false;
  const onset = new Date(`${data.onset_date}T${data.onset_time || "00:00"}:00`);
  const reported = new Date(`${data.report_date}T23:59:59`);
  return reported - onset > 24 * 3600 * 1000;
}

/** Fatal SAE, as backend/sae_rules.py: Death ticked or outcome Fatal. */
function isFatal(data) {
  return data.outcome === "Fatal" || (data.seriousness || []).includes("Death");
}

/** The event as reported: "NEC, Death" for a fatal SAE. */
function eventTitle(data) {
  const dx = (data.diagnosis || "").trim();
  if (!isFatal(data) || dx.toLowerCase().includes("death")) return dx;
  return dx ? `${dx}, Death` : "Death";
}

const CAUSALITY_OPTIONS = [
  "Not Related (Clearly extraneous)",
  "Unlikely (Doubtfully related)",
  "Possible (May be related)",
  "Probable (Likely related)",
  "Definite (Clearly related)",
];

const CAUSALITY_ALIASES = {
  "Not Related": "Not Related (Clearly extraneous)",
  Unlikely: "Unlikely (Doubtfully related)",
  Possible: "Possible (May be related)",
  Probable: "Probable (Likely related)",
  Definite: "Definite (Clearly related)",
};

const ACTION_OPTIONS = [
  "None",
  "Intervention Withdrawn",
  "Interrupted",
  "Dose Modified",
  "N/A",
];

const OUTCOME_OPTIONS = [
  "Resolved",
  "Resolving",
  "Not Resolved",
  "Resolved with Sequelae",
  "Fatal",
];

function emptyToNull(v) {
  if (v === "" || v === undefined || v === null) return null;
  return v;
}

function dateOnly(v) {
  if (!v) return "";
  const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : String(v);
}

function splitDateTime(v) {
  if (!v) return { date: "", time: "" };
  const s = String(v).trim();
  const m = s.match(/^(\d{4}-\d{2}-\d{2})(?:[T\s](\d{1,2}:\d{2}))?/);
  if (!m) return { date: "", time: "" };
  let time = m[2] || "";
  if (time) {
    const [hh, mm] = time.split(":");
    time = `${String(hh).padStart(2, "0")}:${String(mm).padStart(2, "0")}`;
  }
  return { date: m[1], time };
}

function joinDateTime(date, time) {
  if (!date && !time) return null;
  if (date && time) return `${date}T${time}`;
  if (date) return date;
  return null;
}

function normalizeSeriousness(list) {
  if (!Array.isArray(list)) return [];
  return list
    .map((v) => SERIOUSNESS_ALIASES[v] || v)
    .filter((v, i, arr) => v && arr.indexOf(v) === i);
}

function normalizeCausality(v) {
  if (!v) return "";
  return CAUSALITY_ALIASES[v] || v;
}

function BLANK(enrollmentId = "") {
  return {
    _record_id: null,
    study_id: "PORTAL",
    enrollment_id: enrollmentId,
    report_type: "",
    report_date: "",
    diagnosis: "",
    onset_date: "",
    onset_time: "",
    end_date: "",
    end_time: "",
    ongoing: false,
    seriousness: [],
    severity: "",
    causality: "",
    action_taken: "",
    outcome: "",
    date_of_death: "",
    narrative: "",
    reporter_name: "",
    reporter_designation: "",
    reporter_contact: "",
    reporter_date: "",
    reporter_signature: "",
    investigator_name: "",
    investigator_date: "",
    site: "",
    linked_ae: null,
    dechallenge: DEFAULT_DECHALLENGE,
    reporting_delay_reason: "",
    death_details: "",
    other_relevant_info: "",
    sponsor_causality: "",
    death_from_event: "",
  };
}

function mapApiToForm(row) {
  const onset = splitDateTime(row.onset_datetime);
  const end = splitDateTime(row.end_datetime);
  return {
    ...BLANK(row.enrollment_id || ""),
    _record_id: row.id ?? null,
    study_id: row.study_id || "PORTAL",
    enrollment_id: row.enrollment_id || "",
    report_type: row.report_type || "",
    report_date: dateOnly(row.report_date),
    diagnosis: row.diagnosis || "",
    onset_date: onset.date,
    onset_time: onset.time,
    end_date: end.date,
    end_time: end.time,
    ongoing: !!row.ongoing,
    seriousness: normalizeSeriousness(row.seriousness),
    severity: normalizeSeverity(row.severity),
    causality: normalizeCausality(row.causality),
    action_taken: row.action_taken || "",
    outcome: row.outcome || "",
    date_of_death: dateOnly(row.date_of_death),
    narrative: row.narrative || "",
    reporter_name: row.reporter_name || "",
    reporter_designation: row.reporter_designation || "",
    reporter_contact: row.reporter_contact || "",
    reporter_date: dateOnly(row.reporter_date),
    reporter_signature: row.reporter_signature || "",
    investigator_name: row.investigator_name || "",
    investigator_date: dateOnly(row.investigator_date),
    site: row.site || "",
    linked_ae: row.linked_ae && typeof row.linked_ae === "object" ? row.linked_ae : null,
    dechallenge: row.dechallenge || DEFAULT_DECHALLENGE,
    reporting_delay_reason: row.reporting_delay_reason || "",
    death_details: row.death_details || "",
    other_relevant_info: row.other_relevant_info || "",
    sponsor_causality: row.sponsor_causality || "",
    death_from_event: row.death_from_event === true ? "Yes" : "",
  };
}

function buildPayload(data) {
  return {
    study_id: emptyToNull(data.study_id),
    enrollment_id: data.enrollment_id,
    report_type: emptyToNull(data.report_type),
    report_date: emptyToNull(data.report_date),
    diagnosis: emptyToNull(data.diagnosis),
    onset_datetime: joinDateTime(data.onset_date, data.onset_time),
    end_datetime: data.ongoing ? null : joinDateTime(data.end_date, data.end_time),
    ongoing: !!data.ongoing,
    seriousness: Array.isArray(data.seriousness) ? data.seriousness : [],
    severity: emptyToNull(data.severity),
    causality: emptyToNull(data.causality),
    action_taken: emptyToNull(data.action_taken),
    outcome: emptyToNull(data.outcome),
    date_of_death: isFatal(data) ? emptyToNull(data.date_of_death) : null,
    narrative: emptyToNull(data.narrative),
    reporter_name: emptyToNull(data.reporter_name),
    reporter_designation: emptyToNull(data.reporter_designation),
    reporter_contact: emptyToNull(data.reporter_contact),
    reporter_date: emptyToNull(data.reporter_date),
    reporter_signature: emptyToNull(data.reporter_signature),
    investigator_name: emptyToNull(data.investigator_name),
    investigator_signature: null,
    investigator_date: emptyToNull(data.investigator_date),
    site: emptyToNull(data.site),
    linked_ae: data.linked_ae || null,
    dechallenge: emptyToNull(data.dechallenge),
    reporting_delay_reason: emptyToNull(data.reporting_delay_reason),
    death_details: isFatal(data) ? emptyToNull(data.death_details) : null,
    death_from_event: isFatal(data) && data.death_from_event === "Yes" ? true : null,
    other_relevant_info: emptyToNull(data.other_relevant_info),
    sponsor_causality: emptyToNull(data.sponsor_causality),
  };
}

// Form Y dates (PI 2026-12-04; utils/safetyDates.js = server
// safety_dates.FORM_Y_RULES): onset between birth and the end of stay; end,
// report, death and signature dates not before the onset; none in the future.
const FY_RULES = [
  ["onset_date", "Onset date (6a)", "event", null],
  ["end_date", "End date (7a)", "end", "onset_date"],
  ["report_date", "Date of report (3)", "paper", "onset_date"],
  ["date_of_death", "Date of death (13b)", "paper", "onset_date"],
  ["reporter_date", "Reporter's date (23)", "paper", "onset_date"],
  ["investigator_date", "Investigator's date (24a)", "paper", "onset_date"],
];
const fyProblem = (data, field, lim) => {
  const rule = FY_RULES.find(([f]) => f === field);
  if (!rule || (field === "end_date" && data?.ongoing)) return "";
  const [, , kind, startField] = rule;
  return dateProblem(data?.[field], lim, { kind, start: startField ? data?.[startField] : "", startLabel: "onset date" });
};

function DateField({ value, onChange, disabled = false, lim = null, kind = "paper", start = "", problem = "" }) {
  const { minDate, maxDate } = dateBounds(lim, { kind, start });
  return (
    <div className="fy-date-wrap">
      <DatePicker
        selected={value ? parseDateOnly(value) : null}
        onChange={(date) => {
          // Typing "30/10/2" gives year 2 before the year is finished; wait for a full year.
          if (date && date.getFullYear() < 2000) return;
          onChange(date ? toDateOnlyValue(date) : "");
        }}
        dateFormat="dd/MM/yyyy"
        placeholderText="DD/MM/YYYY"
        className="fy-input"
        disabled={disabled}
        minDate={minDate ? parseDateOnly(minDate) : null}
        maxDate={maxDate ? parseDateOnly(maxDate) : null}
        portalId="root"
        popperPlacement="bottom-start"
        popperClassName="fy-datepicker-popper"
      />
      {problem && <div className="fy-date-problem">{problem}</div>}
    </div>
  );
}

function Time24Input({ value, onChange, disabled = false }) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState(null);
  const wrapRef = useRef(null);
  const popoverRef = useRef(null);
  const parts = String(value || "").split(":");
  const hour = parts[0] || "";
  const minute = parts[1] || "";
  const h = hour === "" ? "" : String(hour).padStart(2, "0");
  const m = minute === "" ? "" : String(minute).padStart(2, "0");
  const display = h || m ? `${h || "00"}:${m || "00"}` : "";

  const calcCoords = () => {
    const el = wrapRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const popH = 200;
    const spaceBelow = window.innerHeight - rect.bottom;
    const placeAbove = spaceBelow < popH && rect.top > spaceBelow;
    return {
      top: placeAbove ? rect.top - 6 : rect.bottom + 6,
      left: Math.min(Math.max(8, rect.left), window.innerWidth - 140),
      width: Math.max(rect.width, 108),
      placeAbove,
    };
  };

  const toggleOpen = () => {
    if (disabled) return;
    if (open) {
      setOpen(false);
      setCoords(null);
      return;
    }
    setCoords(calcCoords());
    setOpen(true);
  };

  useLayoutEffect(() => {
    if (!open) return undefined;
    const onReposition = () => setCoords(calcCoords());
    window.addEventListener("scroll", onReposition, true);
    window.addEventListener("resize", onReposition);
    return () => {
      window.removeEventListener("scroll", onReposition, true);
      window.removeEventListener("resize", onReposition);
    };
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onClickOutside = (e) => {
      const inTrigger = wrapRef.current && wrapRef.current.contains(e.target);
      const inPopover = popoverRef.current && popoverRef.current.contains(e.target);
      if (!inTrigger && !inPopover) {
        setOpen(false);
        setCoords(null);
      }
    };
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [open]);

  const hourOptions = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
  const minOptions = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));

  const pick = (part, val) => {
    const curH = hour === "" ? 0 : Number(hour);
    const curM = minute === "" ? 0 : Number(minute);
    const nextH = part === "h" ? Number(val) : curH;
    const nextM = part === "m" ? Number(val) : curM;
    onChange(`${String(nextH).padStart(2, "0")}:${String(nextM).padStart(2, "0")}`);
  };

  const popover =
    open &&
    !disabled &&
    coords &&
    createPortal(
      <div
        ref={popoverRef}
        className="fy-time-pop"
        style={{
          position: "fixed",
          top: coords.placeAbove ? undefined : coords.top,
          bottom: coords.placeAbove ? window.innerHeight - coords.top : undefined,
          left: coords.left,
          minWidth: coords.width,
        }}
      >
        <div className="fy-time-col">
          <div className="fy-time-col-label">HH</div>
          <div className="fy-time-list">
            {hourOptions.map((v) => (
              <div
                key={v}
                className={`fy-time-item${h === v ? " active" : ""}`}
                onClick={() => pick("h", v)}
              >
                {v}
              </div>
            ))}
          </div>
        </div>
        <div className="fy-time-col">
          <div className="fy-time-col-label">MM</div>
          <div className="fy-time-list">
            {minOptions.map((v) => (
              <div
                key={v}
                className={`fy-time-item${m === v ? " active" : ""}`}
                onClick={() => pick("m", v)}
              >
                {v}
              </div>
            ))}
          </div>
        </div>
      </div>,
      document.body,
    );

  return (
    <div className="fy-time-wrap" ref={wrapRef}>
      <button
        type="button"
        className={`fy-time-btn${display ? "" : " empty"}`}
        onClick={toggleOpen}
        disabled={disabled}
      >
        {display || "HH:MM"}
      </button>
      {popover}
    </div>
  );
}

function SectionCard({ icon: Icon, num, title, children }) {
  return (
    <section className="fy-card">
      <div className="fy-card-header">
        {Icon && <Icon size={18} className="fy-sec-icon" />}
        {num != null && <span className="fy-sec-num">{num}</span>}
        <h3>{title}</h3>
      </div>
      <div className="fy-card-body">{children}</div>
    </section>
  );
}

function Chips({ options, value, onChange, multi = false, disabled = false }) {
  const selected = multi
    ? Array.isArray(value)
      ? value
      : []
    : value || "";
  return (
    <div className="fy-chips">
      {options.map((opt) => {
        const active = multi ? selected.includes(opt) : selected === opt;
        return (
          <button
            key={opt}
            type="button"
            disabled={disabled}
            className={`fy-chip${multi ? " multi" : ""}${active ? " active" : ""}`}
            onClick={() => {
              if (multi) {
                onChange(
                  active
                    ? selected.filter((v) => v !== opt)
                    : [...selected, opt],
                );
              } else {
                onChange(active ? "" : opt);
              }
            }}
          >
            {opt}
          </button>
        );
      })}
    </div>
  );
}

function reportLabel(row) {
  const type = row.report_type || "Report";
  const date = dateOnly(row.report_date) || dateOnly(row.created_at) || "";
  const dx = (row.diagnosis || "").trim();
  const shortDx = dx.length > 28 ? `${dx.slice(0, 28)}…` : dx;
  return [type, date, shortDx].filter(Boolean).join(" · ");
}

export default function FormY_SAE() {
  const location = useLocation();
  const navigate = useNavigate();
  const { enrollmentId: routeId } = useParams();
  const { patientData } = usePatient();
  const { markFormCompleted } = useFormProgress();

  const [formData, setFormData] = useState(() => BLANK());
  const lim = useDateLimits(formData.enrollment_id);   // {dob, end, died, today}
  const [sitePi, setSitePi] = useState("");
  const [building, setBuilding] = useState(false);
  const [savedRows, setSavedRows] = useState([]);
  // Withdraw a report entered in error (PI 2026-11-25): Site PI, Overall
  // Project Scientist (PI 2026-11-26) or Global PI. Restore: Global PI only.
  const { user } = useAuth() || {};
  const userRole = (user?.role || "").toLowerCase();
  const isGlobalPi = userRole === "superadmin";
  const canWithdraw = isGlobalPi || ["site_pi", "project_scientist", "global_scientist"].includes(userRole);
  const [withdrawOpen, setWithdrawOpen] = useState(false);
  const [withdrawReason, setWithdrawReason] = useState("");
  const [withdrawMsg, setWithdrawMsg] = useState("");
  const [isSaved, setIsSaved] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [assessors, setAssessors] = useState([]);
  const [siteName, setSiteName] = useState("");
  const [aeRows, setAeRows] = useState([]);       // recorded AEs for this baby
  const [downloading, setDownloading] = useState("");

  const set = (field, value) => {
    setIsSaved(false);
    setFormData((p) => ({ ...p, [field]: value }));
  };

  const toggleSeriousness = (item) => {
    setIsSaved(false);
    setFormData((p) => {
      const has = p.seriousness.includes(item);
      return {
        ...p,
        seriousness: has
          ? p.seriousness.filter((v) => v !== item)
          : [...p.seriousness, item],
      };
    });
  };

  useEffect(() => {
    const id =
      routeId ||
      patientData?.enrollment_id ||
      location.state?.enrollmentId ||
      localStorage.getItem("current_enrollment_id") ||
      "";
    if (!id) return;

    setFormData((p) => ({ ...p, enrollment_id: id }));

    api
      .get(`/birth-resuscitation/${id}`)
      .then(async (res) => {
        const b = Array.isArray(res.data) ? res.data[0] : res.data;
        if (!b) return;
        let resolvedSite = b.site_name || patientData?.site_name || patientData?.site || "";
        if (b.screening_id) {
          try {
            const screening = (await api.get(`/screenings/by-screening-id/${b.screening_id}`)).data;
            if (screening?.site_name) resolvedSite = screening.site_name;
          } catch {
            /* optional */
          }
        }
        if (resolvedSite) {
          setSiteName(resolvedSite);
          setFormData((p) => ({
            ...p,
            enrollment_id: id,
            site: p.site || resolvedSite,
          }));
        }
      })
      .catch(() => {});

    api
      .get(`/sae-report/${encodeURIComponent(id)}`)
      .then((res) => {
        const rows = Array.isArray(res.data) ? res.data : res.data ? [res.data] : [];
        setSavedRows(rows);
        if (rows.length) {
          setFormData(mapApiToForm(rows[0]));
          setIsSaved(true);
        } else {
          setFormData(BLANK(id));
          setIsSaved(false);
        }
      })
      .catch((err) => {
        if (err?.response?.status !== 404) console.error("Failed to load SAE reports", err);
      });

    api
      .get(`/adverse-events/${encodeURIComponent(id)}`)
      .then((res) => {
        const evs = Array.isArray(res.data?.events) ? res.data.events : [];
        setAeRows(evs.filter((e) => e && (e.description || e.definition_no)));
      })
      .catch(() => setAeRows([]));
  }, [routeId, patientData, location.state]);

  useEffect(() => {
    const id = routeId || patientData?.enrollment_id;
    if (!id) return;
    api
      .get(`/sae-config/investigator/${encodeURIComponent(id)}`)
      .then((res) => setSitePi(res.data?.name || ""))
      .catch(() => setSitePi(""));
  }, [routeId, patientData?.enrollment_id]);

  useEffect(() => {
    if (sitePi && !formData._record_id && !formData.investigator_name) {
      setFormData((p) => ({ ...p, investigator_name: sitePi }));
    }
  }, [sitePi, formData._record_id, formData.investigator_name]);

  const buildNarrative = async () => {
    if (formData.narrative.trim() && !window.confirm("Replace the narrative typed here with a new draft?")) return;
    setBuilding(true);
    try {
      const res = await api.post(
        `/sae-report/${encodeURIComponent(formData.enrollment_id)}/draft-narrative`,
        buildPayload(formData),
      );
      setFormData((p) => ({ ...p, narrative: res.data.narrative }));
      setIsSaved(false);
    } catch (err) {
      console.error("Draft narrative failed", err);
      setSaveMessage("❌ Could not build the draft narrative — try again.");
      setTimeout(() => setSaveMessage(""), 5000);
    } finally {
      setBuilding(false);
    }
  };

  // A baby who died with no fatal report yet: a new report starts pre-filled.
  // Nothing is saved until staff enter the diagnosis and save.
  const deathPrefilled = useRef(false);
  useEffect(() => {
    const id = formData.enrollment_id;
    if (!id || isSaved || formData._record_id || formData.report_type || deathPrefilled.current) return;
    api
      .get(`/enrollment/${encodeURIComponent(id)}/death-status`)
      .then((res) => {
        const s = res.data;
        if (!s?.needs_report || deathPrefilled.current) return;
        deathPrefilled.current = true;
        setFormData((p) => (p._record_id || p.report_type ? p : {
          ...p,
          report_type: "Initial",
          report_date: p.report_date || toDateOnlyValue(new Date()),
          seriousness: ["Death"],
          severity: "Grade 5 — Death",
          outcome: "Fatal",
          date_of_death: s.date || "",
        }));
      })
      .catch(() => {});
  }, [formData.enrollment_id, formData._record_id, formData.report_type, isSaved]);

  const prefillFromAe = (idx) => {
    const e = aeRows[Number(idx)];
    if (!e) return;
    setIsSaved(false);
    setFormData((p) => ({
      ...p,
      // v1.1: remember which AE this report is about (a copy, so the report
      // stays as reported even if the AE list is edited later).
      linked_ae: aeSnapshot(e),
      diagnosis: p.diagnosis || e.description || "",
      severity: p.severity || gradeToSeverity(e.grade),
      onset_date: p.onset_date || dateOnly(e.start_date),
      end_date: p.end_date || dateOnly(e.end_date),
    }));
  };

  const downloadDoc = async (kind) => {
    if (!formData._record_id) return;
    setDownloading(kind);
    try {
      const res = await api.get(
        `/sae-report/${encodeURIComponent(formData.enrollment_id)}/${formData._record_id}/document`,
        { params: { kind }, responseType: "blob" },
      );
      const cd = res.headers?.["content-disposition"] || "";
      const m = cd.match(/filename="?([^"]+)"?/);
      const name =
        (m && m[1]) ||
        `${kind === "covering_letter" ? "SAE_covering_letter" : "SAE_report"}_${formData.enrollment_id}.docx`;
      const url = window.URL.createObjectURL(new Blob([res.data]));
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.URL.revokeObjectURL(url);
    } catch (err) {
      console.error("SAE document download failed", err);
      setSaveMessage("❌ Could not generate the document — try again.");
      setTimeout(() => setSaveMessage(""), 5000);
    } finally {
      setDownloading("");
    }
  };

  useEffect(() => {
    const site = siteName || formData.site || patientData?.site_name || patientData?.site || "";
    if (!site) {
      setAssessors([]);
      return;
    }
    api
      .get(`/sites/${encodeURIComponent(site)}/screeners`)
      .then((r) => setAssessors(withMannatLast(Array.isArray(r.data) ? r.data : [])))
      .catch(() => setAssessors([]));
  }, [siteName, formData.site, patientData?.site_name, patientData?.site]);

  const loadSaved = (row) => {
    setFormData(mapApiToForm(row));
    setIsSaved(true);
    setSaveMessage("");
    requestAnimationFrame(() => {
      document.querySelector(".form-y-page")?.scrollIntoView?.({ behavior: "smooth", block: "start" });
    });
  };

  const currentRow = savedRows.find((r) => r.id === formData._record_id) || null;
  const withdraw = async (restore) => {
    if (!currentRow) return;
    setWithdrawMsg("");
    try {
      const res = await api.post(`/sae-report/${currentRow.id}/withdraw`,
        restore ? { restore: true } : { reason: withdrawReason.trim() });
      setSavedRows((rows) => rows.map((r) => (r.id === currentRow.id ? res.data : r)));
      setWithdrawOpen(false);
      setWithdrawReason("");
    } catch (err) {
      setWithdrawMsg(err?.response?.data?.detail || "Could not change the report.");
    }
  };

  const startNew = () => {
    deathPrefilled.current = false;
    const id = formData.enrollment_id;
    setFormData({
      ...BLANK(id),
      study_id: formData.study_id || "PORTAL",
      site: formData.site || siteName || "",
      report_date: toDateOnlyValue(new Date()),
    });
    setIsSaved(false);
    setSaveMessage("");
  };

  const saveForm = async () => {
    if (!formData.enrollment_id) {
      setSaveMessage("❌ Enrollment ID is required");
      return false;
    }
    if (isFatal(formData) && formData.death_from_event !== "Yes") {
      setSaveMessage(formData.death_from_event === "No"
        ? "❌ Remove Death and Fatal from this report and file a separate SAE report for the death."
        : "❌ Answer: did this SAE lead to the death?");
      return false;
    }
    const badDates = FY_RULES
      .map(([f, label]) => (fyProblem(formData, f, lim) ? `${label}: ${fyProblem(formData, f, lim).toLowerCase()}` : ""))
      .filter(Boolean);
    if (badDates.length) {
      setSaveMessage(`❌ Check the dates. ${badDates.join("; ")}.`);
      return false;
    }
    if (formData.report_type === "Final" && !(formData.causality && formData.sponsor_causality)) {
      setSaveMessage("❌ A Final report needs Causality (item V) and Causality by Sponsor (item 20).");
      return false;
    }
    try {
      const payload = buildPayload(formData);
      let res;
      if (formData._record_id) {
        res = await api.put(`/sae-report/${formData._record_id}`, payload);
      } else {
        res = await api.post("/sae-report/", payload);
      }
      const mapped = mapApiToForm(res.data);
      setFormData(mapped);
      setSavedRows((prev) => {
        const others = prev.filter((r) => r.id !== res.data.id);
        return [res.data, ...others];
      });
      markFormCompleted("form_y_sae");
      setIsSaved(true);
      window.dispatchEvent(new Event("portal:death-recorded"));
      setSaveMessage("✅ SAE report saved");
      setTimeout(() => setSaveMessage(""), 3000);
      return true;
    } catch (err) {
      console.error(err?.response?.data || err);
      const detail = err?.response?.data?.detail;
      setSaveMessage(
        `❌ Save failed${detail ? `: ${typeof detail === "string" ? detail : JSON.stringify(detail)}` : ""}`,
      );
      setTimeout(() => setSaveMessage(""), 5000);
      return false;
    }
  };

  const endDisabled = !!formData.ongoing;
  const causalityOff = formData.report_type === "Initial";
  const causalityHint = causalityOff
    ? "Not asked on an Initial report. Fill it in the Final report."
    : formData.report_type === "Final" ? "Required on a Final report." : "";

  return (
    <form
      className="screening-form form-y-page"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await saveForm();
        if (ok) {
          navigate(`/sae-list/${formData.enrollment_id}`, {
            state: { enrollmentId: formData.enrollment_id },
          });
        }
      }}
    >
      <div className="form-header-action-row">
        <div className="form-header-title-area">
          <div className="form-breadcrumb">
            <Home size={12} /> FORM Y
          </div>
          <h1 className="form-main-title">Serious Adverse Event (SAE) Reporting</h1>
          <p className="form-main-subtitle">
            Report within 24 hours of awareness of the event · Initial / Follow-up / Final
          </p>
        </div>
        <div className="form-header-meta-area">
          <div className="screening-id-badge">
            <span className="id-label">Enrollment ID</span>
            <span className="id-val">{formData.enrollment_id || "—"}</span>
          </div>
        </div>
      </div>

      <div className="fy-banner">
        <AlertTriangle size={18} />
        <div>
          Complete this form within <strong>24 hours</strong> of becoming aware of an SAE.
          Use <strong>+ New report</strong> for follow-up or final submissions so prior reports remain unchanged.
        </div>
      </div>

      <div className="fy-tracker">
        {savedRows.map((row) => (
          <button
            key={row.id}
            type="button"
            className={`fy-pill${formData._record_id === row.id ? " active" : ""}`}
            onClick={() => loadSaved(row)}
            title={reportLabel(row)}
          >
            <span className="dot" />
            {reportLabel(row)}{row.withdrawn_at ? " (withdrawn)" : ""}
          </button>
        ))}
        <button type="button" className="fy-new-btn" onClick={startNew}>
          <Plus size={14} style={{ marginRight: 4, verticalAlign: -2 }} />
          New report
        </button>
      </div>

      {currentRow?.withdrawn_at && (
        <div className="fy-banner fy-withdrawn">
          <AlertTriangle size={18} />
          <div>
            <strong>Withdrawn: entered in error.</strong> {currentRow.withdrawn_by || ""}
            {currentRow.withdrawn_at ? `, ${String(currentRow.withdrawn_at).slice(0, 10)}` : ""}: {currentRow.withdrawn_reason}
            . This report is kept for the audit trail but is not counted anywhere and cannot be edited.
            {isGlobalPi && (
              <button type="button" className="fy-link" onClick={() => withdraw(true)}>Restore</button>
            )}
          </div>
        </div>
      )}
      {currentRow && !currentRow.withdrawn_at && canWithdraw && (
        <div className="fy-withdraw">
          {!withdrawOpen ? (
            <button type="button" className="fy-link" onClick={() => setWithdrawOpen(true)}>
              Withdraw this report (entered in error)
            </button>
          ) : (
            <>
              <input className="fy-input" placeholder="Reason, e.g. entered in error: not an SAE"
                value={withdrawReason} onChange={(e) => setWithdrawReason(e.target.value)} />
              <button type="button" className="fy-new-btn" onClick={() => withdraw(false)}
                disabled={withdrawReason.trim().length < 5}>Withdraw</button>
              <button type="button" className="fy-link" onClick={() => setWithdrawOpen(false)}>Cancel</button>
            </>
          )}
          {withdrawMsg && <span className="fy-hint">{withdrawMsg}</span>}
        </div>
      )}

      <div className={`fy-editing${formData._record_id ? " edit" : " new"}`}>
        {formData._record_id
          ? `Editing saved report #${formData._record_id}`
          : "New SAE report (unsaved)"}
      </div>

      <SectionCard icon={ClipboardList} num="I" title="Event identification">
        <div className="fy-grid-4">
          <div className="form-group">
            <label>1. Study ID</label>
            <input
              className="fy-input"
              value={formData.study_id}
              readOnly
            />
          </div>
          <div className="form-group">
            <label>2. Enrollment ID</label>
            <input className="fy-input" value={formData.enrollment_id} readOnly />
          </div>
          <div className="form-group">
            <label>3. Date of report</label>
            <DateField value={formData.report_date} onChange={(v) => set("report_date", v)}
              lim={lim} start={formData.onset_date} problem={fyProblem(formData, "report_date", lim)} />
          </div>
          <div className="form-group">
            <label>4. Report type</label>
            <Chips
              options={REPORT_TYPES}
              value={formData.report_type}
              onChange={(v) => set("report_type", v)}
            />
          </div>
        </div>
      </SectionCard>

      <SectionCard icon={Activity} num="II" title="Event description">
        {aeRows.length > 0 && (
          <div className="fy-block" style={{ marginBottom: 8 }}>
            <div className="form-group">
              <label>Prefill from a recorded adverse event (optional)</label>
              <select
                className="fy-input"
                defaultValue=""
                onChange={(e) => {
                  prefillFromAe(e.target.value);
                  e.target.value = "";
                }}
              >
                <option value="">Select a recorded AE to copy its term / grade / dates…</option>
                {aeRows.map((e, i) => (
                  <option key={i} value={i}>
                    {(e.description || e.definition_no)}
                    {e.grade ? ` — Grade ${e.grade}` : ""}
                    {e.start_date ? ` (${dateOnly(e.start_date)})` : ""}
                  </option>
                ))}
              </select>
              <small className="fy-hint">
                Only fills fields that are still blank — your edits are never overwritten.
              </small>
            </div>
          </div>
        )}
        {formData.linked_ae && (() => {
          const snap = formData.linked_ae;
          const now = findLinkedAeRow(aeRows, snap);
          const changed = now && String(now.grade ?? "") !== String(snap.grade ?? "");
          return (
            <div className="fy-linked-ae">
              <strong>Linked adverse event:</strong>{" "}
              {snap.description || snap.definition_no}
              {snap.grade ? ` — Grade ${snap.grade}` : ""}
              {snap.start_date ? ` (from ${snap.start_date})` : ""}.{" "}
              <button type="button" className="fy-link-btn" onClick={() => set("linked_ae", null)}>Unlink</button>
              {!now && aeRows.length > 0 && (
                <div className="fy-linked-ae-warn">This AE is no longer in the AE list as linked (edited or removed). The report keeps the copy saved here.</div>
              )}
              {changed && (
                <div className="fy-linked-ae-warn">The AE list now shows Grade {now.grade} for this event; this report was linked at Grade {snap.grade}.</div>
              )}
            </div>
          );
        })()}
        <div className="fy-block">
          <div className="form-group">
            <label>5. Diagnosis / Event term</label>
            <input
              className="fy-input"
              value={formData.diagnosis}
              onChange={(e) => set("diagnosis", e.target.value)}
              placeholder="Preferred medical term / diagnosis"
            />
          </div>
        </div>
        <div className="fy-grid-2">
          <div className="form-group">
            <label>6. Onset date &amp; time</label>
            <div className="fy-datetime">
              <div>
                <label>6 (a) Date</label>
                <DateField value={formData.onset_date} onChange={(v) => set("onset_date", v)}
                  lim={lim} kind="event" problem={fyProblem(formData, "onset_date", lim)} />
              </div>
              <div>
                <label>6 (b) Time</label>
                <Time24Input value={formData.onset_time} onChange={(v) => set("onset_time", v)} />
              </div>
            </div>
          </div>
          <div className="form-group">
            <label>7. End date &amp; time</label>
            <div className="fy-datetime">
              <div>
                <label>7 (a) Date</label>
                <DateField
                  value={formData.end_date}
                  onChange={(v) => set("end_date", v)}
                  lim={lim}
                  kind="end"
                  start={formData.onset_date}
                  problem={fyProblem(formData, "end_date", lim)}
                  disabled={endDisabled}
                />
              </div>
              <div>
                <label>7 (b) Time</label>
                <Time24Input
                  value={formData.end_time}
                  onChange={(v) => set("end_time", v)}
                  disabled={endDisabled}
                />
              </div>
            </div>
          </div>
        </div>
        <label className="fy-ongoing">
          <input
            type="checkbox"
            checked={!!formData.ongoing}
            onChange={(e) => {
              const on = e.target.checked;
              setIsSaved(false);
              setFormData((p) => ({
                ...p,
                ongoing: on,
                end_date: on ? "" : p.end_date,
                end_time: on ? "" : p.end_time,
              }));
            }}
          />
          8. Ongoing (event not yet ended)
        </label>
      </SectionCard>

      <SectionCard icon={ShieldAlert} num="III" title="Seriousness criteria">
        <p className="fy-note" style={{ marginTop: 0 }}>
          9. Seriousness criteria — check all that apply.
        </p>
        <div className="fy-check-grid">
          {SERIOUSNESS_OPTIONS.map((item) => {
            const on = formData.seriousness.includes(item);
            return (
              <label key={item} className={`fy-check${on ? " on" : ""}`}>
                <input
                  type="checkbox"
                  checked={on}
                  onChange={() => toggleSeriousness(item)}
                />
                {item}
              </label>
            );
          })}
        </div>
      </SectionCard>

      <SectionCard icon={HeartPulse} num="IV" title="Severity">
        <div className="form-group">
          <label>10. Severity</label>
        </div>
        <Chips
          options={SEVERITY_OPTIONS}
          value={formData.severity}
          onChange={(v) => set("severity", v)}
        />
        <small className="fy-hint">
          INC Neonatal Adverse Event Severity Scale (NAESS) — the same grade used by
          the AE detection tool.
        </small>
      </SectionCard>

      <SectionCard icon={Link2} num="V" title="Causality (relationship to oxygen intervention)">
        <div className="form-group">
          <label>11. Causality</label>
        </div>
        <div className={causalityOff ? "fy-dull" : undefined}>
          <Chips
            options={CAUSALITY_OPTIONS}
            value={formData.causality}
            onChange={(v) => set("causality", v)}
            disabled={causalityOff}
          />
        </div>
        {causalityHint && <small className="fy-hint">{causalityHint}</small>}
      </SectionCard>

      <SectionCard icon={Wrench} num="VI" title="Action taken">
        <div className="form-group">
          <label>12. Action taken</label>
        </div>
        <Chips
          options={ACTION_OPTIONS}
          value={formData.action_taken}
          onChange={(v) => set("action_taken", v)}
        />
      </SectionCard>

      <SectionCard icon={Activity} num="VII" title="Outcome">
        <div className="form-group">
          <label>13. Outcome</label>
        </div>
        <Chips
          options={OUTCOME_OPTIONS}
          value={formData.outcome}
          onChange={(v) => set("outcome", v)}
        />
        {isFatal(formData) && (
          <div className="form-group" style={{ marginTop: 16 }}>
            <label>13 (a) Did this SAE lead to the death?</label>
            <Chips
              options={["Yes", "No"]}
              value={formData.death_from_event}
              onChange={(v) => set("death_from_event", v)}
            />
            {formData.death_from_event === "No" ? (
              <small className="fy-hint fy-hint-warn">
                Remove Death and Fatal from this report, and file a separate SAE report for the death.
              </small>
            ) : (
              <small className="fy-hint">
                Reported as: <strong>{eventTitle(formData)}</strong>. One report covers both. If this SAE was
                already reported, use <strong>+ New report</strong>, type Follow-up or Final, within 24 hours of
                the death.
              </small>
            )}
          </div>
        )}
        {isFatal(formData) && (
          <div className="form-group" style={{ marginTop: 16, maxWidth: 280 }}>
            <label>13 (b) If fatal — date of death</label>
            <DateField
              value={formData.date_of_death}
              onChange={(v) => set("date_of_death", v)}
              lim={lim}
              start={formData.onset_date}
              problem={fyProblem(formData, "date_of_death", lim)
                || (formData.date_of_death && lim?.died && lim.end && formData.date_of_death.slice(0, 10) !== lim.end
                  ? `Form H / Helper 5 record the death on ${showYmd(lim.end)}: check which is right` : "")}
            />
          </div>
        )}
        {isFatal(formData) && (
          <div className="form-group" style={{ marginTop: 12 }}>
            <label>16.2 Cause of death, its possible relationship to the event, post-mortem findings</label>
            <textarea rows={3} value={formData.death_details}
              onChange={(e) => set("death_details", e.target.value)} />
          </div>
        )}
      </SectionCard>

      <SectionCard icon={FileText} num="VIII" title="Narrative">
        <div className="form-group">
          <label>14. Brief description of event, treatment given, and outcome</label>
          <textarea
            value={formData.narrative}
            onChange={(e) => set("narrative", e.target.value)}
            rows={6}
            placeholder="Describe the event chronologically, interventions, and current status…"
          />
          <div style={{ marginTop: 8 }}>
            <button type="button" className="fy-draft-btn" onClick={buildNarrative} disabled={building || !formData.enrollment_id}>
              {building ? "Building…" : "Build draft narrative"}
            </button>
          </div>
          <small className="fy-hint">
            Built from the saved forms in date order, with no names and no oxygen values. Fill the sections above first,
            then check and edit the draft before submitting.
          </small>
        </div>
      </SectionCard>

      <SectionCard icon={FileText} num="VIII-b" title="IEC report items">
        <div className="form-group">
          <label>15.4 Dechallenge / rechallenge</label>
          <textarea rows={2} value={formData.dechallenge}
            onChange={(e) => set("dechallenge", e.target.value)} />
          <small className="fy-hint">Standard wording pre-filled — change it only for an unusual case.</small>
        </div>
        {(isReportDelayed(formData) || formData.reporting_delay_reason) && (
          <div className="form-group">
            <label>15.9 Reason for the delay in reporting</label>
            <textarea rows={2} value={formData.reporting_delay_reason}
              onChange={(e) => set("reporting_delay_reason", e.target.value)} />
            {isReportDelayed(formData) && (
              <small className="fy-hint fy-hint-warn">The report date is more than 24 h after onset — initial SAE reports are due within 24 h.</small>
            )}
          </div>
        )}
        <div className="form-group">
          <label>16.3 Other relevant information (medical history, allergy, family history, special investigations)</label>
          <textarea rows={3} value={formData.other_relevant_info}
            onChange={(e) => set("other_relevant_info", e.target.value)} />
        </div>
        <div className="form-group">
          <label>20. Causality assessment by Sponsor / CRO</label>
          <div className={causalityOff ? "fy-dull" : undefined}>
            <Chips options={SPONSOR_CAUSALITY_OPTIONS} value={formData.sponsor_causality}
              onChange={(v) => set("sponsor_causality", v)} disabled={causalityOff} />
          </div>
          {causalityHint && <small className="fy-hint">{causalityHint}</small>}
        </div>
      </SectionCard>

      <SectionCard icon={UserRound} num="IX" title="Reporter information">
        <div className="fy-grid-3">
          <div className="form-group">
            <label>21. Reported by</label>
            <select
              className="fy-input"
              value={nameWithoutDr(formData.reporter_name) || ""}
              onChange={(e) => {
                const name = e.target.value;
                setIsSaved(false);
                setFormData((p) => ({
                  ...p,
                  reporter_name: name,
                  reporter_designation: getDesignation(name) || p.reporter_designation,
                }));
              }}
            >
              <option value="">Select…</option>
              {completedByNameList(assessors, formData.reporter_name).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label>21 (a) Designation</label>
            <input
              className="fy-input"
              value={formData.reporter_designation}
              onChange={(e) => set("reporter_designation", e.target.value)}
            />
          </div>
          <div className="form-group">
            <label>22. Contact no.</label>
            <input
              className="fy-input"
              value={formData.reporter_contact}
              onChange={(e) => set("reporter_contact", e.target.value)}
            />
          </div>
          <div className="form-group">
            <label>23. Date</label>
            <DateField
              value={formData.reporter_date}
              onChange={(v) => set("reporter_date", v)}
              lim={lim}
              start={formData.onset_date}
              problem={fyProblem(formData, "reporter_date", lim)}
            />
          </div>
        </div>
      </SectionCard>

      <SectionCard icon={BadgeCheck} num="X" title="Investigator verification">
        <div className="fy-grid-3">
          <div className="form-group">
            <label>24. Investigator name</label>
            <input
              className="fy-input"
              value={formData.investigator_name}
              onChange={(e) => set("investigator_name", e.target.value)}
            />
            <small className="fy-hint">The site PI fills in by default. Change it if someone else verifies. Enter the date when verified.</small>
          </div>
          <div className="form-group">
            <label>24 (a) Date</label>
            <DateField
              value={formData.investigator_date}
              onChange={(v) => set("investigator_date", v)}
              lim={lim}
              start={formData.onset_date}
              problem={fyProblem(formData, "investigator_date", lim)}
            />
          </div>
          <div className="form-group">
            <label>25. Site</label>
            <input
              className="fy-input"
              value={formData.site}
              readOnly
            />
          </div>
        </div>
      </SectionCard>

      <SectionCard icon={FileText} num="XI" title="IEC report (PGIMER-DSMC format)">
        <p className="fy-hint" style={{ marginTop: 0 }}>
          Generates the CDSCO / NDCT Rules 2019 SAE Reporting Form and the PI 24-hour
          covering letter as editable Word files, pre-filled from this report and the
          baby&rsquo;s study data. Blinded to the randomised oxygen arm. Trial / site
          details that have not been configured yet appear as{" "}
          <strong>[TO BE PROVIDED]</strong> blanks — complete them in Word before submitting.
        </p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button
            type="button"
            className="fy-new-btn"
            disabled={!formData._record_id || !!downloading}
            onClick={() => downloadDoc("report")}
          >
            {downloading === "report" ? "Generating…" : "Download SAE Reporting Form (.docx)"}
          </button>
          <button
            type="button"
            className="fy-new-btn"
            disabled={!formData._record_id || !!downloading}
            onClick={() => downloadDoc("covering_letter")}
          >
            {downloading === "covering_letter" ? "Generating…" : "Download PI covering letter (.docx)"}
          </button>
        </div>
        {!formData._record_id && (
          <small className="fy-hint">Save this report first to enable the downloads.</small>
        )}
      </SectionCard>

      {saveMessage && (
        <p className={`fy-save-msg${saveMessage.startsWith("❌") ? " err" : ""}`}>
          {saveMessage}
        </p>
      )}

      <FormNavBar
        backLabel="AE Form"
        nextLabel="SAE List"
        step={1}
        totalSteps={3}
        isSaved={isSaved}
        onBack={() =>
          navigate(`/adverse-events/${formData.enrollment_id || ""}`, {
            state: { enrollmentId: formData.enrollment_id },
          })
        }
        onSave={saveForm}
        onNext={async () => {
          if (!isSaved) {
            const ok = await saveForm();
            if (!ok) return;
          }
          navigate(`/sae-list/${formData.enrollment_id}`, {
            state: { enrollmentId: formData.enrollment_id },
          });
        }}
      />
    </form>
  );
}
