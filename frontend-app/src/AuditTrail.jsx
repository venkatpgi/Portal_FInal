import React, { useCallback, useEffect, useMemo, useState } from "react";
import { useSearchParams } from "react-router-dom";
import api from "./api/axios";
import { useAuth } from "./context/AuthContext";
import DashboardWorkspaceLayout from "./components/dashboard/DashboardWorkspaceLayout";
import GlobalSiteFilter, { siteQueryParams } from "./components/dashboard/GlobalSiteFilter";
import AuditChangeList from "./components/AuditChangeList";
import { isGlobalUser, canViewAudit } from "./utils/roles";
import { auditTableLabel, AUDIT_ACTIONS, AUDIT_TABLE_LABELS } from "./utils/auditTableLabels";
import {
  auditActionLabel,
  diffAuditValues,
  groupAuditRowsByIstDate,
  summarizeAuditChanges,
  tidyAuditRows,
  criticalAuditChanges,
  formatAuditValue,
} from "./utils/auditDiff";
import { siteShortCode } from "./utils/siteNames";
import { formatAuditClock, formatAuditDateTime } from "./utils/datetime";
import "./AuditTrail.css";
import PortalDateInput from "./components/PortalDateInput";

const PAGE_SIZE = 50;

function formatTs(iso) {
  return formatAuditDateTime(iso) || "—";
}

function DiffModal({ row, onClose }) {
  const [showUnchanged, setShowUnchanged] = useState(false);
  const [query, setQuery] = useState("");

  useEffect(() => {
    setShowUnchanged(false);
    setQuery("");
  }, [row?.id]);

  useEffect(() => {
    if (!row) return undefined;
    const onKey = (e) => { if (e.key === "Escape") onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [row, onClose]);

  const { changes, unchanged } = useMemo(
    () => diffAuditValues(row?.old_values, row?.new_values),
    [row],
  );

  if (!row) return null;

  const formName = auditTableLabel(row.table_name);
  const who = row.username || "Someone";
  const when = formatTs(row.created_at);
  const act = String(row.action || "").toUpperCase();
  const verb = act === "SAVE" ? "saved" : act === "INSERT" ? "created" : act === "SOFT_DELETE" ? "deleted" : "updated";
  const emptyMessage = act === "SAVE"
    ? `${who} saved ${formName}. None of the answers on this form changed.`
    : `No answers on ${formName} changed.`;

  return (
    <div className="audit-modal-backdrop" role="dialog" aria-modal="true" onClick={onClose}>
      <div className="audit-modal" onClick={(e) => e.stopPropagation()}>
        <div className="audit-modal-head">
          <div>
            <strong>What changed on {formName}</strong>
            <div className="audit-modal-meta">
              <span className={`audit-action-pill audit-action-pill--${(row.action || "").toLowerCase()}`}>
                {auditActionLabel(row.action)}
              </span>
              <span>{who} {verb} this form{when ? ` · ${when}` : ""}</span>
            </div>
          </div>
          <button type="button" className="audit-btn-link" onClick={onClose}>Close</button>
        </div>
        <div className="audit-modal-body">
          <p className="audit-ref">
            {row.enrollment_id && <>Enrollment: {row.enrollment_id} </>}
            {row.screening_id && <>· Screening: {row.screening_id}</>}
          </p>
          <div className="audit-modal-toolbar">
            <span className="audit-change-count">
              {changes.length === 0
                ? "No answers changed"
                : `${changes.length} answer${changes.length === 1 ? "" : "s"} changed`}
              {unchanged.length > 0 && ` · ${unchanged.length} unchanged`}
            </span>
            {changes.length + unchanged.length > 6 && (
              <input
                type="search"
                className="audit-diff-search"
                placeholder="Find a field…"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
            )}
            {unchanged.length > 0 && (
              <label className="audit-toggle">
                <input
                  type="checkbox"
                  checked={showUnchanged}
                  onChange={(e) => setShowUnchanged(e.target.checked)}
                />
                Show unchanged
              </label>
            )}
          </div>
          <AuditChangeList
            oldValues={row.old_values}
            newValues={row.new_values}
            showUnchanged={showUnchanged}
            filterText={query}
            emptyMessage={emptyMessage}
          />
        </div>
      </div>
    </div>
  );
}

function changeSummary(row) {
  const { changes } = diffAuditValues(row.old_values, row.new_values);
  const summary = summarizeAuditChanges(changes, { action: row.action });
  // A death / end-of-stay answer is shown in red on its own line (PI 2026-12-04)
  const critical = criticalAuditChanges(changes);
  if (!critical.length) return summary;
  return (
    <>
      {critical.map((c) => (
        <span key={c.key} className="audit-critical">
          ⚠ {c.label}: {formatAuditValue(c.from)} → {formatAuditValue(c.to)}
        </span>
      ))}
      {summary}
    </>
  );
}

const BABY_PAGE_SIZE = 200;

function BabyTimeline({ enrollmentId, screeningId, groups, onOpen, onClose }) {
  return (
    <div className="audit-timeline">
      <div className="audit-timeline-head">
        <div>
          <h2 className="audit-timeline-title">Baby timeline · {enrollmentId}</h2>
          <p className="audit-timeline-meta">
            {screeningId ? `Screening ${screeningId} · ` : ""}
            Newest first, grouped by IST date
          </p>
        </div>
        <button type="button" className="audit-btn-link" onClick={onClose}>
          All babies
        </button>
      </div>
      {groups.length === 0 ? (
        <div className="audit-state">No changes recorded for this baby yet.</div>
      ) : (
        groups.map((group) => (
          <section key={group.label} className="audit-timeline-day">
            <h3 className="audit-timeline-day-label">{group.label}</h3>
            <ol className="audit-timeline-list">
              {group.rows.map((row) => (
                <li key={row.id} className="audit-timeline-item">
                  <div className="audit-timeline-dot" aria-hidden="true" />
                  <div className="audit-timeline-card">
                    <div className="audit-timeline-card-top">
                      <span className="audit-timeline-time">{formatAuditClock(row.created_at) || "—"}</span>
                      <span className={`audit-action-pill audit-action-pill--${(row.action || "").toLowerCase()}`}>
                        {auditActionLabel(row.action)}
                      </span>
                    </div>
                    <div className="audit-timeline-form">{auditTableLabel(row.table_name)}</div>
                    <div className="audit-timeline-who">
                      {row.username ? `${row.username} · ` : ""}
                      {changeSummary(row)}
                    </div>
                    <button type="button" className="audit-btn-link" onClick={() => onOpen(row)}>
                      View details
                    </button>
                  </div>
                </li>
              ))}
            </ol>
          </section>
        ))
      )}
    </div>
  );
}

export default function AuditTrail() {
  const { user } = useAuth();
  const isGlobal = isGlobalUser(user);
  const allowed = canViewAudit(user);
  const [searchParams, setSearchParams] = useSearchParams();

  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [page, setPage] = useState(0);
  const [hasMore, setHasMore] = useState(false);
  const [detailRow, setDetailRow] = useState(null);

  const [apiSite, setApiSite] = useState("");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [action, setAction] = useState("");
  const [tableName, setTableName] = useState("");
  const [enrollmentId, setEnrollmentId] = useState(() => searchParams.get("enrollment") || "");
  const [screeningId, setScreeningId] = useState(() => searchParams.get("screening") || "");
  const [babyMode, setBabyMode] = useState(() => Boolean(searchParams.get("enrollment")));

  const tableOptions = useMemo(
    () => Object.keys(AUDIT_TABLE_LABELS).sort(),
    [],
  );

  const displayRows = useMemo(
    () => tidyAuditRows(rows),
    [rows],
  );

  const timelineGroups = useMemo(
    () => groupAuditRowsByIstDate(displayRows),
    [displayRows],
  );

  const openBaby = (enr, scr) => {
    const enrollment = (enr || "").trim();
    if (!enrollment) return;
    setPage(0);
    setEnrollmentId(enrollment);
    setScreeningId(scr || "");
    setBabyMode(true);
    const next = new URLSearchParams(searchParams);
    next.set("enrollment", enrollment);
    if (scr) next.set("screening", scr);
    else next.delete("screening");
    setSearchParams(next);
  };

  const closeBaby = () => {
    setBabyMode(false);
    setEnrollmentId("");
    setScreeningId("");
    setPage(0);
    const next = new URLSearchParams(searchParams);
    next.delete("enrollment");
    next.delete("screening");
    setSearchParams(next);
  };

  const load = useCallback(async () => {
    if (!allowed) return;
    setLoading(true);
    setError(null);
    try {
      const site = siteQueryParams(apiSite);
      if (babyMode && enrollmentId.trim()) {
        const enr = enrollmentId.trim();
        const byId = new Map();
        const addRows = (res) => {
          (Array.isArray(res.data) ? res.data : []).forEach((row) => byId.set(row.id, row));
        };
        addRows(await api.get("/audit/", { params: { enrollment_id: enr, limit: BABY_PAGE_SIZE, ...site } }));
        const scr = screeningId.trim()
          || [...byId.values()].find((row) => row.screening_id)?.screening_id
          || "";
        if (scr) {
          addRows(await api.get("/audit/", { params: { screening_id: scr, limit: BABY_PAGE_SIZE, ...site } }));
        }
        setRows([...byId.values()]);
        setHasMore(false);
        return;
      }
      const params = {
        skip: page * PAGE_SIZE,
        limit: PAGE_SIZE,
        ...site,
      };
      if (dateFrom) params.date_from = dateFrom;
      if (dateTo) params.date_to = dateTo;
      if (action) params.action = action;
      if (tableName) params.table_name = tableName;
      if (enrollmentId.trim()) params.enrollment_id = enrollmentId.trim();
      if (screeningId.trim()) params.screening_id = screeningId.trim();

      const res = await api.get("/audit/", { params });
      const list = Array.isArray(res.data) ? res.data : [];
      setRows(list);
      setHasMore(list.length === PAGE_SIZE);
    } catch (err) {
      setError(err.response?.data?.detail || "Failed to load audit trail");
      setRows([]);
      setHasMore(false);
    } finally {
      setLoading(false);
    }
  }, [allowed, page, apiSite, dateFrom, dateTo, action, tableName, enrollmentId, screeningId, babyMode]);

  useEffect(() => {
    load();
  }, [load]);

  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible") load();
    };
    window.addEventListener("focus", load);
    document.addEventListener("visibilitychange", onVis);
    return () => {
      window.removeEventListener("focus", load);
      document.removeEventListener("visibilitychange", onVis);
    };
  }, [load]);

  const resetFilters = () => {
    setApiSite("");
    setDateFrom("");
    setDateTo("");
    setAction("");
    setTableName("");
    setEnrollmentId("");
    setScreeningId("");
    setBabyMode(false);
    setPage(0);
    const next = new URLSearchParams(searchParams);
    next.delete("enrollment");
    next.delete("screening");
    setSearchParams(next);
  };

  if (!allowed) {
    return (
      <DashboardWorkspaceLayout pageTitle="Audit Trail">
        <div className="audit-root audit-state audit-state--error">
          You do not have permission to view the audit trail.
        </div>
      </DashboardWorkspaceLayout>
    );
  }

  const colSpan = isGlobal ? 8 : 7;

  return (
    <DashboardWorkspaceLayout pageTitle="Audit Trail">
      <div className="audit-root">
        <div className="audit-filters">
          <label className="audit-filter">
            <span>From</span>
            <PortalDateInput value={dateFrom} onChange={(e) => { setPage(0); setDateFrom(e.target.value); }} />
          </label>
          <label className="audit-filter">
            <span>To</span>
            <PortalDateInput value={dateTo} onChange={(e) => { setPage(0); setDateTo(e.target.value); }} />
          </label>
          <button
            type="button"
            className="audit-btn-link"
            style={{ marginBottom: 8 }}
            onClick={() => {
              const n = new Date();
              const p = (x) => String(x).padStart(2, "0");
              const ymd = `${n.getFullYear()}-${p(n.getMonth() + 1)}-${p(n.getDate())}`;
              setPage(0);
              setDateFrom(ymd);
              setDateTo(ymd);
            }}
          >
            Today
          </button>
          <label className="audit-filter">
            <span>Action</span>
            <select value={action} onChange={(e) => { setPage(0); setAction(e.target.value); }}>
              <option value="">All</option>
              {AUDIT_ACTIONS.map((a) => (
                <option key={a} value={a}>{auditActionLabel(a)}</option>
              ))}
            </select>
          </label>
          <label className="audit-filter">
            <span>Form / table</span>
            <select value={tableName} onChange={(e) => { setPage(0); setTableName(e.target.value); }}>
              <option value="">All</option>
              {tableOptions.map((t) => (
                <option key={t} value={t}>{auditTableLabel(t)}</option>
              ))}
            </select>
          </label>
          <label className="audit-filter audit-filter--wide">
            <span>Enrollment ID</span>
            <input
              type="search"
              placeholder="01-D-039"
              value={enrollmentId}
              onChange={(e) => { setPage(0); setEnrollmentId(e.target.value); setBabyMode(false); }}
            />
          </label>
          <button
            type="button"
            className="audit-btn-link"
            style={{ marginBottom: 8 }}
            disabled={!enrollmentId.trim()}
            onClick={() => openBaby(enrollmentId, screeningId)}
          >
            View timeline
          </button>
          <label className="audit-filter audit-filter--wide">
            <span>Screening ID</span>
            <input
              type="search"
              placeholder="Filter…"
              value={screeningId}
              onChange={(e) => { setPage(0); setScreeningId(e.target.value); }}
            />
          </label>
          {isGlobal && (
            <GlobalSiteFilter
              value={apiSite}
              onChange={(v) => { setPage(0); setApiSite(v); }}
            />
          )}
          <button type="button" className="audit-btn-link" style={{ marginBottom: 8 }} onClick={() => load()}>
            Refresh
          </button>
          <button type="button" className="audit-btn-link" style={{ marginBottom: 8 }} onClick={resetFilters}>
            Reset filters
          </button>
        </div>

        {loading && <div className="audit-state">Loading audit trail…</div>}
        {error && !loading && <div className="audit-state audit-state--error">{error}</div>}

        {!loading && !error && babyMode && (
          <BabyTimeline
            enrollmentId={enrollmentId.trim()}
            screeningId={screeningId.trim()}
            groups={timelineGroups}
            onOpen={setDetailRow}
            onClose={closeBaby}
          />
        )}

        {!loading && !error && !babyMode && (
          <>
            <div className="audit-table-wrap">
              <table className="audit-table">
                <thead>
                  <tr>
                    <th>When</th>
                    {isGlobal && <th>Site</th>}
                    <th>Changed by</th>
                    <th>Action</th>
                    <th>Form</th>
                    <th>Record</th>
                    <th>What changed</th>
                    <th />
                  </tr>
                </thead>
                <tbody>
                  {displayRows.length === 0 ? (
                    <tr>
                      <td colSpan={colSpan} className="audit-state">No audit entries match these filters.</td>
                    </tr>
                  ) : (
                    displayRows.map((row) => (
                      <tr key={row.id}>
                        <td>{formatTs(row.created_at)}</td>
                        {isGlobal && <td>{row.site ? siteShortCode(row.site) : "—"}</td>}
                        <td>{row.username || "—"}</td>
                        <td>
                          <span className={`audit-action-pill audit-action-pill--${(row.action || "").toLowerCase()}`}>
                            {auditActionLabel(row.action)}
                          </span>
                        </td>
                        <td>{auditTableLabel(row.table_name)}</td>
                        <td className="audit-ref">
                          {row.enrollment_id ? (
                            <button
                              type="button"
                              className="audit-btn-link"
                              onClick={() => openBaby(row.enrollment_id, row.screening_id)}
                            >
                              {row.enrollment_id}
                            </button>
                          ) : (row.screening_id || row.record_id || "—")}
                        </td>
                        <td className="audit-summary">{changeSummary(row)}</td>
                        <td>
                          <button type="button" className="audit-btn-link" onClick={() => setDetailRow(row)}>
                            View details
                          </button>
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>

            <div className="audit-pager">
              <button type="button" disabled={page === 0} onClick={() => setPage((p) => Math.max(0, p - 1))}>
                Previous
              </button>
              <span>Page {page + 1}</span>
              <button type="button" disabled={!hasMore} onClick={() => setPage((p) => p + 1)}>
                Next
              </button>
            </div>
          </>
        )}

        <DiffModal row={detailRow} onClose={() => setDetailRow(null)} />
      </div>
    </DashboardWorkspaceLayout>
  );
}
