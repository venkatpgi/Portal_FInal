import PortalDateInput from "../PortalDateInput";
// Follow-up calendar (Form H H12.6, PI 2026-11-19). When the baby leaves
// alive, book a date with the family for each Form I checkpoint still to
// come (36 / 40 / 44 wk PMA, window ± 2 days), or record why no date could
// be fixed. Server rules: backend/followup_booking.py. The calendar is built
// from the SAVED Form H, so an unsaved outcome / discharge date is saved
// first. Only the NEXT checkpoint must be booked (PI 2026-12-05): 36 wk at
// discharge, 40 wk at the 36 wk assessment, 44 wk at the 40 wk assessment
// (server: row.required / row.book_at). Submit of Form H waits until the
// required one is booked (onStatus(false)).
import React, { useCallback, useEffect, useState } from "react";
import api from "../../api/axios";
import { useAuth } from "../../context/AuthContext";
import { CollapsibleCard } from "./FormHFields";
import { formatDateToDDMMYYYY } from "../../utils/datetime";

export const ALIVE_OUTCOMES = [
  "Discharged",
  "Back referred",
  "Discharged home on request",
  "Left Against Medical Advice",
];

const fmt = (iso) => formatDateToDDMMYYYY(iso) || "";

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const dayLabel = (iso) => {
  const d = new Date(`${String(iso).slice(0, 10)}T00:00:00`);
  const wd = d.toLocaleDateString("en-GB", { weekday: "short" });
  const date = formatDateToDDMMYYYY(iso);
  return date ? `${wd} ${date}` : wd;
};

/** Post-discharge booking — not the NICU-assessment mode (that is on in-nicu rows only). */
const BOOKING_MODES = ["Clinic visit", "Telephone"];

const STATE_TEXT = {
  done: "Done on Form I",
  ended: "Follow-up ended (death or consent withdrawn)",
  no_discharge_date: "Enter the discharge date first",
};

// PI 2026-12-05: a later check-up is booked at the previous one's assessment
const lockedText = (r) =>
  `Not needed now: book it at the ${r.locked_reason || "previous"} wk assessment`;

const toItem = (r) => {
  let nicu_status = r.nicu_status || "";
  if (r.form_i_done || r.completed_source === "form_i") {
    nicu_status = "completed";
  } else if (r.nicu_satisfied && nicu_status !== "incomplete") {
    nicu_status = "completed";
  }
  return {
    checkpoint: r.checkpoint,
    booked_date: r.booked_date ? String(r.booked_date).slice(0, 10) : "",
    mode: r.mode || "",
    not_booked_reason: r.not_booked_reason || "",
    not_booked_other: r.not_booked_other || "",
    nicu_status,
  };
};

const isGreenComplete = (r, it) =>
  r.state === "done" || r.form_i_done
  || (it?.nicu_status === "completed" && (r.nicu_satisfied || r.completed_source === "calendar"));

const completeLabel = (r) => {
  if (r.form_i_done || r.completed_source === "form_i") {
    const meth = r.form_i_method ? ` (${r.form_i_method})` : "";
    return `Completed — auto-filled from Form I${meth}`;
  }
  if (r.mode === "Assessed in NICU" || r.completed_source === "calendar") {
    return `Completed — assessed in NICU (${fmt(r.due)})`;
  }
  return "Completed";
};

const rowFilled = (it, r) => {
  if (r.state === "done" || r.form_i_done || isGreenComplete(r, it)) {
    return true;
  }
  if (r.state === "in_nicu") {
    return !!r.nicu_satisfied || it?.nicu_status === "completed";
  }
  if (r.state === "bookable") {
    return !!(it && (it.booked_date ? it.mode : it.not_booked_reason
      && (it.not_booked_reason !== "Other" || it.not_booked_other.trim())));
  }
  return true;
};

export default function FollowupCalendar({ enrollmentId, outcome, dischargeDate, saveFormH, savedCount, onStatus }) {
  const { user } = useAuth() || {};
  const [cal, setCal] = useState(null);
  const [items, setItems] = useState({});
  const [msg, setMsg] = useState("");
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(true);
  const [clinicEdit, setClinicEdit] = useState(null);

  const role = (user?.role || "").toLowerCase();
  const canSetClinic = ["superadmin", "site_pi", "site_scientist", "project_scientist", "global_scientist"].includes(role);
  const alive = ALIVE_OUTCOMES.includes(outcome);

  const load = useCallback(async () => {
    if (!enrollmentId) return;
    try {
      const res = await api.get(`/followup-bookings/${enrollmentId}`);
      setCal(res.data);
      setItems(Object.fromEntries((res.data.rows || []).map((r) => [r.checkpoint, toItem(r)])));
    } catch (err) {
      setCal(null);
    }
  }, [enrollmentId]);

  // Reload after every Form H save (main Save button too), so the
  // "not saved yet" banner clears once the outcome / discharge date is saved.
  useEffect(() => { load(); }, [load, savedCount]);

  // Saved Form H differs from what is on screen: the calendar is stale.
  // Not randomised (or born before the trial start): no calendar, never "stale".
  const notTrialBaby = !!(cal && cal.randomised === false);
  const stale = alive && cal && !notTrialBaby && (cal.outcome !== outcome
    || String(cal.left_on || "").slice(0, 10) !== String(dischargeDate || "").slice(0, 10));

  const savableRows = (cal?.rows || []).filter((r) => r.state === "bookable" || r.state === "in_nicu");
  const bookable = savableRows; // rows nurses can save (post-discharge booking + NICU completed)
  const savedComplete = !!(cal && cal.applies && cal.complete);

  useEffect(() => {
    if (!onStatus) return;
    if (!alive || notTrialBaby) onStatus(true);
    else onStatus(!!(cal && cal.applies && !stale && savedComplete));
  }, [alive, notTrialBaby, cal, stale, savedComplete, onStatus]);

  if (!alive) return null;

  const set = (wk, patch) => setItems((prev) => ({ ...prev, [wk]: { ...prev[wk], ...patch } }));

  const syncFormH = async () => {
    setBusy(true);
    setMsg("");
    const ok = await saveFormH();
    if (ok !== false) await load();
    setBusy(false);
  };

  const save = async () => {
    setBusy(true);
    setMsg("");
    try {
      const res = await api.put(`/followup-bookings/${enrollmentId}`, {
        items: savableRows.map((r) => ({ checkpoint: r.checkpoint, ...(items[r.checkpoint] || {}) })),
      });
      setCal(res.data);
      setItems(Object.fromEntries((res.data.rows || []).map((r) => [r.checkpoint, toItem(r)])));
      setMsg(res.data.complete
        ? "✅ Follow-up saved. The Site PI and Site Scientists are emailed."
        : "✅ Saved. Some checkpoints still need a date or a reason.");
    } catch (err) {
      setMsg(`❌ ${err?.response?.data?.detail || "Could not save the follow-up dates."}`);
    } finally {
      setBusy(false);
    }
  };

  const slip = async () => {
    try {
      const res = await api.get(`/followup-bookings/${enrollmentId}/slip.pdf`, { responseType: "blob" });
      const url = URL.createObjectURL(new Blob([res.data], { type: "application/pdf" }));
      window.open(url, "_blank", "noopener");
      setTimeout(() => URL.revokeObjectURL(url), 60000);
    } catch (err) {
      setMsg("❌ Could not make the parent slip.");
    }
  };

  const saveClinic = async () => {
    try {
      await api.put(`/followup-bookings/clinic/${encodeURIComponent(cal.site)}`, clinicEdit);
      setClinicEdit(null);
      await load();   // clinic days change the suggestions
    } catch (err) {
      setMsg(`❌ ${err?.response?.data?.detail || "Could not save the clinic details."}`);
    }
  };

  const summary = !cal ? "Loading" : stale ? "Save Form H" : !cal.applies ? "—"
    : savableRows.length === 0 ? "Nothing to book" : savedComplete ? "Booked" : "To book";
  const statusClass = savedComplete && !stale ? "yes" : "empty";
  const completionTone = cal && cal.applies
    ? (savedComplete && !stale ? "complete" : "incomplete")
    : undefined;
  const clinic = cal?.clinic || {};

  return (
    <CollapsibleCard
      code="H12.6"
      title="Follow-up calendar (Form I visits)"
      icon="📅"
      accentColor="bg-emerald-500"
      summary={summary}
      statusClass={statusClass}
      completionTone={completionTone}
      open={open}
      onToggle={() => setOpen(!open)}
    >
      <div className="fu-cal">
        <p className="field-note">
          For each PMA checkpoint: mark <strong>Completed</strong> if Form I was done in the NICU before
          discharge; otherwise book the next visit{(cal?.clinic_weekdays || []).length > 0 ? ` (clinic ${cal.clinic_weekdays.join("/")})` : ""} inside the window
          (± {cal?.window_days ?? 2} days) or record why no date could be fixed. Only the next
          check-up needs a date now: 36 wk at discharge, 40 wk at the 36 wk assessment, 44 wk at the
          40 wk assessment (come back here to book it). Form H cannot submit until the next one is booked.
        </p>

        {stale && (
          <div className="fu-cal-warn">
            The outcome or discharge date on screen is not saved yet; the dates below depend on it.
            <button type="button" className="fu-cal-btn" disabled={busy} onClick={syncFormH}>
              Save Form H and update
            </button>
          </div>
        )}

        {cal && !cal.applies && !stale && <p className="field-note">{cal.why}</p>}

        {cal && cal.applies && !stale && (
          <>
            <div className="fu-cal-table" role="table">
              <div className="fu-cal-row fu-cal-head" role="row">
                <span>Checkpoint</span>
                <span>Date (window)</span>
                <span>Booking</span>
              </div>
              {cal.rows.map((r) => {
                const it = items[r.checkpoint] || toItem(r);
                const isBookable = r.state === "bookable";
                const inNicu = r.state === "in_nicu";
                const greenComplete = isGreenComplete(r, it);
                const needsAction = (isBookable || inNicu) && !greenComplete;
                const missing = needsAction && !rowFilled(it, r);
                const incompleteMarked = inNicu && it.nicu_status === "incomplete" && !greenComplete;
                return (
                  <div className={`fu-cal-row${missing ? " fu-cal-missing" : ""}${
                    greenComplete ? " fu-cal-row--complete" : ""
                  }${incompleteMarked ? " fu-cal-row--incomplete" : ""}`}
                    role="row" key={r.checkpoint}>
                    <span className="fu-cal-wk">
                      <span className="fu-cal-wk-badge">{r.checkpoint}</span>
                      <span className="fu-cal-wk-label">wk PMA</span>
                    </span>
                    <span className="fu-cal-window">
                      <span className="fu-cal-window-due">{fmt(r.due)}</span>
                      <span className="fu-cal-window-range">
                        {fmt(r.window_from)} – {fmt(r.window_to)}
                      </span>
                    </span>
                    {greenComplete ? (
                      <div className="fu-cal-complete-box" style={{ gridColumn: "3 / span 2" }}>
                        <span className="fu-cal-complete-badge">Completed</span>
                        <span className="fu-cal-complete-detail">{completeLabel(r)}</span>
                      </div>
                    ) : inNicu ? (
                      <span className="fu-cal-nicu" style={{ gridColumn: "3 / span 2" }}>
                        <p className="fu-cal-nicu-hint">
                          Assess on <strong>Form I</strong> in the NICU before the baby leaves. Form I saves
                          here as <strong>Completed</strong> automatically; otherwise tap Completed or Incomplete.
                        </p>
                        <div className="fu-cal-pills">
                          <button
                            type="button"
                            className={`fu-cal-pill fu-cal-pill--complete${
                              it.nicu_status === "completed" ? " is-on" : ""
                            }`}
                            onClick={() => set(r.checkpoint, {
                              nicu_status: "completed",
                              booked_date: String(r.due).slice(0, 10),
                              mode: "Assessed in NICU",
                              not_booked_reason: "",
                              not_booked_other: "",
                            })}
                          >
                            Completed
                          </button>
                          <button
                            type="button"
                            className={`fu-cal-pill fu-cal-pill--incomplete${
                              it.nicu_status === "incomplete" ? " is-on" : ""
                            }`}
                            onClick={() => set(r.checkpoint, {
                              nicu_status: "incomplete",
                              booked_date: "",
                              mode: "",
                            })}
                          >
                            Incomplete
                          </button>
                        </div>
                        {it.nicu_status === "incomplete" && (
                          <small className="fu-cal-incomplete-note">
                            Marked incomplete — complete Form I and tap Completed, or save Incomplete as a reminder.
                          </small>
                        )}
                      </span>
                    ) : isBookable ? (
                      <div className="fu-cal-book" style={{ gridColumn: "3 / span 2" }}>
                        <div className="fu-cal-book-grid">
                          <div className="fu-cal-book-block">
                            <span className="fu-cal-field-label">Booked date</span>
                            <PortalDateInput
                              className="fu-cal-date-input"
                              aria-label={`${r.checkpoint} wk booked date`}
                              value={it.booked_date}
                              min={String(r.earliest).slice(0, 10)}
                              max={String(r.latest).slice(0, 10)}
                              onChange={(e) => set(r.checkpoint, { booked_date: e.target.value })}
                            />
                            {r.problem && r.problem !== "not booked" && (
                              <div className="fu-cal-field-error">{r.problem}</div>
                            )}
                            {r.book_at && !it.booked_date && !it.not_booked_reason && (
                              <div className="fu-cal-later">
                                Not needed now: book it at the {r.book_at} wk assessment (or now, if the family wishes).
                              </div>
                            )}
                            {r.required && !it.booked_date && !it.not_booked_reason && (
                              <div className="fu-cal-field-error">Book this date now (next check-up).</div>
                            )}
                          </div>
                          {(r.clinic_days || []).length > 0 && (
                            <div className="fu-cal-book-block fu-cal-book-block--slots">
                              <span className="fu-cal-field-label">
                                Clinic slots
                                {(cal.clinic_weekdays || []).length > 0 && (
                                  <span className="fu-cal-field-hint">
                                    {cal.clinic_weekdays.join(" · ")}
                                  </span>
                                )}
                              </span>
                              <div className="fu-cal-slot-row">
                                {r.clinic_days.map((d) => {
                                  const iso = String(d).slice(0, 10);
                                  const on = it.booked_date === iso && it.mode === "Clinic visit";
                                  return (
                                    <button
                                      type="button"
                                      key={iso}
                                      className={`fu-cal-slot${on ? " is-selected" : ""}`}
                                      onClick={() => set(r.checkpoint, { booked_date: iso, mode: "Clinic visit" })}
                                    >
                                      {dayLabel(iso)}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          )}
                          {(cal.clinic_weekdays || []).length > 0 && (r.clinic_days || []).length === 0 && (
                            <p className="fu-cal-soft-note">
                              No {cal.clinic_weekdays.join(" / ")} clinic in this window — pick a date above or
                              use Telephone.
                            </p>
                          )}
                          {it.booked_date ? (
                            <div className="fu-cal-book-block">
                              <span className="fu-cal-field-label">How</span>
                              <div className="fu-cal-mode-row">
                                {BOOKING_MODES.map((m) => (
                                  <button
                                    type="button"
                                    key={m}
                                    className={`fu-cal-mode${it.mode === m ? " is-selected" : ""}`}
                                    onClick={() => set(r.checkpoint, { mode: m })}
                                  >
                                    {m}
                                  </button>
                                ))}
                              </div>
                            </div>
                          ) : (
                            <div className="fu-cal-book-block fu-cal-book-block--reason">
                              <span className="fu-cal-field-label">No date fixed?</span>
                              <select
                                className="fu-cal-select"
                                aria-label={`${r.checkpoint} wk reason not booked`}
                                value={it.not_booked_reason}
                                onChange={(e) => set(r.checkpoint, { not_booked_reason: e.target.value })}
                              >
                                <option value="">Select a reason…</option>
                                {cal.reasons.map((x) => <option key={x} value={x}>{x}</option>)}
                              </select>
                              {it.not_booked_reason === "Other" && (
                                <input
                                  className="fu-cal-text"
                                  placeholder="Brief reason"
                                  value={it.not_booked_other}
                                  onChange={(e) => set(r.checkpoint, { not_booked_other: e.target.value })}
                                />
                              )}
                            </div>
                          )}
                          {it.booked_date && it.mode === "Clinic visit" && (cal.clinic_weekdays || []).length > 0
                            && (r.clinic_days || []).every((d) => String(d).slice(0, 10) !== it.booked_date) && (
                            <p className="fu-cal-soft-note fu-cal-soft-note--warn">
                              This date is not a routine clinic day — confirm with the clinic.
                            </p>
                          )}
                        </div>
                      </div>
                    ) : (
                      <span className="fu-cal-state">
                        {r.state === "locked" ? lockedText(r) : (STATE_TEXT[r.state] || r.state)}
                      </span>
                    )}
                  </div>
                );
              })}
            </div>

            <div className="fu-cal-actions">
              {bookable.length > 0 && (
                <button type="button" className="fu-cal-btn" disabled={busy} onClick={save}>
                  Save follow-up dates
                </button>
              )}
              {bookable.length > 0 && savedComplete && (
                <button type="button" className="fu-cal-btn fu-cal-btn--light" onClick={slip}>
                  Print parent slip
                </button>
              )}
            </div>

            <div className="fu-cal-clinic">
              <strong>On the parent slip:</strong>{" "}
              {clinic.place || clinic.phone
                ? `${clinic.place || "place not set"}${clinic.days_times ? `, ${clinic.days_times}` : ""}; phone ${clinic.phone || "not set"}`
                : "clinic place and phone not set yet (blank lines are printed)."}
              {canSetClinic && !clinicEdit && (
                <button type="button" className="fu-cal-link"
                  onClick={() => setClinicEdit({ place: clinic.place || "", days_times: clinic.days_times || "",
                    phone: clinic.phone || "", weekdays: clinic.weekdays || [] })}>
                  Edit for the site
                </button>
              )}
              {clinicEdit && (
                <div className="fu-cal-clinic-edit">
                  <input placeholder="Where (clinic name, block, floor)" value={clinicEdit.place}
                    onChange={(e) => setClinicEdit({ ...clinicEdit, place: e.target.value })} />
                  <input placeholder="Days and times" value={clinicEdit.days_times}
                    onChange={(e) => setClinicEdit({ ...clinicEdit, days_times: e.target.value })} />
                  <input placeholder="Phone for families" value={clinicEdit.phone}
                    onChange={(e) => setClinicEdit({ ...clinicEdit, phone: e.target.value })} />
                  <span className="fu-cal-days">
                    <span>Clinic days (suggested in the calendar):</span>
                    {WEEKDAYS.map((w) => {
                      const on = clinicEdit.weekdays.includes(w);
                      return (
                        <button type="button" key={w} className={`fu-cal-pill${on ? " is-on" : ""}`}
                          onClick={() => setClinicEdit({ ...clinicEdit,
                            weekdays: on ? clinicEdit.weekdays.filter((x) => x !== w) : [...clinicEdit.weekdays, w] })}>
                          {w}
                        </button>
                      );
                    })}
                  </span>
                  <button type="button" className="fu-cal-btn" onClick={saveClinic}>Save</button>
                  <button type="button" className="fu-cal-link" onClick={() => setClinicEdit(null)}>Cancel</button>
                </div>
              )}
            </div>
          </>
        )}

        {msg && <div className={`form-message${msg.startsWith("✅") ? " msg-success" : " msg-error"}`}>{msg}</div>}
      </div>
    </CollapsibleCard>
  );
}
