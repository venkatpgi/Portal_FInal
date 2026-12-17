// Spurious AE check (PI 2026-12-14): the site closes each flagged row with a
// decision and a reason, or reopens it. Saved by POST /spurious-ae/decisions;
// the server checks the role and the site again.
import React, { useState } from "react";
import api from "../api/axios";

export const DECISIONS = {
  real_ae: "Real AE, kept on the AE form",
  spurious: "Spurious, removed from the AE form",
  not_ae: "Not an AE",
  corrected: "AE form corrected",
};

export const decisionKey = item => `${item.enrollment_id}|${item.key}`;

function apiError(err, fallback) {
  const d = err?.response?.data?.detail;
  return typeof d === "string" ? d : fallback;
}

// "2026-12-14" -> "14/12/2026"
const dmy = iso => {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
};

// Short names for the choice buttons; the full text is saved and shown in the report.
const SHORT = {
  real_ae: ["Real AE", "keep it on the AE form"],
  spurious: ["Spurious", "remove it from the AE form"],
  not_ae: ["Not an AE", ""],
  corrected: ["AE form corrected", ""],
};

export default function SpuriousDecision({ item, decision, canDecide, onSaved }) {
  const [editing, setEditing] = useState(false);
  const [choice, setChoice] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!item?.flagged) return null;

  const cancel = () => {
    setEditing(false);
    setChoice("");
    setReason("");
    setError("");
  };

  const save = async value => {
    setBusy(true);
    setError("");
    try {
      const res = await api.post("/spurious-ae/decisions", {
        enrollment_id: item.enrollment_id, key: item.key, decision: value, reason: value === "open" ? "" : reason.trim(),
      });
      onSaved(item, res.data?.decision || null);
      cancel();
    } catch (err) {
      setError(apiError(err, "Could not save the decision."));
    } finally {
      setBusy(false);
    }
  };

  if (decision) {
    const at = typeof decision.at === "string" ? dmy(decision.at) : "";
    const who = [decision.by, at].filter(Boolean).join(", ");
    return (
      <div className="sd-done">
        <div className="sd-done-head">
          <span className="sd-badge">Closed</span>
          {canDecide && (
            <button type="button" className="sd-reopen" disabled={busy} onClick={() => save("open")}>Reopen</button>
          )}
        </div>
        <div className="sd-done-what">
          <strong>{DECISIONS[decision.decision] || decision.decision}</strong>
          {decision.reason ? `: ${decision.reason}` : ""}
        </div>
        {who && <div className="sd-who">{who}</div>}
        {error && <div className="rb-error" role="alert">{error}</div>}
      </div>
    );
  }
  if (!canDecide) return <span className="sd-badge sd-badge--open">Open</span>;
  if (!editing) {
    return (
      <div className="sd-idle">
        <span className="sd-badge sd-badge--open">Open</span>
        <button type="button" className="sd-start" onClick={() => setEditing(true)}>Record decision</button>
      </div>
    );
  }
  const ok = choice && reason.trim().length >= 3;
  const name = `sd-${item.enrollment_id}-${item.key}`;
  return (
    <div className="sd-form">
      <div className="sd-choices" role="radiogroup" aria-label="Decision">
        {Object.keys(DECISIONS).map(k => (
          <label key={k} className={`sd-choice${choice === k ? " sd-choice--on" : ""}`}>
            <input type="radio" name={name} value={k} checked={choice === k} disabled={busy}
              onChange={() => setChoice(k)} aria-label={DECISIONS[k]} />
            <span className="sd-choice-main">{SHORT[k][0]}</span>
            {SHORT[k][1] && <span className="sd-choice-sub">{SHORT[k][1]}</span>}
          </label>
        ))}
      </div>
      <textarea aria-label="Reason" placeholder="Reason (required)"
        value={reason} maxLength={300} rows={2} onChange={e => setReason(e.target.value)} disabled={busy} />
      <div className="sd-actions">
        <button type="button" className="rb-btn rb-btn--primary sd-save" disabled={!ok || busy} onClick={() => save(choice)}>
          {busy ? "Saving…" : "Save"}
        </button>
        <button type="button" className="sd-cancel" disabled={busy} onClick={cancel}>Cancel</button>
        {!ok && <span className="sd-hint">{choice ? "Add a reason" : "Pick a decision"}</span>}
      </div>
      {error && <div className="rb-error" role="alert">{error}</div>}
    </div>
  );
}
