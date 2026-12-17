import React from "react";

/**
 * Box shown when the server refuses a form save because this page does not
 * hold the saved copy (backend/row_version.py, code "stale_form"). Nothing
 * typed on the page is lost while it is open; the save waits for a choice.
 *
 * info: { detail, conflicts: [{field, label, yours, saved}], no_saved_copy }
 * onChoose(choice): "keep_saved" | "keep_mine" | "merge_blank" | "reload" | "cancel"
 * Inline styles only (CSS is global in this app).
 */
const S = {
  backdrop: { position: "fixed", inset: 0, background: "rgba(15,23,42,0.55)", zIndex: 10000,
    display: "flex", alignItems: "center", justifyContent: "center", padding: 16 },
  box: { background: "#fff", borderRadius: 10, maxWidth: 640, width: "100%", maxHeight: "90vh",
    overflowY: "auto", boxShadow: "0 12px 40px rgba(0,0,0,0.3)", padding: "20px 22px",
    fontSize: 15, color: "#1e293b", lineHeight: 1.45 },
  title: { fontSize: 18, fontWeight: 700, margin: "0 0 8px", color: "#9a3412" },
  table: { width: "100%", borderCollapse: "collapse", margin: "12px 0", fontSize: 14 },
  th: { textAlign: "left", borderBottom: "2px solid #cbd5e1", padding: "6px 8px", background: "#f1f5f9" },
  td: { borderBottom: "1px solid #e2e8f0", padding: "6px 8px", verticalAlign: "top" },
  row: { display: "flex", flexWrap: "wrap", gap: 8, marginTop: 14 },
  primary: { background: "#1d4ed8", color: "#fff", border: 0, borderRadius: 6, padding: "9px 14px",
    fontWeight: 600, cursor: "pointer" },
  secondary: { background: "#fff", color: "#1e293b", border: "1px solid #94a3b8", borderRadius: 6,
    padding: "9px 14px", cursor: "pointer" },
  note: { fontSize: 13, color: "#475569", marginTop: 10 },
};

export default function StaleFormDialog({ info, onChoose }) {
  const conflicts = (info && info.conflicts) || [];
  const noCopy = !!(info && info.no_saved_copy);

  let title, intro, buttons;
  if (noCopy) {
    title = "This page did not load the saved form";
    intro = "This form already has saved answers that this page has not shown you (the page may not "
      + "have loaded properly, or someone else saved it first). Nothing was saved yet.";
    buttons = [
      ["merge_blank", "Add my entries to the saved form", true],
      ["reload", "Reload the page (my entries since the last save are lost)", false],
      ["cancel", "Not now", false],
    ];
  } else if (conflicts.length) {
    title = "Someone else changed the same answers";
    intro = "Another tab or a colleague saved this form after you opened it, and changed the "
      + (conflicts.length === 1 ? "same question" : "same questions")
      + " you changed. Your other answers are not lost. Choose which answer to keep:";
    buttons = [
      ["keep_saved", "Keep the saved answers", true],
      ["keep_mine", "Keep my answers", false],
      ["cancel", "Not now", false],
    ];
  } else {
    title = "This form was changed on another screen";
    intro = (info && info.detail) || "Reload the page to see the latest version.";
    buttons = [
      ["reload", "Reload the page", true],
      ["cancel", "Not now", false],
    ];
  }

  return (
    <div style={S.backdrop} role="dialog" aria-modal="true" aria-labelledby="stale-form-title">
      <div style={S.box}>
        <h2 id="stale-form-title" style={S.title}>{title}</h2>
        <div>{intro}</div>
        {conflicts.length > 0 && (
          <table style={S.table}>
            <thead>
              <tr>
                <th style={S.th}>Question</th>
                <th style={S.th}>Your answer</th>
                <th style={S.th}>Saved answer</th>
              </tr>
            </thead>
            <tbody>
              {conflicts.map((c) => (
                <tr key={c.field}>
                  <td style={S.td}>{c.label || c.field}</td>
                  <td style={S.td}><b>{c.yours}</b></td>
                  <td style={S.td}><b>{c.saved}</b></td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        <div style={S.row}>
          {buttons.map(([choice, label, primary]) => (
            <button key={choice} type="button" style={primary ? S.primary : S.secondary}
              onClick={() => onChoose(choice)}>
              {label}
            </button>
          ))}
        </div>
        {noCopy && (
          <div style={S.note}>
            "Add my entries" fills only questions that are empty in the saved form; saved answers
            are kept. The page then reloads to show the whole saved form.
          </div>
        )}
        {!noCopy && conflicts.length > 0 && (
          <div style={S.note}>
            Your other changes and the colleague's other changes are both kept. After "Keep the
            saved answers" the page reloads to show them.
          </div>
        )}
      </div>
    </div>
  );
}
