import PortalDateInput from "./PortalDateInput";
// Ready-made reports (PI 2026-11-06): one click, preview on the page or
// download as PDF / CSV. Built by backend/ready_reports.py; the page only
// draws what the server sends (tables, and bar charts as plain CSS bars).
import React, { useEffect, useState } from "react";
import { Download, Eye, FileText } from "lucide-react";
import api from "../api/axios";
import { SITE_ORDER } from "../utils/siteNames";
import { formatSiteName } from "./dashboard/siteLabels";
import { termsParam, toggleTerm } from "../utils/readyReportTerms";
import SpuriousDecision, { DECISIONS, decisionKey } from "./SpuriousDecision";

// "2026-11-30..." -> "30/11/2026"
export const fmtDate = iso => {
  const m = String(iso || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
};

const COLOURS = ["#1d4ed8", "#0f766e", "#b45309", "#7c3aed", "#be123c", "#15803d"];

function apiError(err, fallback) {
  const d = err?.response?.data?.detail;
  return typeof d === "string" ? d : fallback;
}

function Bars({ chart }) {
  const top = Math.max(1, ...chart.series.flatMap(s => s.values));
  const max = chart.unit === "%" && top <= 100 ? 100 : top;
  return (
    <figure className="rr-chart">
      <figcaption>{chart.title}</figcaption>
      {chart.series.length > 1 && (
        <div className="rr-legend">
          {chart.series.map((s, i) => (
            <span key={s.name}><i style={{ background: COLOURS[i % COLOURS.length] }} />{s.name}</span>
          ))}
        </div>
      )}
      {chart.labels.map((label, li) => (
        <div key={label} className="rr-bar-row">
          <span className="rr-bar-label" title={label}>{label}</span>
          <span className="rr-bar-set">
            {chart.series.map((s, si) => {
              const v = s.values[li] || 0;
              return (
                <span key={s.name} className="rr-bar-line">
                  <span className="rr-bar" style={{ width: `${(100 * v) / max}%`, background: COLOURS[si % COLOURS.length] }} />
                  <span className="rr-bar-value">{chart.unit === "%" ? `${v}%` : v}</span>
                </span>
              );
            })}
          </span>
        </div>
      ))}
    </figure>
  );
}

// Line chart (monthly TSC recruitment graph): x = labels, one line per
// series (null = no point), dashed / dotted as the server says, optional target line.
const LINE_COLOURS = ["#64748b", "#00132c", "#c2410c"];

export function Lines({ chart }) {
  const W = 640, H = 240, L = 40, R = 10, T = 10, B = 34;
  const n = chart.labels.length;
  const vals = chart.series.flatMap(s => s.values).filter(v => v !== null && v !== undefined);
  const top = Math.max(1, chart.hline || 0, ...vals) * 1.08;
  const x = i => L + (n > 1 ? (i * (W - L - R)) / (n - 1) : 0);
  const y = v => T + (H - T - B) * (1 - v / top);
  const ticks = [0, 0.25, 0.5, 0.75, 1].map(f => Math.round(top * f / 1.08));
  const step = n > 18 ? 6 : 1;
  return (
    <figure className="rr-chart rr-line">
      <figcaption>{chart.title}</figcaption>
      <div className="rr-legend">
        {chart.series.map((s, i) => (
          <span key={s.name}><i style={{ background: LINE_COLOURS[i % LINE_COLOURS.length] }} />{s.name}</span>
        ))}
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={chart.title}>
        {ticks.map(t => (
          <g key={t}>
            <line x1={L} x2={W - R} y1={y(t)} y2={y(t)} stroke="#e2e8f0" />
            <text x={L - 4} y={y(t) + 3} fontSize="9" textAnchor="end" fill="#475569">{t}</text>
          </g>
        ))}
        {chart.labels.map((l, i) => ((i + 1) % step === 0 || i === 0) && (
          <text key={l} x={x(i)} y={H - B + 12} fontSize="9" textAnchor="middle" fill="#475569">{l}</text>
        ))}
        {chart.x_title && <text x={(L + W - R) / 2} y={H - 4} fontSize="9" textAnchor="middle" fill="#475569">{chart.x_title}</text>}
        {chart.hline ? (
          <g>
            <line x1={L} x2={W - R} y1={y(chart.hline)} y2={y(chart.hline)} stroke="#3b82f6" strokeDasharray="5 2 1 2" />
            <text x={W - R - 2} y={y(chart.hline) - 3} fontSize="9" textAnchor="end" fill="#1d4ed8">{chart.hline_label}</text>
          </g>
        ) : null}
        {chart.series.map((s, si) => {
          const pts = s.values.map((v, i) => (v === null || v === undefined ? null : `${x(i)},${y(v)}`)).filter(Boolean);
          return pts.length > 0 && (
            <polyline key={s.name} points={pts.join(" ")} fill="none" stroke={LINE_COLOURS[si % LINE_COLOURS.length]}
              strokeWidth={s.dash || s.dot ? 1.6 : 2.4} strokeDasharray={s.dash ? "6 3" : s.dot ? "1.5 2.5" : undefined} />
          );
        })}
      </svg>
    </figure>
  );
}

// Rows of the Spurious AE check with the site's decision on each flagged row.
// `decided` holds decisions saved on this page ({eid|key: decision or null}).
export function decisionText(d) {
  if (!d) return "";
  return `${DECISIONS[d.decision] || d.decision}: ${d.reason || ""}`;
}

export function DecisionTable({ sec, canDecide, decided, openOnly, setOpenOnly, onSaved }) {
  const iStatus = sec.columns.indexOf("Status");
  const iDecision = sec.columns.indexOf("Site decision");
  const rows = sec.rows.map((r, i) => {
    const item = sec.decide[i] || {};
    const k = decisionKey(item);
    const d = k in decided ? decided[k] : item.decision;
    const cells = [...r];
    if (item.flagged && k in decided) {
      if (iStatus >= 0) cells[iStatus] = d ? "Closed" : "Open";
      if (iDecision >= 0) cells[iDecision] = decisionText(d);
    }
    return { cells, item, d, i };
  });
  const open = rows.filter(x => x.item.flagged && !x.d).length;
  const shownRows = openOnly ? rows.filter(x => x.item.flagged && !x.d) : rows;
  return (
    <>
      <label className="rr-term sd-filter">
        <input type="checkbox" checked={openOnly} onChange={e => setOpenOnly(e.target.checked)} />
        Open flags only ({open})
      </label>
      <div className="rb-table-wrap">
        <table className="rb-table">
          <thead><tr>{sec.columns.map(c => <th key={c}>{c}</th>)}<th>Record decision</th></tr></thead>
          <tbody>
            {shownRows.length === 0
              ? <tr><td colSpan={sec.columns.length + 1} className="rb-muted">None.</td></tr>
              : shownRows.map(x => (
                <tr key={x.i}>
                  {x.cells.map((c, j) => <td key={j}>{String(c)}</td>)}
                  <td className="sd-cell">
                    <SpuriousDecision item={x.item} decision={x.d} canDecide={canDecide} onSaved={onSaved} />
                  </td>
                </tr>
              ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default function ReadyReports({ global, userSite }) {
  const [list, setList] = useState([]);
  const [site, setSite] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [shown, setShown] = useState(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  // AEs ticked per report that offers a choice (Spurious AE check); all to start
  const [picked, setPicked] = useState({});
  // reporting period per report that has fixed periods (Monthly TSC report); "" = the latest
  const [period, setPeriod] = useState({});
  // Monthly TSC reports as emailed (kept by the server), newest first
  const [sent, setSent] = useState([]);
  // Spurious AE check: decisions saved on this page (override the report's), and the open-only filter
  const [decided, setDecided] = useState({});
  const [openOnly, setOpenOnly] = useState(false);

  useEffect(() => {
    api.get("/reports/ready").then(res => {
      const rows = res.data || [];
      setList(rows);
      setPicked(Object.fromEntries(rows.filter(r => r.options).map(r => [r.key, new Set(r.options.map(o => o.key))])));
      if (rows.some(r => r.periods)) {
        api.get("/reports/tsc/sent").then(r => setSent(r.data || [])).catch(() => setSent([]));
      }
    }).catch(() => setList([]));
  }, []);

  // PI 2026-11-09: the IEC / DSMB summary goes monthly; one click sets the last calendar month.
  const lastMonth = () => {
    const now = new Date();
    const first = new Date(now.getFullYear(), now.getMonth() - 1, 1);
    const last = new Date(now.getFullYear(), now.getMonth(), 0);
    const iso = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
    setFrom(iso(first));
    setTo(iso(last));
    setShown(null);
  };

  const termsFor = r => (r?.options ? termsParam(r.options, picked[r.key]) : "");

  const params = key => {
    const r = list.find(x => x.key === key);
    const terms = termsFor(r);
    // a report with its own periods ignores the page's dates
    const [pf, pt] = (period[key] || "").split("|");
    const dates = r?.periods
      ? { ...(pf ? { date_from: pf } : {}), ...(pt ? { date_to: pt } : {}) }
      : { ...(from ? { date_from: from } : {}), ...(to ? { date_to: to } : {}) };
    return {
      ...(global && site ? { site } : {}),
      ...dates,
      ...(terms ? { terms } : {}),
    };
  };

  const pick = (key, termKey) => {
    setPicked(p => ({ ...p, [key]: toggleTerm(p[key], termKey) }));
    setShown(null);
  };

  const pickAll = (r, on) => {
    setPicked(p => ({ ...p, [r.key]: new Set(on ? r.options.map(o => o.key) : []) }));
    setShown(null);
  };

  const preview = async key => {
    setBusy(`${key}:view`);
    setError("");
    try {
      const res = await api.get(`/reports/ready/${key}`, { params: params(key) });
      setDecided({});
      setShown(res.data);
    } catch (err) {
      setError(apiError(err, "Could not build the report."));
    } finally {
      setBusy("");
    }
  };

  const download = async (key, format, sentId) => {
    setBusy(`${key}:${format}${sentId ? `:${sentId}` : ""}`);
    setError("");
    try {
      const res = sentId
        ? await api.get(`/reports/tsc/sent/${sentId}/pdf`, { responseType: "blob" })
        : await api.get(`/reports/ready/${key}/download`, { params: { ...params(key), format }, responseType: "blob" });
      const cd = res.headers?.["content-disposition"] || "";
      const name = (cd.match(/filename="([^"]+)"/) || [])[1] || `portal_${key}.${format}`;
      const url = URL.createObjectURL(res.data);
      const a = document.createElement("a");
      a.href = url;
      a.download = name;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (err) {
      let msg = "Download failed.";
      try { msg = JSON.parse(await err.response.data.text()).detail || msg; } catch { /* not JSON */ }
      setError(msg);
    } finally {
      setBusy("");
    }
  };

  return (
    <section className="rb-card rr-root" aria-label="Ready-made reports">
      <h2>Ready-made reports</h2>
      <p className="rb-note">
        One click: preview here, or download a PDF (tables and charts) or CSV (opens in Excel). IDs only, nothing by
        study arm. Every download is recorded in the audit trail.
      </p>
      <div className="rr-filters">
        {global ? (
          <label className="rb-field">
            <span>Site</span>
            <select value={site} onChange={e => { setSite(e.target.value); setShown(null); }}>
              <option value="">All sites (with comparison)</option>
              {SITE_ORDER.map(s => <option key={s} value={s}>{formatSiteName(s)}</option>)}
            </select>
          </label>
        ) : <p className="rb-note">Site: {formatSiteName(userSite)}</p>}
        <label className="rb-field">
          <span>From</span>
          <PortalDateInput value={from} onChange={e => { setFrom(e.target.value); setShown(null); }} />
        </label>
        <label className="rb-field">
          <span>to</span>
          <PortalDateInput value={to} onChange={e => { setTo(e.target.value); setShown(null); }} />
        </label>
        <button type="button" className="rb-btn" onClick={lastMonth}>Last month</button>
      </div>
      <p className="rb-note">
        Dates are the screening date, except the AE summary, where they are the AE start date (it also shows
        everything up to the end date), and Data queries, where they are the date a query was raised (leave
        them empty for all queries as they stand now). In the Spurious AE check they are the AE start date. Blender check, Follow-up due and Outcome matrix ignore the dates. The Monthly TSC report has its own period list.
      </p>
      {error && <div className="rb-error" role="alert">{error}</div>}
      <div className="rr-cards">
        {list.map(r => (
          <div key={r.key} className={`rr-card${shown?.key === r.key ? " rr-card--on" : ""}`}>
            <strong><FileText size={14} aria-hidden="true" /> {r.title}</strong>
            <span className="rb-note">{r.description}</span>
            {r.periods && (
              <label className="rb-field rr-period">
                <span>Reporting period</span>
                <select value={period[r.key] || ""} onChange={e => { setPeriod(p => ({ ...p, [r.key]: e.target.value })); setShown(null); }}>
                  {r.periods.length === 0 && <option value="">14/10/2026 to 30/11/2026 (still running)</option>}
                  {r.periods.map((p, i) => (
                    <option key={p.from} value={i === 0 ? "" : `${p.from}|${p.to}`}>{p.label}{i === 0 ? " (latest)" : ""}</option>
                  ))}
                </select>
              </label>
            )}
            {r.periods && sent.length > 0 && (
              <div className="rr-sent">
                <span>Sent to the PIs (the PDF exactly as emailed)</span>
                <ul>
                  {sent.map(x => (
                    <li key={x.id}>
                      <button type="button" className="rb-link" disabled={!!busy}
                        onClick={() => download(r.key, "pdf", x.id)}>
                        <Download size={12} aria-hidden="true" /> {fmtDate(x.from)} to {fmtDate(x.to)}
                      </button>
                      <span className="rb-muted"> sent {fmtDate(x.sent_at)}{x.recipients ? ` to ${x.recipients}` : ""}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}
            {r.options && (
              <fieldset className="rr-terms">
                <legend>AEs to check</legend>
                <label className="rr-term rr-term--all">
                  <input type="checkbox"
                    checked={picked[r.key]?.size === r.options.length}
                    onChange={e => pickAll(r, e.target.checked)} />
                  All
                </label>
                {r.options.map(o => (
                  <label key={o.key} className="rr-term">
                    <input type="checkbox" checked={!!picked[r.key]?.has(o.key)} onChange={() => pick(r.key, o.key)} />
                    {o.label}
                  </label>
                ))}
                {termsFor(r) === null && <span className="rb-error" role="alert">Tick at least one AE.</span>}
              </fieldset>
            )}
            <div className="rr-card-actions">
              <button type="button" className="rb-btn" onClick={() => preview(r.key)} disabled={!!busy || termsFor(r) === null}>
                <Eye size={14} /> {busy === `${r.key}:view` ? "Building…" : "Preview"}
              </button>
              <button type="button" className="rb-btn rb-btn--primary" onClick={() => download(r.key, "pdf")} disabled={!!busy || termsFor(r) === null}>
                <Download size={14} /> {busy === `${r.key}:pdf` ? "Preparing…" : "PDF"}
              </button>
              <button type="button" className="rb-btn" onClick={() => download(r.key, "csv")} disabled={!!busy || termsFor(r) === null}>
                <Download size={14} /> {busy === `${r.key}:csv` ? "Preparing…" : "CSV"}
              </button>
            </div>
          </div>
        ))}
      </div>
      {shown && (
        <div className="rr-report" aria-label={shown.title}>
          <h3>{shown.title} <span className="rb-muted">— {shown.scope} · {shown.generated_at}</span></h3>
          {shown.sections.map(sec => (
            <div key={sec.title} className="rr-section">
              <h4>{sec.title}</h4>
              {sec.note && <p className="rb-note">{sec.note}</p>}
              {sec.chart && sec.chart.labels.length > 0 && (sec.chart.type === "line" ? <Lines chart={sec.chart} /> : <Bars chart={sec.chart} />)}
              {sec.decide ? (
                <DecisionTable sec={sec} canDecide={!!shown.can_decide} decided={decided} openOnly={openOnly}
                  setOpenOnly={setOpenOnly}
                  onSaved={(item, d) => setDecided(m => ({ ...m, [decisionKey(item)]: d }))} />
              ) : (
              <div className="rb-table-wrap">
                <table className="rb-table">
                  <thead><tr>{sec.columns.map(c => <th key={c}>{c}</th>)}</tr></thead>
                  <tbody>
                    {sec.rows.length === 0
                      ? <tr><td colSpan={sec.columns.length} className="rb-muted">None.</td></tr>
                      : sec.rows.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{String(c)}</td>)}</tr>)}
                  </tbody>
                </table>
              </div>
              )}
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
