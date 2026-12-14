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

export default function SpuriousDecision({ item, decision, canDecide, onSaved }) {
  const [choice, setChoice] = useState("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  if (!item?.flagged) return null;

  const save = async value => {
    setBusy(true);
    setError("");
    try {
      const res = await api.post("/spurious-ae/decisions", {
        enrollment_id: item.enrollment_id, key: item.key, decision: value, reason: value === "open" ? "" : reason,
      });
      onSaved(item, res.data?.decision || null);
      setChoice("");
      setReason("");
    } catch (err) {
      setError(apiError(err, "Could not save the decision."));
    } finally {
      setBusy(false);
    }
  };

  if (decision) {
    const at = typeof decision.at === "string" ? dmy(decision.at) : "";
    return (
      <div className="sd-done">
        <span className="sd-badge">Closed</span> {DECISIONS[decision.decision] || decision.decision}
        {decision.reason ? `: ${decision.reason}` : ""}
        <span className="rb-muted">{[decision.by, at].filter(Boolean).length ? ` (${[decision.by, at].filter(Boolean).join(", ")})` : ""}</span>
        {canDecide && (
          <button type="button" className="rb-link sd-reopen" disabled={busy} onClick={() => save("open")}>Reopen</button>
        )}
        {error && <div className="rb-error" role="alert">{error}</div>}
      </div>
    );
  }
  if (!canDecide) return <span className="sd-badge sd-badge--open">Open</span>;
  const ok = choice && reason.trim().length >= 3;
  return (
    <div className="sd-form">
      <select aria-label="Decision" value={choice} onChange={e => setChoice(e.target.value)} disabled={busy}>
        <option value="">Decision…</option>
        {Object.entries(DECISIONS).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
      </select>
      <input type="text" aria-label="Reason" placeholder="Reason" value={reason} maxLength={300}
        onChange={e => setReason(e.target.value)} disabled={busy} />
      <button type="button" className="rb-btn" disabled={!ok || busy} onClick={() => save(choice)}>
        {busy ? "Saving…" : "Save"}
      </button>
      {error && <div className="rb-error" role="alert">{error}</div>}
    </div>
  );
}
