// "Download PDF" chooser for one baby in View Entries: all filled forms in
// one file, or a single form. Lists only forms that have saved answers.
import React, { useEffect, useState } from "react";
import { Download, X, Loader2 } from "lucide-react";
import api from "../api/axios";
import { loadFilledForms, patientDetails } from "../pdf/formPdfCatalog";
import { downloadFormPdf } from "../pdf/downloadFormPdf";
import { formatSiteName } from "./dashboard/siteLabels";
import { formatDateToDDMMYYYY } from "../utils/datetime";
import { useAuth } from "../context/AuthContext";

/* A picture from the app's public folder as a data URL, for the PDF header;
   null if it cannot be read (the header then prints without it). */
async function shrinkImage(dataUrl, maxWidth) {
  return new Promise((resolve) => {
    const img = new Image();
    img.onload = () => {
      const scale = Math.min(1, maxWidth / (img.naturalWidth || maxWidth));
      const c = document.createElement("canvas");
      c.width = Math.round((img.naturalWidth || maxWidth) * scale);
      c.height = Math.round((img.naturalHeight || maxWidth) * scale);
      const ctx = c.getContext && c.getContext("2d");
      if (!ctx) { resolve(dataUrl); return; }
      ctx.fillStyle = "#fff";
      ctx.fillRect(0, 0, c.width, c.height);
      ctx.drawImage(img, 0, 0, c.width, c.height);
      resolve(c.toDataURL("image/jpeg", 0.9));
    };
    img.onerror = () => resolve(dataUrl);
    img.src = dataUrl;
  });
}

async function publicImage(path, maxWidth) {
  try {
    const res = await fetch(path);
    if (!res.ok) return null;
    const blob = await res.blob();
    const full = await new Promise((resolve) => {
      const r = new FileReader();
      r.onload = () => resolve(typeof r.result === "string" && r.result.startsWith("data:image/") ? r.result : null);
      r.onerror = () => resolve(null);
      r.readAsDataURL(blob);
    });
    return full ? await shrinkImage(full, maxWidth) : null;
  } catch {
    return null;
  }
}

const ALL = "__all__";

export default function DownloadPdfModal({ entry, babyLabel = "", formStatus = {}, onClose }) {
  const auth = useAuth();
  const user = auth && auth.user;
  const [state, setState] = useState({ loading: true, filled: [], failed: [], error: "" });
  const [choice, setChoice] = useState(ALL);
  const [busy, setBusy] = useState(false);
  const [downloadError, setDownloadError] = useState("");

  useEffect(() => {
    let cancelled = false;
    setState({ loading: true, filled: [], failed: [], error: "" });
    loadFilledForms(api, { screeningId: entry.screening_id, enrollmentId: entry.enrollment_id || null })
      .then((res) => { if (!cancelled) setState({ loading: false, ...res, error: "" }); })
      .catch(() => { if (!cancelled) setState({ loading: false, filled: [], failed: [], error: "Could not check which forms are filled. Please try again." }); });
    return () => { cancelled = true; };
  }, [entry.screening_id, entry.enrollment_id]);

  useEffect(() => {
    const onKey = (e) => { if (e.key === "Escape" && !busy) onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [busy, onClose]);

  const { loading, filled, failed, error } = state;
  const recordCount = (f) => f.records.length;

  async function handleDownload() {
    const forms = choice === ALL ? filled : filled.filter((f) => f.key === choice);
    if (!forms.length) return;
    const meta = {
      ...patientDetails(filled),
      siteName: formatSiteName(entry.site_name) || entry.site_name || "",
      enrollmentId: entry.enrollment_id || "",
      screeningId: entry.screening_id || "",
      printedOn: formatDateToDDMMYYYY(new Date()),
      printedAt: `${formatDateToDDMMYYYY(new Date())} ${new Date().toTimeString().slice(0, 5)}`,
      printedBy: (user && (user.full_name || user.name || user.username)) || "",
      formStatus,
      piName: "",
      scientistName: "",
    };
    setBusy(true);
    setDownloadError("");
    try {
      // the site PI's name for the sign-off; the PDF still prints without it
      try {
        const res = await api.get("/sae-config/pi-contacts");
        const pi = (res.data || []).find((c) => c.site_name === entry.site_name);
        meta.piName = (pi && pi.pi_name) || "";
      } catch { /* left blank to write by hand */ }
      // the baby's site scientist, from the same staff list the forms use
      try {
        const res = await api.get("/users/roster", { params: { enrollment_id: entry.enrollment_id || undefined } });
        const sci = (res.data || []).find((u) => u.role === "site_scientist");
        meta.scientistName = (sci && sci.full_name) || "";
      } catch { /* left blank to write by hand */ }
      // login names as full names ("portal_admin" → the person). Everyone
      // knows their own; a super admin's account list gives the rest.
      const names = {};
      if (user && user.username && user.full_name && user.full_name !== user.username) names[user.username] = user.full_name;
      try {
        const res = await api.get("/users/");
        for (const u of res.data || []) if (u.username && u.full_name) names[u.username] = u.full_name;
      } catch { /* not a super admin: other logins print as saved */ }
      meta.userNames = names;
      const [portal, icmr] = await Promise.all([publicImage("/portal-logo.png", 160), publicImage("/icmr-logo.jpg", 320)]);
      meta.logos = { portal, icmr };
      await downloadFormPdf(meta, forms);
      onClose();
    } catch (err) {
      setDownloadError("The PDF could not be made. Please try again.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="kpi-modal-overlay" onClick={() => !busy && onClose()} role="presentation">
      <div
        className="kpi-modal pdf-modal"
        role="dialog"
        aria-modal="true"
        aria-labelledby="pdf-modal-title"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="kpi-modal-header">
          <div>
            <h2 id="pdf-modal-title" className="kpi-modal-title">Download PDF</h2>
            <p className="kpi-modal-count">
              {entry.enrollment_id || entry.screening_id}{babyLabel ? ` · ${babyLabel}` : ""} · A4 copy to print and keep in the patient file
            </p>
          </div>
          <button type="button" className="kpi-modal-close" onClick={onClose} aria-label="Close" disabled={busy}>
            <X size={16}/>
          </button>
        </div>

        <div className="pdf-modal-body">
          {loading && (
            <p className="pdf-modal-note"><Loader2 size={15} className="pdf-spin"/> Checking which forms are filled…</p>
          )}
          {!loading && error && <p className="pdf-modal-error" role="alert">{error}</p>}
          {!loading && !error && filled.length === 0 && (
            <p className="pdf-modal-note">No form has saved answers yet, so there is nothing to print.</p>
          )}
          {!loading && !error && filled.length > 0 && (
            <fieldset className="pdf-modal-options">
              <legend className="pdf-modal-legend">What to download</legend>
              <label className={`pdf-opt${choice === ALL ? " pdf-opt--on" : ""}`}>
                <input type="radio" name="pdf-choice" value={ALL} checked={choice === ALL} onChange={() => setChoice(ALL)} />
                <span className="pdf-opt-name">All filled forms</span>
                <span className="pdf-opt-meta">{filled.length} form{filled.length === 1 ? "" : "s"} in one file</span>
              </label>
              {filled.map((f) => (
                <label key={f.key} className={`pdf-opt${choice === f.key ? " pdf-opt--on" : ""}`}>
                  <input type="radio" name="pdf-choice" value={f.key} checked={choice === f.key} onChange={() => setChoice(f.key)} />
                  <span className="pdf-opt-name">{f.name}</span>
                  {recordCount(f) > 1 && <span className="pdf-opt-meta">{recordCount(f)} records</span>}
                </label>
              ))}
            </fieldset>
          )}
          {!loading && failed.length > 0 && (
            <p className="pdf-modal-error" role="alert">
              Could not check: {failed.join(", ")}. {failed.length === 1 ? "It is" : "They are"} left out of the list.
            </p>
          )}
          {downloadError && <p className="pdf-modal-error" role="alert">{downloadError}</p>}
        </div>

        <div className="pdf-modal-footer">
          <button type="button" className="pdf-btn pdf-btn--ghost" onClick={onClose} disabled={busy}>Cancel</button>
          <button
            type="button"
            className="pdf-btn pdf-btn--primary"
            onClick={handleDownload}
            disabled={loading || busy || !filled.length}
          >
            {busy ? <Loader2 size={15} className="pdf-spin"/> : <Download size={15}/>}
            {busy ? "Making PDF…" : "Download PDF"}
          </button>
        </div>
      </div>
    </div>
  );
}
