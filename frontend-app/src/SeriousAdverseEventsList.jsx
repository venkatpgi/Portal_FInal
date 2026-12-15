import React, { useState, useEffect, useRef } from "react";
import { useLocation, useNavigate, useParams } from "react-router-dom";
import api from "./api/axios";
import { NO_SAVED_FORM, rowVersionOf, withRowVersion, noteSavedVersion } from "./utils/rowVersion";
import { isSaeListComplete } from "./utils/formCompletion";
import "./styles/global.css";
import "./styles/FormComponents.css";
import "./styles/FormSAEList.css";
import DatePicker from "react-datepicker";
import "react-datepicker/dist/react-datepicker.css";
import { toDateOnlyValue, parseDateOnly } from "./utils/datetime";
import { dateProblem, dateBounds } from "./utils/safetyDates";
import useDateLimits from "./utils/useDateLimits";
import { fallbackCompletedByDesignation as getDesignation, withMannatLast, completedByNameList, nameWithoutDr } from "./utils/completedByDesignation";
import FormNavBar from "./components/FormNavBar";
import { usePatient } from "./context/PatientContext";
import { useFormProgress } from "./context/FormProgressContext";
import {
  Home,
  ListChecks,
  UserRound,
  Plus,
  Trash2,
  Maximize2,
  X,
} from "lucide-react";

function emptyToNull(v) {
  if (v === "" || v === undefined || v === null) return null;
  return v;
}

function dateOnly(v) {
  if (!v) return "";
  const m = String(v).match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : String(v);
}

function blankRow() {
  return {
    sae: "",
    definition_no: "",
    start_date: "",
    notification_24h: "",
    end_date: "",
    notify_initial: "",
    notify_10d: "",
    notify_resolution: "",
    ongoing: "",
    report_id: null,
  };
}

function BLANK(enrollmentId = "") {
  return {
    enrollment_id: enrollmentId,
    rows: [blankRow()],
    completed_by: "",
    designation: "",
    completion_date: "",
  };
}

function mapApiToForm(row) {
  const rows = Array.isArray(row.rows)
    ? row.rows.map((r) => ({
        sae: r?.sae || "",
        definition_no: r?.definition_no || "",
        start_date: dateOnly(r?.start_date),
        notification_24h: dateOnly(r?.notification_24h),
        end_date: dateOnly(r?.end_date),
        notify_initial: dateOnly(r?.notify_initial),
        notify_10d: dateOnly(r?.notify_10d),
        notify_resolution: dateOnly(r?.notify_resolution),
        ongoing: r?.ongoing || "",
        report_id: r?.report_id ?? null,
        row_id: r?.row_id || "",
      }))
    : [];
  return {
    ...BLANK(row.enrollment_id || ""),
    enrollment_id: row.enrollment_id || "",
    rows: rows.length ? rows : [blankRow()],
    completed_by: row.completed_by || "",
    designation: row.designation || "",
    completion_date: dateOnly(row.completion_date),
  };
}

// base = the rows as this page last loaded / saved them: the server merges
// row by row, so a co-worker's save in between is kept (list_merge.py).
function buildPayload(data, base = null) {
  return {
    enrollment_id: data.enrollment_id,
    base_rows: base,
    rows: (data.rows || []).map((r) => ({
      sae: emptyToNull(r.sae),
      definition_no: emptyToNull(r.definition_no),
      start_date: emptyToNull(r.start_date),
      notification_24h: emptyToNull(r.notification_24h),
      end_date: emptyToNull(r.end_date),
      notify_initial: emptyToNull(r.notify_initial),
      notify_10d: emptyToNull(r.notify_10d),
      notify_resolution: emptyToNull(r.notify_resolution),
      // PI 2026-12-04: no end date while ongoing; the SAE that led to a
      // death did not end ("Ongoing at death")
      ongoing: slDeathRow(r) ? null : slAtDeath(r) && !r.end_date ? "Ongoing at death"
        : r.ongoing === "Ongoing" && !r.end_date ? "Ongoing" : null,
      report_id: r.report_id ?? null,
      row_id: emptyToNull(r.row_id),
    })),
    completed_by: emptyToNull(data.completed_by),
    designation: emptyToNull(data.designation),
    completion_date: emptyToNull(data.completion_date),
  };
}

// SAE list dates (PI 2026-12-04; utils/safetyDates.js = server
// safety_dates.SAE_LIST_RULES): start date between birth and the end of stay;
// end and notification dates not before the start date; none in the future.
const SL_RULES = [
  ["start_date", "Start date", "event", null],
  ["end_date", "End date", "end", "start_date"],
  ["notification_24h", "24-h notification", "paper", "start_date"],
  ["notify_initial", "Initial notification", "paper", "start_date"],
  ["notify_10d", "14-day notification", "paper", "start_date"],
  ["notify_resolution", "Resolution notification", "paper", "start_date"],
];
const slDeathRow = (row) => String(row?.sae || "").trim().toLowerCase() === "death";
const slAtDeath = (row) => !slDeathRow(row) && (/, death$/i.test(String(row?.sae || "").trim()) || row?.ongoing === "Ongoing at death");
const slProblem = (row, field, lim) => {
  if (field === "end_date" && row?.end_date && slDeathRow(row)) return "Death has no end date: leave it empty";
  if (field === "end_date" && row?.end_date && slAtDeath(row)) return "Led to the death: leave it empty (ongoing at death)";
  if (field === "end_date" && row?.end_date && row?.ongoing === "Ongoing") return "Ticked ongoing: remove the end date";
  const rule = SL_RULES.find(([f]) => f === field);
  if (!rule) return "";
  const [, , kind, startField] = rule;
  return dateProblem(row?.[field], lim, { kind, start: startField ? row?.[startField] : "" });
};

function DateField({ value, onChange, disabled = false, lim = null, kind = "paper", start = "", problem = "" }) {
  const { minDate, maxDate } = dateBounds(lim, { kind, start });
  return (
    <div className="sl-date-wrap">
      <DatePicker
        selected={value ? parseDateOnly(value) : null}
        onChange={(date) => {
          // Typing "30/10/2" gives year 2 before the year is finished; wait for a full year.
          if (date && date.getFullYear() < 2000) return;
          onChange(date ? toDateOnlyValue(date) : "");
        }}
        dateFormat="dd/MM/yyyy"
        placeholderText="DD/MM/YYYY"
        className="sl-input"
        disabled={disabled}
        minDate={minDate ? parseDateOnly(minDate) : null}
        maxDate={maxDate ? parseDateOnly(maxDate) : null}
        portalId="root"
        popperPlacement="bottom-start"
        popperClassName="sl-datepicker-popper"
      />
      {problem && <div className="sl-date-problem">{problem}</div>}
    </div>
  );
}

function ExpandableText({ value, onChange, placeholder, title = "Full text" }) {
  const [open, setOpen] = useState(false);
  const long = (value || "").length > 80 || (value || "").includes("\n");

  return (
    <div className="sl-expand-cell">
      <textarea
        className="sl-cell-ta"
        rows={2}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={placeholder}
        title={value || placeholder}
      />
      <button
        type="button"
        className={`sl-expand-btn${long ? " hot" : ""}`}
        title="View / edit full text"
        onClick={() => setOpen(true)}
      >
        <Maximize2 size={13} />
      </button>
      {open && (
        <div className="sl-modal-backdrop" onClick={() => setOpen(false)}>
          <div className="sl-modal" role="dialog" aria-modal="true" onClick={(e) => e.stopPropagation()}>
            <div className="sl-modal-head">
              <h4>{title}</h4>
              <button type="button" className="sl-modal-close" onClick={() => setOpen(false)}>
                <X size={16} />
              </button>
            </div>
            <textarea
              className="sl-modal-ta"
              value={value}
              onChange={(e) => onChange(e.target.value)}
              placeholder={placeholder}
              autoFocus
            />
            <div className="sl-modal-foot">
              <span className="sl-modal-hint">{(value || "").length} characters</span>
              <button type="button" className="sl-modal-done" onClick={() => setOpen(false)}>
                Done
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function SectionCard({ icon: Icon, title, children }) {
  return (
    <section className="sl-card">
      <div className="sl-card-header">
        {Icon && <Icon size={18} className="sl-sec-icon" />}
        <h3>{title}</h3>
      </div>
      <div className="sl-card-body">{children}</div>
    </section>
  );
}

export default function SeriousAdverseEventsList() {
  const location = useLocation();
  const navigate = useNavigate();
  const { enrollmentId: routeId } = useParams();
  const { patientData } = usePatient();
  const { markFormCompleted, unmarkFormCompleted } = useFormProgress();
  // Green tick = key items + sign-off (utils/formCompletion), checked against
  // the stored record on load and after each save — not "a save happened".
  const syncTick = (data) => {
    if (isSaeListComplete(data)) markFormCompleted("sae_list");
    else unmarkFormCompleted("sae_list");
  };

  const [formData, setFormData] = useState(() => BLANK());
  const lim = useDateLimits(formData.enrollment_id);   // {dob, end, died, today}
  const baseRowsRef = useRef(null);   // rows as last loaded / saved (null = not loaded yet)
  // Saved copy this page holds; with a failed load it stays NO_SAVED_FORM and the
  // server refuses to replace a saved list this page never saw (utils/rowVersion.js).
  const rowVersionRef = useRef(NO_SAVED_FORM);
  const [isSaved, setIsSaved] = useState(false);
  const [saveMessage, setSaveMessage] = useState("");
  const [assessors, setAssessors] = useState([]);
  const [siteName, setSiteName] = useState("");

  const set = (field, value) => {
    setIsSaved(false);
    setFormData((p) => ({ ...p, [field]: value }));
  };

  const updateRow = (index, field, value) => {
    setIsSaved(false);
    setFormData((p) => {
      const rows = [...(p.rows || [])];
      rows[index] = { ...rows[index], [field]: value };
      if (field === "ongoing" && value) rows[index].end_date = "";
      return { ...p, rows };
    });
  };

  const addRow = () => {
    setIsSaved(false);
    setFormData((p) => ({ ...p, rows: [...(p.rows || []), blankRow()] }));
  };

  const removeRow = (index) => {
    setIsSaved(false);
    setFormData((p) => {
      const next = (p.rows || []).filter((_, i) => i !== index);
      return { ...p, rows: next.length ? next : [blankRow()] };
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
        if (resolvedSite) setSiteName(resolvedSite);
      })
      .catch(() => {});

    api
      .get(`/sae-list/${encodeURIComponent(id)}`)
      .then((res) => {
        setListLoaded(true);
        rowVersionRef.current = rowVersionOf(res.data && res.data.enrollment_id ? res.data : null);
        if (!res.data || !res.data.enrollment_id) { baseRowsRef.current = []; return; }
        baseRowsRef.current = res.data.rows || [];
        const mapped = mapApiToForm(res.data);
        setFormData(mapped);
        syncTick(mapped);
        setIsSaved(true);
      })
      .catch((err) => {
        if (err?.response?.status === 404) { baseRowsRef.current = []; setListLoaded(true); return; }
        console.error("Failed to load SAE list", err);
      });
  }, [routeId, patientData, location.state]);

  // A baby who died: a draft row, saved only if staff save it.
  const [listLoaded, setListLoaded] = useState(false);
  const deathRowAdded = useRef(false);
  useEffect(() => {
    const eid = formData.enrollment_id;
    if (!eid || !listLoaded || deathRowAdded.current) return;
    api.get(`/enrollment/${encodeURIComponent(eid)}/death-status`)
      .then((res) => {
        if (!res.data?.needs_list || deathRowAdded.current) return;
        deathRowAdded.current = true;
        setIsSaved(false);
        setFormData((p) => ({
          ...p,
          rows: [...(p.rows || []).filter((r) => r.sae || r.definition_no || r.start_date),
            { ...blankRow(), sae: res.data.list_term, start_date: res.data.date || "" }],
        }));
      })
      .catch(() => {});
  }, [formData.enrollment_id, listLoaded]);

  useEffect(() => {
    const site = siteName || patientData?.site_name || patientData?.site || "";
    if (!site) {
      setAssessors([]);
      return;
    }
    api
      .get(`/sites/${encodeURIComponent(site)}/screeners`)
      .then((r) => setAssessors(withMannatLast(Array.isArray(r.data) ? r.data : [])))
      .catch(() => setAssessors([]));
  }, [siteName, patientData?.site_name, patientData?.site]);

  const saveForm = async () => {
    if (!formData.enrollment_id) {
      setSaveMessage("❌ Enrollment ID is required");
      return false;
    }
    const bad = (formData.rows || []).flatMap((r, i) => SL_RULES
      .map(([f, label]) => (slProblem(r, f, lim) ? `SAE ${i + 1} ${label.toLowerCase()} (${slProblem(r, f, lim).toLowerCase()})` : ""))
      .filter(Boolean));
    const signedWhy = dateProblem(formData.completion_date, lim, { kind: "paper" });
    if (signedWhy) bad.push(`"Form completed" date (${signedWhy.toLowerCase()})`);
    if (bad.length) {
      setSaveMessage(`❌ Check the dates: ${bad.join("; ")}`);
      setTimeout(() => setSaveMessage(""), 6000);
      return false;
    }
    try {
      const res = await api.post("/sae-list/", buildPayload(formData, baseRowsRef.current), withRowVersion(rowVersionRef));
      noteSavedVersion(rowVersionRef, res);
      baseRowsRef.current = res.data?.rows || [];
      const saved = mapApiToForm(res.data);
      setFormData(saved);
      syncTick(saved);
      setIsSaved(true);
      setSaveMessage("✅ SAE list saved");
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

  return (
    <form
      className="screening-form form-sael-page"
      onSubmit={async (e) => {
        e.preventDefault();
        const ok = await saveForm();
        if (ok) navigate("/dashboard");
      }}
    >
      <div className="form-header-action-row">
        <div className="form-header-title-area">
          <div className="form-breadcrumb">
            <Home size={12} /> SAE LIST
          </div>
          <h1 className="form-main-title">SAE Listing</h1>
          <p className="form-main-subtitle">
            List of serious adverse events with 24-hour and detailed notification dates
          </p>
        </div>
        <div className="form-header-meta-area">
          <div className="screening-id-badge">
            <span className="id-label">Enrollment ID</span>
            <span className="id-val">{formData.enrollment_id || "—"}</span>
          </div>
        </div>
      </div>

      <SectionCard icon={ListChecks} title="List of serious adverse events">
        <p className="sl-note" style={{ marginTop: 0 }}>
          Add one card per SAE. Fill dates for start, 24-hour notification, end, then the three
          detailed notification dates.
        </p>

        {(formData.rows || []).length === 0 ? (
          <div className="sl-empty">No SAEs yet — click Add SAE</div>
        ) : (
          <div className="sl-event-list">
            {formData.rows.map((row, i) => (
              <article key={i} className="sl-event-card">
                <div className="sl-event-head">
                  <span className="sl-event-num">SAE {i + 1}</span>
                  <button
                    type="button"
                    className="sl-del"
                    title="Remove this SAE"
                    onClick={() => removeRow(i)}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>

                <div className="sl-event-grid">
                  <div className="form-group sl-span-2">
                    <label>1. SAE</label>
                    <ExpandableText
                      value={row.sae}
                      onChange={(v) => updateRow(i, "sae", v)}
                      placeholder="SAE description / term"
                      title={`SAE #${i + 1}`}
                    />
                    {row.report_id && <div className="sl-report-ref">Filed in Form Y report #{row.report_id}</div>}
                    {String(row.sae || "").trim().toLowerCase() === "death" && (() => {
                      // PI 2026-12-04: the draft "Death" row duplicates the SAE that led to the death
                      const fatal = (formData.rows || []).find((r) => /, death$/i.test(String(r.sae || "").trim()));
                      return fatal ? (
                        <div className="sl-date-problem">
                          This draft “Death” row is the same death as “{fatal.sae}”. Copy any dates you need into
                          that row, then delete this one.
                        </div>
                      ) : null;
                    })()}
                  </div>
                  <div className="form-group">
                    <label>2. Definition number</label>
                    <input
                      className="sl-input"
                      value={row.definition_no}
                      onChange={(e) => updateRow(i, "definition_no", e.target.value)}
                      placeholder="No."
                    />
                  </div>
                </div>

                <div className="sl-event-block">
                  <div className="sl-event-block-title">Key dates</div>
                  <div className="sl-event-grid">
                    <div className="form-group">
                      <label>3. Start date</label>
                      <DateField
                        value={row.start_date}
                        onChange={(v) => updateRow(i, "start_date", v)}
                        lim={lim}
                        kind="event"
                        
                        problem={slProblem(row, "start_date", lim)}
                      />
                    </div>
                    <div className="form-group">
                      <label>4. Date of 24-h notification</label>
                      <DateField
                        value={row.notification_24h}
                        onChange={(v) => updateRow(i, "notification_24h", v)}
                        lim={lim}
                        kind="paper"
                        start={row.start_date}
                        problem={slProblem(row, "notification_24h", lim)}
                      />
                    </div>
                    <div className="form-group">
                      <label>5. End date</label>
                      {slDeathRow(row) && !row.end_date ? (
                        <div className="sl-end-na">Not applicable (death)</div>
                      ) : slAtDeath(row) && !row.end_date ? (
                        <div className="sl-at-death">Ongoing at death</div>
                      ) : (
                        <>
                          <DateField
                            value={row.end_date}
                            onChange={(v) => updateRow(i, "end_date", v)}
                            lim={lim}
                            kind="end"
                            start={row.start_date}
                            disabled={row.ongoing === "Ongoing"}
                            problem={slProblem(row, "end_date", lim)}
                          />
                          {!slAtDeath(row) && !slDeathRow(row) && (
                            <label className="sl-ongoing">
                              <input type="checkbox" checked={row.ongoing === "Ongoing"}
                                onChange={(e) => updateRow(i, "ongoing", e.target.checked ? "Ongoing" : "")} />
                              Ongoing
                            </label>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                </div>

                <div className="sl-event-block">
                  <div className="sl-event-block-title">Dates of detailed notification</div>
                  <div className="sl-event-grid">
                    <div className="form-group">
                      <label>6 (a) Initial</label>
                      <DateField
                        value={row.notify_initial}
                        onChange={(v) => updateRow(i, "notify_initial", v)}
                        lim={lim}
                        kind="paper"
                        start={row.start_date}
                        problem={slProblem(row, "notify_initial", lim)}
                      />
                    </div>
                    <div className="form-group">
                      <label>6 (b) 14 days</label>
                      <DateField
                        value={row.notify_10d}
                        onChange={(v) => updateRow(i, "notify_10d", v)}
                        lim={lim}
                        kind="paper"
                        start={row.start_date}
                        problem={slProblem(row, "notify_10d", lim)}
                      />
                    </div>
                    <div className="form-group">
                      <label>6 (c) Resolution</label>
                      <DateField
                        value={row.notify_resolution}
                        onChange={(v) => updateRow(i, "notify_resolution", v)}
                        lim={lim}
                        kind="paper"
                        start={row.start_date}
                        problem={slProblem(row, "notify_resolution", lim)}
                      />
                    </div>
                  </div>
                </div>
              </article>
            ))}
          </div>
        )}

        <div className="sl-toolbar">
          <button type="button" className="sl-add" onClick={addRow}>
            <Plus size={14} style={{ marginRight: 6, verticalAlign: -2 }} />
            Add SAE
          </button>
        </div>
      </SectionCard>

      <SectionCard icon={UserRound} title="Form completed by">
        <div className="sl-grid-3">
          <div className="form-group">
            <label>Name of person filling this form</label>
            <select
              className="sl-input"
              value={nameWithoutDr(formData.completed_by) || ""}
              onChange={(e) => {
                const name = e.target.value;
                setIsSaved(false);
                setFormData((p) => ({
                  ...p,
                  completed_by: name,
                  designation: getDesignation(name) || p.designation,
                }));
              }}
            >
              <option value="">Select…</option>
              {completedByNameList(assessors, formData.completed_by).map((n) => (
                <option key={n} value={n}>
                  {n}
                </option>
              ))}
            </select>
          </div>
          <div className="form-group">
            <label>Designation</label>
            <input
              className="sl-input"
              value={formData.designation}
              onChange={(e) => set("designation", e.target.value)}
            />
          </div>
          <div className="form-group">
            <label>Date</label>
            <DateField
              value={formData.completion_date}
              onChange={(v) => set("completion_date", v)}
              lim={lim}
              kind="paper"
              problem={dateProblem(formData.completion_date, lim, { kind: "paper" })}
            />
          </div>
        </div>
      </SectionCard>

      {saveMessage && (
        <p className={`sl-save-msg${saveMessage.startsWith("❌") ? " err" : " ok"}`}>
          {saveMessage}
        </p>
      )}

      <FormNavBar
        backLabel="AE List"
        nextLabel="Done"
        step={3}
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
          navigate("/dashboard");
        }}
      />
    </form>
  );
}
