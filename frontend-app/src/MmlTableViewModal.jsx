import React, { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createPortal, flushSync } from "react-dom";
import { ChevronDown, ChevronRight, Copy, Printer, X } from "lucide-react";
import { formatDateToDDMMYYYY, formatTimeAmPm } from "./utils/datetime";
import { dayOfLifeSpan } from "./utils/dayOfLife";
import { dmsWindowEnd, dmsWindowStart } from "./utils/dmsDayWindow";
import {
  formatMmlTableCell,
  formatMmlTableDetailLines,
  MML_TABLE_VIEW_GROUPS,
  MML_TABLE_PARAM_FILTERS,
  MML_TABLE_MODE_FILTERS,
  mmlDayPassesTableFilters,
  mmlVisibleTableRowIds,
  mmlDayFilledParamLabels,
  mmlDayFilledCount,
  mmlRowEmptyForDays,
  buildMmlTableViewCsv,
} from "./utils/mmlTableView";

// Day of life over the SHEET window (08:00 -> 08:00; the first sheet starts
// at birth), not over the calendar date (PI 2026-12-01).
function dolSubtitleForDate(birth, ymd) {
  if (!birth || !ymd) return null;
  const pad = (n) => String(n).padStart(2, "0");
  const dobYmd = `${birth.getFullYear()}-${pad(birth.getMonth() + 1)}-${pad(birth.getDate())}`;
  const tobHm = `${pad(birth.getHours())}:${pad(birth.getMinutes())}`;
  const from = dmsWindowStart(ymd, dobYmd, tobHm);
  const to = dmsWindowEnd(ymd, dobYmd, tobHm);
  if (!from || !to || to <= birth) return null;
  // the first sheet starts exactly at birth: pass no start so the span reports "born"
  const span = dayOfLifeSpan(birth, from.getTime() <= birth.getTime() ? null : from, to);
  if (!span) return null;
  const last = span.switches.length ? span.switches[span.switches.length - 1].day : null;
  const dol = `DOL ${span.startDay}${last ? ` → ${last}` : ""}`;
  if (span.born) {
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `Born ${span.born.getDate()} ${months.at(span.born.getMonth())} ${formatTimeAmPm(tobHm)} · ${dol}`;
  }
  return dol;
}

function sheetModePillLabel(mode) {
  if (mode === "correction") return "Corrections";
  if (mode === "closed") return "View only";
  return "Open";
}

function metaVal(x) {
  return x != null && String(x).trim() !== "" ? String(x).trim() : "—";
}

function getMmlTvPrintPortal() {
  let el = document.getElementById("mml-tv-print-portal");
  if (!el) {
    el = document.createElement("div");
    el.id = "mml-tv-print-portal";
    document.body.appendChild(el);
  }
  return el;
}

function dayColumnSummary(entries, paramFilters) {
  const n = mmlDayFilledCount(entries);
  if (!n) return "No saved fields";
  const names = mmlDayFilledParamLabels(entries);
  if (paramFilters?.length) {
    const quick = MML_TABLE_PARAM_FILTERS.filter(f => paramFilters.includes(f.id)).map(f => f.label);
    const tags = quick.length ? quick : names.slice(0, 3);
    return `${n} field${n === 1 ? "" : "s"} · ${tags.join(" · ")}`;
  }
  if (names.length <= 3) return `${n} field${n === 1 ? "" : "s"} · ${names.join(" · ")}`;
  return `${n} fields · ${names.slice(0, 2).join(" · ")} +${names.length - 2}`;
}

function MmlTableViewCell({ row, entries, date, expanded, onToggle, emphasized }) {
  const summary = formatMmlTableCell(entries, row);
  const details = formatMmlTableDetailLines(entries, row);
  const canExpand = summary !== "—" && details.length > 0;
  const showDetails = canExpand && expanded;
  const filled = summary !== "—";

  if (!canExpand) {
    return (
      <td className={`mml-tv-cell mml-tv-cell--empty${filled ? " mml-tv-cell--filled" : ""}`}>
        {summary}
      </td>
    );
  }

  return (
    <td className={`mml-tv-cell mml-tv-cell--filled${expanded ? " mml-tv-cell--open" : ""}${emphasized ? " mml-tv-cell--col-focus" : ""}`}>
      <button
        type="button"
        className="mml-tv-cell-btn"
        onClick={onToggle}
        aria-expanded={expanded}
        title={expanded ? "Collapse readings" : "Show each reading with time"}
      >
        <span className="mml-tv-cell-summary">{summary}</span>
        <ChevronDown size={14} className={`mml-tv-chevron${expanded ? " mml-tv-chevron--open" : ""}`} />
      </button>
      {showDetails && (
        <ul className="mml-tv-detail-list">
          {details.map((line, i) => (
            <li key={`${date}-${row.id}-${i}`}>{line}</li>
          ))}
        </ul>
      )}
    </td>
  );
}

export default function MmlTableViewModal({
  open,
  onClose,
  loading,
  allDays,
  birth,
  patientMeta = {},
  onGotoDate,
  onDrillRow,
}) {
  const [paramFilters, setParamFilters] = useState([]);
  const [modeFilter, setModeFilter] = useState("all");
  const [showEmptyDays, setShowEmptyDays] = useState(false);
  const [hideEmptyRows, setHideEmptyRows] = useState(false);
  const [expandedCells, setExpandedCells] = useState(() => new Set());
  const [expandedSections, setExpandedSections] = useState(() => new Set());
  const [focusedColIndex, setFocusedColIndex] = useState(0);
  const gridRef = useRef(null);

  useEffect(() => {
    if (!open) return;
    setParamFilters([]);
    setModeFilter("all");
    setShowEmptyDays(false);
    setHideEmptyRows(false);
    setExpandedCells(new Set());
    setExpandedSections(new Set());
    setFocusedColIndex(0);
  }, [open, allDays]);

  const daysWithData = useMemo(
    () => (allDays || []).filter(d => d.hasData !== false),
    [allDays],
  );

  const sourceDays = useMemo(
    () => (showEmptyDays ? (allDays || []) : daysWithData),
    [allDays, daysWithData, showEmptyDays],
  );

  const filteredDays = useMemo(
    () => sourceDays.filter(day =>
      mmlDayPassesTableFilters(day.entries || {}, day.mode || "open", {
        paramFilterIds: paramFilters,
        modeFilter,
      }),
    ),
    [sourceDays, paramFilters, modeFilter],
  );

  const visibleRowIds = useMemo(
    () => mmlVisibleTableRowIds(paramFilters),
    [paramFilters],
  );

  const toggleParamFilter = (id) => {
    setParamFilters(prev => (prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]));
    setExpandedCells(new Set());
  };

  const toggleCell = (rowId, date) => {
    const key = `${rowId}|${date}`;
    setExpandedCells(prev => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const toggleSection = (section) => {
    setExpandedSections(prev => {
      const next = new Set(prev);
      if (next.has(section)) next.delete(section);
      else next.add(section);
      return next;
    });
  };

  const expandAllSections = () => {
    setExpandedSections(new Set(MML_TABLE_VIEW_GROUPS.map(g => g.section)));
  };

  const collapseAllSections = () => setExpandedSections(new Set());

  const expandAllCells = useCallback(() => {
    const next = new Set();
    MML_TABLE_VIEW_GROUPS.forEach(group => {
      group.rows.forEach(row => {
        if (visibleRowIds && !visibleRowIds.has(row.id)) return;
        filteredDays.forEach(({ date, entries }) => {
          const summary = formatMmlTableCell(entries, row);
          const details = formatMmlTableDetailLines(entries, row);
          if (summary !== "—" && details.length > 0) next.add(`${row.id}|${date}`);
        });
      });
    });
    setExpandedCells(next);
  }, [filteredDays, visibleRowIds]);

  const collapseAllCells = () => setExpandedCells(new Set());

  const copyCsv = async () => {
    const csv = buildMmlTableViewCsv({
      days: filteredDays,
      groups: MML_TABLE_VIEW_GROUPS,
      visibleRowIds,
      hideEmptyRows,
      formatDate: formatDateToDDMMYYYY,
    });
    try {
      await navigator.clipboard.writeText(csv);
    } catch {
      const ta = document.createElement("textarea");
      ta.value = csv;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand("copy");
      document.body.removeChild(ta);
    }
  };

  const printTable = () => {
    flushSync(() => {
      setExpandedSections(new Set(MML_TABLE_VIEW_GROUPS.map(g => g.section)));
      setExpandedCells(new Set());
    });
    document.body.classList.add("mml-tv-printing");
    const cleanup = () => {
      document.body.classList.remove("mml-tv-printing");
      window.removeEventListener("afterprint", cleanup);
    };
    window.addEventListener("afterprint", cleanup);
    window.setTimeout(cleanup, 5000);
    window.requestAnimationFrame(() => {
      window.requestAnimationFrame(() => window.print());
    });
  };

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
        return;
      }
      if (!filteredDays.length) return;
      if (e.key === "ArrowLeft") {
        e.preventDefault();
        setFocusedColIndex(i => Math.max(0, i - 1));
      }
      if (e.key === "ArrowRight") {
        e.preventDefault();
        setFocusedColIndex(i => Math.min(filteredDays.length - 1, i + 1));
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose, filteredDays.length]);

  const colWidthClass = filteredDays.length <= 2
    ? "mml-tv-cols-few"
    : filteredDays.length >= 6
      ? "mml-tv-cols-many"
      : "";

  if (!open) return null;

  return createPortal(
    <div className="rcn-modal-overlay mml-tv-overlay" onClick={onClose}>
      <div
        className="rcn-modal rcn-modal--wide mml-tv-modal"
        onClick={e => e.stopPropagation()}
        role="dialog"
        aria-labelledby="mml-table-view-title"
      >
        <div className="rcn-modal-header mml-tv-header">
          <div className="mml-tv-header-titles">
            <h3 id="mml-table-view-title">DMS — all days &amp; parameters</h3>
            <p className="mml-tv-header-study">PORTAL Trial · Daily Monitoring Sheet (Helper 1)</p>
          </div>
          <button className="rcn-modal-close" type="button" onClick={onClose} aria-label="Close">
            <X size={18} />
          </button>
        </div>
        <dl className="mml-tv-patient-meta" aria-label="Patient identifiers">
          <div className="mml-tv-patient-meta-item">
            <dt>Enrolment ID</dt>
            <dd>{metaVal(patientMeta.enrollmentId)}</dd>
          </div>
          <div className="mml-tv-patient-meta-item">
            <dt>Baby UID</dt>
            <dd>{metaVal(patientMeta.babyUid)}</dd>
          </div>
          <div className="mml-tv-patient-meta-item">
            <dt>Gestation</dt>
            <dd>{metaVal(patientMeta.gestation)}</dd>
          </div>
          <div className="mml-tv-patient-meta-item">
            <dt>Mother&apos;s name</dt>
            <dd>{metaVal(patientMeta.motherName)}</dd>
          </div>
          <div className="mml-tv-patient-meta-item mml-tv-patient-meta-item--printed">
            <dt>Printed</dt>
            <dd>{formatDateToDDMMYYYY(new Date())}</dd>
          </div>
        </dl>
        <div className="rcn-modal-body rcn-table-view-body mml-tv-body">
          {loading ? (
            <p className="rcn-table-view-empty">Loading all days…</p>
          ) : !(allDays || []).length ? (
            <p className="rcn-table-view-empty">No sheet dates yet.</p>
          ) : (
            <>
              <div className="mml-tv-sticky-toolbar">
                <div className="mml-tv-filters" role="group" aria-label="Table view filters">
                  <div className="mml-tv-filter-row">
                    <span className="mml-tv-filter-label">Days with</span>
                    <div className="mml-tv-filter-chips">
                      {MML_TABLE_PARAM_FILTERS.map(f => (
                        <button
                          key={f.id}
                          type="button"
                          className={`mml-tv-filter-chip${paramFilters.includes(f.id) ? " mml-tv-filter-chip--on" : ""}`}
                          onClick={() => toggleParamFilter(f.id)}
                        >
                          {f.label}
                        </button>
                      ))}
                      {paramFilters.length > 0 && (
                        <button
                          type="button"
                          className="mml-tv-filter-clear"
                          onClick={() => { setParamFilters([]); setExpandedCells(new Set()); }}
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  <div className="mml-tv-filter-row">
                    <span className="mml-tv-filter-label">Sheet mode</span>
                    <div className="mml-tv-filter-chips">
                      {MML_TABLE_MODE_FILTERS.map(f => (
                        <button
                          key={f.id}
                          type="button"
                          className={`mml-tv-filter-chip${modeFilter === f.id ? " mml-tv-filter-chip--on" : ""}`}
                          onClick={() => { setModeFilter(f.id); setExpandedCells(new Set()); }}
                        >
                          <span className="mml-tv-filter-chip-label">{f.label}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                  <div className="mml-tv-filter-row mml-tv-filter-row--toggles">
                    <label className="mml-tv-toggle">
                      <input
                        type="checkbox"
                        checked={showEmptyDays}
                        onChange={e => setShowEmptyDays(e.target.checked)}
                      />
                      Show empty sheet dates
                    </label>
                    <label className="mml-tv-toggle">
                      <input
                        type="checkbox"
                        checked={hideEmptyRows}
                        onChange={e => setHideEmptyRows(e.target.checked)}
                      />
                      Hide empty parameters
                    </label>
                  </div>
                  <p className="mml-tv-mode-legend">
                    Past sheets = correction + view-only days · Corrections = edit-only past sheets · View-only = locked days
                  </p>
                  <p className="mml-tv-filter-hint">
                    Showing {filteredDays.length} of {sourceDays.length} day
                    {sourceDays.length === 1 ? "" : "s"}
                    {paramFilters.length ? " · parameter rows narrowed to match" : ""}.
                    Use ← → to highlight a day column · Esc to close.
                  </p>
                </div>
                <div className="mml-tv-actions">
                  <button type="button" className="mml-tv-action-btn" onClick={expandAllSections}>
                    Expand sections
                  </button>
                  <button type="button" className="mml-tv-action-btn" onClick={collapseAllSections}>
                    Collapse sections
                  </button>
                  <button type="button" className="mml-tv-action-btn" onClick={expandAllCells}>
                    Expand all cells
                  </button>
                  <button type="button" className="mml-tv-action-btn" onClick={collapseAllCells}>
                    Collapse all cells
                  </button>
                  <button type="button" className="mml-tv-action-btn" onClick={copyCsv}>
                    <Copy size={14} aria-hidden /> Copy CSV
                  </button>
                  <button type="button" className="mml-tv-action-btn" onClick={printTable}>
                    <Printer size={14} aria-hidden /> Print
                  </button>
                </div>
              </div>

              {filteredDays.length === 0 ? (
                <div className="rcn-table-view-empty mml-tv-empty-filters">
                  <p>No days match these filters.</p>
                  {(daysWithData.length > 0 || sourceDays.length > 0) && (
                    <p className="mml-tv-empty-filters-hint">
                      Saved days include:{" "}
                      {(showEmptyDays ? allDays : daysWithData).map((day, i) => (
                        <span key={day.date}>
                          {i > 0 ? "; " : ""}
                          <strong>{formatDateToDDMMYYYY(day.date)}</strong>
                          {" — "}
                          {(mmlDayFilledParamLabels(day.entries).join(", ") || "no saved fields")}
                        </span>
                      ))}
                      . Clear or change filters to see them.
                    </p>
                  )}
                </div>
              ) : (
                <div className="rcn-table-view-scroll mml-tv-grid-scroll" ref={gridRef}>
                  <p className="mml-tv-scroll-hint" aria-hidden="true">Scroll sideways for more days →</p>
                  <table className={`rcn-table-view rcn-table-view--vertical mml-tv-table ${colWidthClass}`}>
                    <thead>
                      <tr>
                        <th className="rcn-table-view-field-header">Parameter</th>
                        {filteredDays.map(({ date, mode, entries }, colIdx) => {
                          const modeKey = mode || "open";
                          const dol = dolSubtitleForDate(birth, date);
                          return (
                            <th
                              key={date}
                              className={`rcn-table-view-day-header${colIdx === focusedColIndex ? " mml-tv-day-header--focus" : ""}`}
                            >
                              <button
                                type="button"
                                className="rcn-table-view-goto-btn"
                                onClick={() => onGotoDate(date)}
                                title="Open this sheet date"
                              >
                                {formatDateToDDMMYYYY(date)}
                              </button>
                              {dol && <span className="mml-tv-dol-line">{dol}</span>}
                              <span className={`mml-sheet-mode-pill mml-sheet-mode-pill--${modeKey} mml-tv-header-pill`}>
                                {sheetModePillLabel(modeKey)}
                              </span>
                              <span className="mml-tv-day-summary">{dayColumnSummary(entries, paramFilters)}</span>
                            </th>
                          );
                        })}
                      </tr>
                    </thead>
                    <tbody>
                      {MML_TABLE_VIEW_GROUPS.map((group, gIdx) => {
                        const sectionOpen = expandedSections.has(group.section);
                        let rows = visibleRowIds
                          ? group.rows.filter(r => visibleRowIds.has(r.id))
                          : group.rows;
                        if (hideEmptyRows) rows = rows.filter(r => !mmlRowEmptyForDays(r, filteredDays));
                        if (!rows.length) return null;
                        const rowEmptyAll = rows.every(r => mmlRowEmptyForDays(r, filteredDays));
                        return (
                          <React.Fragment key={group.section}>
                            <tr
                              className={`rcn-table-view-section-row mml-tv-section-row${gIdx % 2 ? " mml-tv-section-row--alt" : ""}`}
                            >
                              <td className="rcn-table-view-field-cell mml-tv-section-label-cell">
                                <button
                                  type="button"
                                  className="mml-tv-section-toggle"
                                  onClick={() => toggleSection(group.section)}
                                  aria-expanded={sectionOpen}
                                >
                                  {sectionOpen ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
                                  {group.section}
                                  {!sectionOpen && !rowEmptyAll ? (
                                    <span className="mml-tv-section-badge">has data</span>
                                  ) : null}
                                </button>
                              </td>
                              <td
                                className="mml-tv-section-fill"
                                colSpan={Math.max(filteredDays.length, 1)}
                                aria-hidden="true"
                              />
                            </tr>
                            {sectionOpen && rows.map(row => {
                              const rowEmpty = mmlRowEmptyForDays(row, filteredDays);
                              return (
                                <tr
                                  key={row.id}
                                  className={rowEmpty ? "mml-tv-row--empty" : "mml-tv-row--filled"}
                                >
                                  <td className="rcn-table-view-field-cell">
                                    <button
                                      type="button"
                                      className="mml-tv-row-drill"
                                      onClick={() => {
                                        const withData = filteredDays.find(d => formatMmlTableCell(d.entries, row) !== "—");
                                        const date = withData?.date
                                          ?? filteredDays[focusedColIndex]?.date
                                          ?? filteredDays[0]?.date;
                                        onDrillRow(date, row);
                                      }}
                                      title="Open this parameter on a sheet date (← → highlights column)"
                                    >
                                      {row.label}
                                    </button>
                                  </td>
                                  {filteredDays.map(({ date, entries }, colIdx) => (
                                    <MmlTableViewCell
                                      key={`${row.id}-${date}`}
                                      row={row}
                                      entries={entries}
                                      date={date}
                                      expanded={expandedCells.has(`${row.id}|${date}`)}
                                      onToggle={() => toggleCell(row.id, date)}
                                      emphasized={colIdx === focusedColIndex}
                                    />
                                  ))}
                                </tr>
                              );
                            })}
                          </React.Fragment>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              )}
            </>
          )}
        </div>
      </div>
    </div>,
    getMmlTvPrintPortal(),
  );
}