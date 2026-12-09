// src/DryRunLog.jsx: the sites' dry run sheet (PI 2026-12-09), one row per
// baby in the dry run of the PORTAL blender, pulse oximeter and stopwatch.
// Site-wise: staff (PGIMER's included) see their own site's rows; only the
// Global PI and the Project Scientist see every site. The server decides who
// sees and edits what (backend/routers/dry_run_log.py).

import React, { useCallback, useEffect, useMemo, useState } from "react";
import { Pencil, Plus, Save, Timer, Trash2, X } from "lucide-react";
import api from "./api/axios";
import PortalDateInput from "./components/PortalDateInput";
import { formatDateToDDMMYYYY, realCalendarDateYmd } from "./utils/datetime";
import { SITE_ORDER, siteDisplayName } from "./utils/siteNames";
import {
  BLANK_ROW, EXIT_MAX_MINUTES, GA_MAX_WEEKS, GA_MIN_WEEKS, OUTCOMES, YES_NO_FIELDS, exitError, apiErrorText, formatGestation, formatMinSec, rowErrors, sanitizeUhid, toEditable,
  toPayload, uhidFormatError, uhidPlaceholder,
} from "./utils/dryRunLog";
import "./DryRunLog.css";

const NEW = "new";

function YesNoSelect({ value, onChange, label }) {
  return (
    <select value={value} onChange={(e) => onChange(e.target.value)} aria-label={label}>
      <option value="">Select</option>
      <option value="Yes">Yes</option>
      <option value="No">No</option>
    </select>
  );
}

function YesNoText({ value }) {
  if (!value) return <span className="drl-empty">—</span>;
  return <span className={`drl-yn drl-yn--${value === "Yes" ? "yes" : "no"}`}>{value}</span>;
}

export default function DryRunLog() {
  const [data, setData] = useState(null);
  const [loadError, setLoadError] = useState("");
  const [siteFilter, setSiteFilter] = useState("");
  const [editingId, setEditingId] = useState(null);
  const [draft, setDraft] = useState(BLANK_ROW);
  const [draftSite, setDraftSite] = useState("");
  const [errors, setErrors] = useState({});
  const [saveError, setSaveError] = useState("");
  const [saving, setSaving] = useState(false);
  const today = realCalendarDateYmd();

  const load = useCallback(async () => {
    try {
      const res = await api.get("/dry-run-log/", { params: siteFilter ? { site: siteFilter } : {} });
      setData(res.data);
      setLoadError("");
    } catch (err) {
      setLoadError(apiErrorText(err).replace("Could not save", "Could not load the dry run log"));
    }
  }, [siteFilter]);

  useEffect(() => { load(); }, [load]);

  const allSites = !!data?.all_sites;
  const editSites = useMemo(() => data?.can_edit_sites || [], [data]);
  const canAdd = editSites.length > 0;
  // Global PI and Project Scientist pick the site; everyone else gets their own (PI 2026-12-09)
  const chooseSite = !!data?.chooses_site;
  const rows = useMemo(() => data?.rows || [], [data]);
  const editingRow = rows.find((r) => r.id === editingId) || null;
  const entrySite = editingId === NEW ? draftSite : editingRow?.site_name || "";
  const uhidChanged = draft.uhid !== (editingRow?.uhid || "");
  const uhidLiveError = uhidChanged ? uhidFormatError(entrySite, draft.uhid) : "";

  const counts = useMemo(() => {
    const c = {};
    rows.forEach((r) => { c[r.site_name] = (c[r.site_name] || 0) + 1; });
    return c;
  }, [rows]);

  const cancel = () => {
    setEditingId(null);
    setDraft(BLANK_ROW);
    setErrors({});
    setSaveError("");
  };

  const startNew = () => {
    cancel();
    setDraftSite(chooseSite ? (siteFilter && editSites.includes(siteFilter) ? siteFilter : "")
                            : (data?.own_site || editSites[0]));
    setEditingId(NEW);
  };

  const startEdit = (row) => {
    cancel();
    setDraft(toEditable(row));
    setEditingId(row.id);
  };

  const set = (key) => (value) => {
    setDraft((d) => ({ ...d, [key]: value }));
    setErrors((e) => ({ ...e, [key]: undefined, ...(key.startsWith("gestation") ? { gestation: undefined } : {}) }));
  };

  // Digits only; the error under the boxes says what is wrong (seconds over 59, too many minutes).
  const setExit = (key, value) => {
    set(key)(String(value).replace(/\D/g, ""));
    setErrors((e) => ({ ...e, blender_exit: undefined }));
  };

  const save = async () => {
    const found = rowErrors(draft, today);
    if (editingId === NEW && chooseSite && !draftSite) found.site = "Choose the site.";
    else if (!found.uhid && uhidLiveError) found.uhid = uhidLiveError;
    setErrors(found);
    if (Object.keys(found).length) return;
    setSaving(true);
    setSaveError("");
    try {
      if (editingId === NEW) {
        await api.post("/dry-run-log/", toPayload(draft, chooseSite ? draftSite : undefined));
      } else {
        await api.put(`/dry-run-log/${editingId}`, toPayload(draft));
      }
      cancel();
      await load();
    } catch (err) {
      setSaveError(apiErrorText(err));
    } finally {
      setSaving(false);
    }
  };

  const remove = async (row) => {
    const label = `S.No ${row.serial_no} (${row.site_name})`;
    if (!window.confirm(`Delete dry run entry ${label}? It will be removed from the log; the audit trail keeps a record.`)) return;
    try {
      await api.delete(`/dry-run-log/${row.id}`);
      if (editingId === row.id) cancel();
      await load();
    } catch (err) {
      setSaveError(apiErrorText(err));
    }
  };

  const err = (key) => errors[key] && <div className="drl-err">{errors[key]}</div>;

  const editCells = (row) => (
    <>
      <td>
        {editingId === NEW && chooseSite ? (
          <>
            <select value={draftSite} aria-label="Site for this entry"
                    onChange={(e) => {
                      const site = e.target.value;
                      setDraftSite(site);
                      setDraft((d) => ({ ...d, uhid: sanitizeUhid(site, d.uhid) }));
                      setErrors((x) => ({ ...x, site: undefined, uhid: undefined }));
                    }}>
              <option value="">Select</option>
              {SITE_ORDER.filter((s) => editSites.includes(s)).map((s) => <option key={s} value={s}>{s}</option>)}
            </select>
            {err("site")}
          </>
        ) : <span className="drl-site-fixed" title="Filled from your login">{entrySite}</span>}
      </td>
      <td className="drl-sno">{row ? row.serial_no : "New"}</td>
      <td>
        <input value={draft.uhid} maxLength={40} aria-label="UHID"
               onChange={(e) => set("uhid")(sanitizeUhid(entrySite, e.target.value))}
               placeholder={row?.uhid_hidden ? "Hidden: enter again to change" : uhidPlaceholder(entrySite)} />
        {errors.uhid ? err("uhid") : uhidLiveError && <div className="drl-err">{uhidLiveError}</div>}
      </td>
      <td>
        <div className="drl-ga">
          <input type="number" min={GA_MIN_WEEKS} max={GA_MAX_WEEKS} value={draft.gestation_weeks} aria-label="Gestation weeks"
                 onChange={(e) => set("gestation_weeks")(e.target.value)} />
          <span>weeks</span>
          <input type="number" min={0} max={Number(draft.gestation_weeks) === GA_MAX_WEEKS ? 0 : 6}
                 value={draft.gestation_days} aria-label="Gestation days"
                 onChange={(e) => set("gestation_days")(e.target.value)} />
          <span>days</span>
        </div>
        {err("gestation")}
      </td>
      <td>
        <PortalDateInput value={draft.enrollment_date} max={today} aria-label="Date of enrollment"
                         onChange={(e) => set("enrollment_date")(e.target.value)} />
        {err("enrollment_date")}
      </td>
      {YES_NO_FIELDS.map((f) => (
        <td key={f.key}><YesNoSelect value={draft[f.key]} onChange={set(f.key)} label={f.label} /></td>
      ))}
      <td>
        <select value={draft.outcome} aria-label="Outcome" onChange={(e) => set("outcome")(e.target.value)}>
          <option value="">Select</option>
          {OUTCOMES.map((o) => <option key={o} value={o}>{o}</option>)}
        </select>
      </td>
      <td>
        <div className="drl-ga">
          <input inputMode="numeric" maxLength={4} value={draft.exit_min} aria-label="Blender exit minutes"
                 title={`0 to ${EXIT_MAX_MINUTES}`}
                 onChange={(e) => setExit("exit_min", e.target.value)} />
          <span>min</span>
          <input inputMode="numeric" maxLength={2} value={draft.exit_sec} aria-label="Blender exit seconds"
                 title="0 to 59"
                 onChange={(e) => setExit("exit_sec", e.target.value)} />
          <span>sec</span>
        </div>
        {errors.blender_exit ? err("blender_exit")
          : exitError(draft.exit_min, draft.exit_sec) && <div className="drl-err">{exitError(draft.exit_min, draft.exit_sec)}</div>}
      </td>
      <td><textarea rows={2} value={draft.remarks} maxLength={2000} aria-label="Remarks"
                    onChange={(e) => set("remarks")(e.target.value)} /></td>
      <td className="drl-actions drl-actions--stack">
        <button type="button" className="drl-btn drl-btn--primary" onClick={save} disabled={saving}>
          <Save size={14} /> {saving ? "Saving…" : "Save"}
        </button>
        <button type="button" className="drl-btn" onClick={cancel} disabled={saving}>
          <X size={14} /> Cancel
        </button>
      </td>
    </>
  );

  const viewCells = (row) => (
    <>
      <td className="drl-site">{row.site_name}</td>
      <td className="drl-sno">{row.serial_no}</td>
      <td className="drl-num">{row.uhid_hidden ? <span className="drl-empty" title="Your role does not see identifiers">Hidden</span>
                           : (row.uhid || <span className="drl-empty">—</span>)}</td>
      <td>{formatGestation(row.gestation_weeks, row.gestation_days) || <span className="drl-empty">—</span>}</td>
      <td className="drl-num">{row.enrollment_date ? formatDateToDDMMYYYY(row.enrollment_date) : <span className="drl-empty">—</span>}</td>
      {YES_NO_FIELDS.map((f) => <td key={f.key}><YesNoText value={row[f.key]} /></td>)}
      <td>{row.outcome || <span className="drl-empty">—</span>}</td>
      <td className="drl-num">{formatMinSec(row.blender_exit_seconds) || <span className="drl-empty">—</span>}</td>
      <td className="drl-text">{row.remarks || <span className="drl-empty">—</span>}</td>
      <td className="drl-actions drl-actions--stack">
        {row.can_edit && editingId === null && (
          <>
            <button type="button" className="drl-btn" onClick={() => startEdit(row)} aria-label={`Edit S.No ${row.serial_no}`}>
              <Pencil size={14} /> Edit
            </button>
            <button type="button" className="drl-btn drl-btn--danger" onClick={() => remove(row)}
                    aria-label={`Delete S.No ${row.serial_no}`}>
              <Trash2 size={14} /> Delete
            </button>
          </>
        )}
      </td>
    </>
  );

  return (
    <div className="drl-page">
      <div className="drl-header">
        <div className="drl-breadcrumb"><Timer size={14} /> Dry run log</div>
        <h1 className="drl-title">Dry run log</h1>
        <p className="drl-subtitle">
          One row for each baby in the dry run of the PORTAL blender, pulse oximeter and stopwatch timer.
          {allSites
            ? " You can see every site's entries; each site enters its own."
            : ` Entries for ${siteDisplayName(data?.own_site)} only.`}
        </p>
      </div>

      {loadError && <div className="drl-banner drl-banner--error">{loadError}</div>}
      {saveError && <div className="drl-banner drl-banner--error">{saveError}</div>}

      <div className="drl-toolbar">
        {allSites && (
          <label className="drl-filter">
            <span>Site</span>
            <select value={siteFilter} onChange={(e) => { cancel(); setSiteFilter(e.target.value); }}>
              <option value="">All sites</option>
              {SITE_ORDER.map((s) => <option key={s} value={s}>{siteDisplayName(s)}</option>)}
            </select>
          </label>
        )}
        {allSites && !siteFilter && rows.length > 0 && (
          <div className="drl-counts">
            {SITE_ORDER.filter((s) => counts[s]).map((s) => (
              <span key={s} className="drl-count">{s}: {counts[s]}</span>
            ))}
          </div>
        )}
        {canAdd && (
          <button type="button" className="drl-btn drl-btn--primary drl-add" onClick={startNew} disabled={editingId !== null}>
            <Plus size={14} /> Add row
          </button>
        )}
      </div>

      <div className="drl-table-wrap">
        <table className="drl-table">
          <thead>
            <tr>
              <th className="drl-c-site">Site</th>
              <th className="drl-c-sno">S.No</th>
              <th className="drl-c-uhid">UHID</th>
              <th className="drl-c-ga">Gestation</th>
              <th className="drl-c-date">Date of enrollment</th>
              {YES_NO_FIELDS.map((f) => <th key={f.key} className="drl-c-yn">{f.label}</th>)}
              <th className="drl-c-outcome">Outcome</th>
              <th className="drl-c-exit">Blender exit time from birth</th>
              <th className="drl-c-text">Remarks (problems in the dry run)</th>
              <th className="drl-actions-head" aria-label="Actions" />
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id} className={editingId === row.id ? "drl-editing" : ""}>
                {editingId === row.id ? editCells(row) : viewCells(row)}
              </tr>
            ))}
            {editingId === NEW && <tr className="drl-editing">{editCells(null)}</tr>}
            {data && rows.length === 0 && editingId !== NEW && (
              <tr><td colSpan={12} className="drl-none">
                No dry run entries yet.{canAdd ? " Use Add row to enter the first one." : ""}
              </td></tr>
            )}
            {!data && !loadError && (
              <tr><td colSpan={12} className="drl-none">Loading…</td></tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
