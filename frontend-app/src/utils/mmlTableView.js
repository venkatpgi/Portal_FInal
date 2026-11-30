/**
 * DMS "Table View" — all calendar days × every parameter (read-only summary).
 * Mirrors Helper 2/4/5 table view; uses saved /minimal-monitoring/.../on/{date} rows.
 */

import { formatTimeAmPm } from "./datetime";

const META = new Set(["id", "date", "time", "slot_time"]);

/** Quick filters: shrink day columns to sheets that match a parameter or mode. */
export const MML_TABLE_PARAM_FILTERS = [
  { id: "blood_gas", label: "Blood gas", blocks: ["resp_b"] },
  { id: "glucose", label: "Glucose", blocks: ["met_a"], keys: ["glucose"] },
  { id: "feeds", label: "Feeds", blocks: ["gi_a"] },
  { id: "vitals", label: "Vitals", blocks: ["cv_a"] },
];

export const MML_TABLE_MODE_FILTERS = [
  { id: "all", label: "All modes" },
  { id: "past_only", label: "Past sheets" },
  { id: "correction", label: "Corrections" },
  { id: "closed", label: "View-only" },
];

/** When parameter day-filters are on, optionally show only matching parameter rows. */
export const MML_PARAM_FILTER_ROW_IDS = {
  blood_gas: ["resp_b"],
  glucose: ["met_a"],
  feeds: ["gi_a"],
  vitals: ["cv_a_bp", "cv_a_temp"],
};

export function mmlVisibleTableRowIds(paramFilterIds) {
  if (!paramFilterIds?.length) return null;
  const ids = new Set();
  paramFilterIds.forEach(fid => {
    (MML_PARAM_FILTER_ROW_IDS[fid] || []).forEach(r => ids.add(r));
  });
  return ids.size ? ids : null;
}

function ans(v) {
  return v !== null && v !== undefined && v !== "" && !(Array.isArray(v) && v.length === 0);
}

export function mmlRowHasClinical(entry) {
  if (!entry || typeof entry !== "object") return false;
  return Object.entries(entry).some(([k, v]) => !META.has(k) && ans(v));
}

function blockHasClinical(entries, block) {
  return listClinical(entries, block).length > 0;
}

/** Match MinimalMonitoringLog `hydrateEntries`: merge entries_json + legacy flat columns. */
export function mmlEntriesFromSheet(data) {
  if (!data) return {};
  const recordDate = String(data.record_date || "").slice(0, 10);
  const entries = {};
  if (data.entries_json) {
    try {
      const parsed =
        typeof data.entries_json === "string" ? JSON.parse(data.entries_json) : data.entries_json;
      if (parsed && typeof parsed === "object") {
        Object.keys(parsed).forEach(k => {
          if (Array.isArray(parsed[k]) && parsed[k].length) entries[k] = parsed[k];
        });
      }
    } catch {
      /* legacy flat below */
    }
  }
  const push = (block, entry) => {
    if (!entries[block]) entries[block] = [];
    entries[block].push(entry);
  };
  const slot0 = { slot_time: "00:00", time: "00:00", date: recordDate };

  if (
    !blockHasClinical(entries, "cv_a")
    && (data.axillary_temp != null || data.sbp != null || data.dbp != null || data.map_value != null)
  ) {
    push("cv_a", {
      ...slot0,
      axillary_temp: data.axillary_temp ?? "",
      sbp: data.sbp ?? "",
      dbp: data.dbp ?? "",
      map_value: data.map_value ?? "",
    });
  }
  if (!blockHasClinical(entries, "resp_b") && (data.ph != null || data.pao2 != null || data.paco2 != null)) {
    push("resp_b", {
      ...slot0,
      ph: data.ph ?? "",
      pao2: data.pao2 ?? "",
      paco2: data.paco2 ?? "",
    });
  }
  if (!blockHasClinical(entries, "met_a") && data.glucose != null && data.glucose !== "") {
    push("met_a", { ...slot0, glucose: String(data.glucose) });
  }
  if (
    !blockHasClinical(entries, "gi_a")
    && data.cumulative_feed_volume != null
    && data.cumulative_feed_volume !== ""
  ) {
    push("gi_a", {
      ...slot0,
      status: "EF",
      milk_type: "",
      volume_ml: String(data.cumulative_feed_volume),
    });
  }
  if (!blockHasClinical(entries, "cv_b") && ans(data.fluid_bolus_given)) {
    push("cv_b", { ...slot0, fluid_bolus_given: data.fluid_bolus_given });
  }
  if (!blockHasClinical(entries, "resp_c") && (
    data.apnea_episodes != null || data.desaturation_episodes != null
  )) {
    push("resp_c", {
      ...slot0,
      apnea_episodes: data.apnea_episodes ?? "",
      desaturation_episodes: data.desaturation_episodes ?? "",
      severe_desaturation_episodes: data.severe_desaturation_episodes ?? "",
    });
  }
  if (!blockHasClinical(entries, "met_b") && (
    data.alp != null || data.total_calcium != null || data.phosphorus != null
  )) {
    push("met_b", {
      ...slot0,
      alp: data.alp ?? "",
      total_calcium: data.total_calcium ?? "",
      phosphorus: data.phosphorus ?? "",
    });
  }
  if (!blockHasClinical(entries, "gi_b") && ans(data.direct_bilirubin)) {
    push("gi_b", { ...slot0, direct_bilirubin: data.direct_bilirubin });
  }
  return entries;
}

function mmlTableRowShortLabel(row) {
  const m = String(row.label || "").match(/^[\d.]+\s*[A-Z]?\s+(.+)$/);
  return m ? m[1] : row.label;
}

/** Per-day filled-parameter names (all table rows, not only quick filters). */
export function mmlDayFilledParamLabels(entries) {
  const out = [];
  for (const g of MML_TABLE_VIEW_GROUPS) {
    for (const row of g.rows) {
      if (formatMmlTableCell(entries, row) !== "—") out.push(mmlTableRowShortLabel(row));
    }
  }
  return out;
}

/** Labels of parameters with data on this sheet (for empty-state hints). */
export function mmlDayParamLabels(entries) {
  return mmlDayFilledParamLabels(entries);
}

export function mmlSheetHasSavedData(data) {
  if (!data) return false;
  const entries = mmlEntriesFromSheet(data);
  if (Object.values(entries).some(arr => Array.isArray(arr) && arr.some(mmlRowHasClinical))) return true;
  const flatKeys = [
    "fluid_bolus_given", "vasoactive_drugs", "pda_agent", "respiratory_modes", "ph", "pao2", "paco2",
    "apnea_episodes", "alp", "direct_bilirubin", "ventriculomegaly_severity", "transfusion_products",
    "weight_kg",
  ];
  return flatKeys.some(k => ans(data[k]));
}

function listClinical(entries, block) {
  return (entries?.[block] || []).filter(mmlRowHasClinical);
}

function numRange(list, key, unit = "") {
  const nums = list.map(e => Number(e[key])).filter(Number.isFinite);
  if (!nums.length) return "";
  const min = Math.min(...nums);
  const max = Math.max(...nums);
  const core = min === max ? String(min) : `${min}–${max}`;
  return unit ? `${core} ${unit}` : core;
}

function atTime(e) {
  const t = (e.time || e.slot_time || "").trim();
  return t || "";
}

function timeLabel(e) {
  const t = atTime(e);
  return t ? formatTimeAmPm(t) : "—";
}

function sortByTime(list) {
  return list.slice().sort((a, b) => {
    const at = atTime(a);
    const bt = atTime(b);
    if (at && bt) return at.localeCompare(bt);
    if (at) return -1;
    if (bt) return 1;
    return 0;
  });
}

export function mmlDayHasParamFilter(entries, filterId) {
  const spec = MML_TABLE_PARAM_FILTERS.find(f => f.id === filterId);
  if (!spec) return true;
  return spec.blocks.some(block => {
    let list = listClinical(entries, block);
    if (spec.keys?.length) list = list.filter(e => rowHasKeys(e, spec.keys));
    return list.length > 0;
  });
}

export function mmlDayPassesTableFilters(entries, sheetMode, { paramFilterIds = [], modeFilter = "all" } = {}) {
  if (modeFilter === "past_only" && sheetMode === "open") return false;
  if (modeFilter === "correction" && sheetMode !== "correction") return false;
  if (modeFilter === "closed" && sheetMode !== "closed") return false;
  if (paramFilterIds.length) {
    return paramFilterIds.some(id => mmlDayHasParamFilter(entries, id));
  }
  return true;
}

function joinBrief(list, fmt) {
  return list
    .map(e => {
      const body = fmt(e);
      if (!body) return "";
      const t = atTime(e);
      return t ? `${body} (${t})` : body;
    })
    .filter(Boolean)
    .join("; ");
}

export const MML_TABLE_VIEW_GROUPS = [
  {
    section: "5.1 Vitals & cardiovascular",
    rows: [
      { id: "cv_a_bp", label: "5.1.A Blood pressure", block: "cv_a", keys: ["sbp", "dbp", "map_value"] },
      { id: "cv_a_temp", label: "5.1.B Temperature", block: "cv_a", keys: ["axillary_temp"] },
      { id: "cv_b", label: "5.1.C Fluid bolus", block: "cv_b" },
      { id: "cv_c", label: "5.1.D Vasoactive drugs", block: "cv_c" },
      { id: "cv_d", label: "5.1.E PDA medical Rx", block: "cv_d" },
    ],
  },
  {
    section: "5.2 Respiratory",
    rows: [
      { id: "resp_a", label: "5.2.A Respiratory support", block: "resp_a" },
      { id: "resp_a_hourly", label: "5.2.A Hourly max FiO₂", block: "resp_a_hourly", keys: ["max_fio2"] },
      { id: "resp_b", label: "5.2.B Blood gas", block: "resp_b" },
      { id: "resp_c", label: "5.2.C Apnea / desaturation", block: "resp_c" },
      { id: "resp_d", label: "5.2.D Postnatal steroids", block: "resp_d" },
    ],
  },
  {
    section: "5.3 Metabolic",
    rows: [
      { id: "met_a", label: "5.3.A Glucose", block: "met_a", keys: ["glucose"] },
      { id: "met_b", label: "5.3.B Lab (ALP, Ca, P)", block: "met_b" },
    ],
  },
  {
    section: "5.4 Gastrointestinal",
    rows: [
      { id: "gi_a", label: "5.4.A Feed volume", block: "gi_a" },
      { id: "gi_b", label: "5.4.B Direct bilirubin", block: "gi_b", keys: ["direct_bilirubin"] },
    ],
  },
  {
    section: "5.5 Neurological",
    rows: [{ id: "neuro", label: "5.5 Neurological (USG / Doppler)", blocks: ["neuro_a", "neuro_b"] }],
  },
  {
    section: "5.6 Hematology",
    rows: [{ id: "heme_a", label: "5.6.A Transfusion", block: "heme_a" }],
  },
  {
    section: "5.7 Growth",
    rows: [{ id: "growth_a", label: "5.7.A Weight", block: "growth_a", keys: ["weight_g"] }],
  },
];

function rowHasKeys(entry, keys) {
  return (keys || []).some(k => ans(entry?.[k]));
}

function filterList(entries, row) {
  const blocks = row.blocks || [row.block];
  let list = [];
  blocks.forEach(b => {
    list = list.concat(listClinical(entries, b));
  });
  if (row.keys?.length) {
    list = list.filter(e => rowHasKeys(e, row.keys));
  }
  return list;
}

/** One human line per saved reading (for expanded cells). */
export function formatMmlTableDetailLines(entries, row) {
  const list = sortByTime(filterList(entries, row));
  if (!list.length) return [];

  const prefix = e => `${timeLabel(e)} — `;

  switch (row.id) {
    case "cv_a_bp":
      return list
        .map(e => {
          const parts = [
            ans(e.sbp) && `SBP ${e.sbp}`,
            ans(e.dbp) && `DBP ${e.dbp}`,
            ans(e.map_value) && `MAP ${e.map_value}`,
          ].filter(Boolean);
          return parts.length ? `${prefix(e)}${parts.join(", ")}` : "";
        })
        .filter(Boolean);
    case "cv_a_temp":
      return list
        .filter(e => ans(e.axillary_temp))
        .map(e => `${prefix(e)}${e.axillary_temp}°C`);
    case "cv_b":
      return list
        .filter(e => ans(e.fluid_bolus_given))
        .map(e => `${prefix(e)}${e.fluid_bolus_given}`);
    case "cv_c":
      return list.map(e => {
        const drugs = Array.isArray(e.vasoactive_drugs) ? e.vasoactive_drugs.join(", ") : e.vasoactive_drugs;
        const dose = e.vasoactive_dose ? ` ${e.vasoactive_dose}${e.vasoactive_unit ? ` ${e.vasoactive_unit}` : ""}` : "";
        const body = drugs ? `${drugs}${dose}` : "";
        return body ? `${prefix(e)}${body}${e.stopped ? " (stopped)" : ""}` : "";
      }).filter(Boolean);
    case "cv_d":
      return list.map(e => {
        const drugs = Array.isArray(e.pda_agent) ? e.pda_agent.join(", ") : e.pda_agent;
        const body = drugs ? `${drugs}${e.pda_dose ? ` ${e.pda_dose} mg/kg` : ""}` : "";
        return body ? `${prefix(e)}${body}` : "";
      }).filter(Boolean);
    case "resp_a":
      return list.map(e => {
        const modes = Array.isArray(e.respiratory_modes) ? e.respiratory_modes.join(", ") : e.respiratory_modes;
        const parts = [
          e.time_range && `range ${e.time_range}`,
          modes,
          ans(e.max_fio2) && `FiO₂ max ${e.max_fio2}%`,
          ans(e.max_map_cpap) && `MAP/CPAP ${e.max_map_cpap}`,
        ].filter(Boolean);
        return parts.length ? `${prefix(e)}${parts.join(" · ")}` : "";
      }).filter(Boolean);
    case "resp_a_hourly":
      return list
        .filter(e => ans(e.max_fio2))
        .map(e => `${prefix(e)}max FiO₂ ${e.max_fio2}%`);
    case "resp_b":
      return list.map(e => {
        const p = [
          ans(e.ph) && `pH ${e.ph}`,
          ans(e.pao2) && `PaO₂ ${e.pao2}`,
          ans(e.paco2) && `PaCO₂ ${e.paco2}`,
        ].filter(Boolean);
        return p.length ? `${prefix(e)}${p.join(", ")}` : "";
      }).filter(Boolean);
    case "resp_c":
      return list.map(e => {
        const p = [
          ans(e.apnea_episodes) && `apnea ${e.apnea_episodes}`,
          ans(e.desaturation_episodes) && `desat ${e.desaturation_episodes}`,
          ans(e.severe_desaturation_episodes) && `severe ${e.severe_desaturation_episodes}`,
        ].filter(Boolean);
        return p.length ? `${prefix(e)}${p.join(", ")}` : "";
      }).filter(Boolean);
    case "resp_d":
      return list.map(e => {
        const s = Array.isArray(e.postnatal_steroids) ? e.postnatal_steroids.join(", ") : e.postnatal_steroids;
        const body = s ? `${s}${e.steroid_dose ? ` ${e.steroid_dose} mg/kg` : ""}` : "";
        return body ? `${prefix(e)}${body}` : "";
      }).filter(Boolean);
    case "met_a":
      return list
        .filter(e => ans(e.glucose))
        .map(e => `${prefix(e)}${e.glucose} mg/dL`);
    case "met_b":
      return list.map(e => {
        const p = [
          ans(e.alp) && `ALP ${e.alp}`,
          ans(e.total_calcium) && `Ca ${e.total_calcium}`,
          ans(e.phosphorus) && `P ${e.phosphorus}`,
        ].filter(Boolean);
        return p.length ? `${prefix(e)}${p.join(", ")}` : "";
      }).filter(Boolean);
    case "gi_a":
      return list.map(e => {
        if (e.status === "NPO") return `${prefix(e)}NPO`;
        if (e.status === "EF") {
          return `${prefix(e)}${e.milk_type || "EF"} ${e.volume_ml || 0} ml`;
        }
        return "";
      }).filter(Boolean);
    case "gi_b":
      return list
        .filter(e => ans(e.direct_bilirubin))
        .map(e => `${prefix(e)}${e.direct_bilirubin} mg/dL`);
    case "neuro":
      return list.map(e => {
        const p = [
          ans(e.ventriculomegaly_severity) && `VM ${e.ventriculomegaly_severity}`,
          ans(e.vi) && `VI ${e.vi}`,
          ans(e.ahw) && `AHW ${e.ahw}`,
          ans(e.tod) && `TOD ${e.tod}`,
          ans(e.aca_ri) && `ACA RI ${e.aca_ri}`,
          ans(e.mca_ri) && `MCA RI ${e.mca_ri}`,
        ].filter(Boolean);
        return p.length ? `${prefix(e)}${p.join(", ")}` : "";
      }).filter(Boolean);
    case "heme_a":
      return list.map(e => {
        const prods = Array.isArray(e.transfusion_products) ? e.transfusion_products.join(", ") : e.transfusion_products;
        const body = [
          prods,
          ans(e.transfusion_count) && `×${e.transfusion_count}`,
          ans(e.prbc_volume) && `PRBC ${e.prbc_volume} ml/kg`,
        ].filter(Boolean).join(" ");
        return body ? `${prefix(e)}${body}` : "";
      }).filter(Boolean);
    case "growth_a":
      return list
        .filter(e => ans(e.weight_g))
        .map(e => `${prefix(e)}${e.weight_g} g`);
    default:
      return list.map(e => `${prefix(e)}${mmlRowHasClinical(e) ? "Logged" : ""}`).filter(Boolean);
  }
}

export function formatMmlTableCell(entries, row) {
  const list = filterList(entries, row);
  if (!list.length) return "—";

  switch (row.id) {
    case "cv_a_bp":
      return joinBrief(list, e =>
        [e.sbp && `SBP ${e.sbp}`, e.dbp && `DBP ${e.dbp}`, e.map_value && `MAP ${e.map_value}`]
          .filter(Boolean)
          .join(", "));
    case "cv_a_temp": {
      const r = numRange(list, "axillary_temp", "°C");
      return r || joinBrief(list, e => (ans(e.axillary_temp) ? `${e.axillary_temp}°C` : ""));
    }
    case "cv_b":
      return joinBrief(list, e => (ans(e.fluid_bolus_given) ? String(e.fluid_bolus_given) : ""));
    case "cv_c":
      return joinBrief(list, e => {
        const drugs = Array.isArray(e.vasoactive_drugs) ? e.vasoactive_drugs.join(", ") : e.vasoactive_drugs;
        const dose = e.vasoactive_dose ? ` ${e.vasoactive_dose}${e.vasoactive_unit ? ` ${e.vasoactive_unit}` : ""}` : "";
        return drugs ? `${drugs}${dose}` : "";
      });
    case "cv_d":
      return joinBrief(list, e => {
        const drugs = Array.isArray(e.pda_agent) ? e.pda_agent.join(", ") : e.pda_agent;
        return drugs ? `${drugs}${e.pda_dose ? ` ${e.pda_dose} mg/kg` : ""}` : "";
      });
    case "resp_a":
      return joinBrief(list, e => {
        const modes = Array.isArray(e.respiratory_modes) ? e.respiratory_modes.join(", ") : e.respiratory_modes;
        const parts = [e.time_range || modes, e.max_fio2 && `FiO₂ max ${e.max_fio2}%`].filter(Boolean);
        return parts.join(" · ");
      });
    case "resp_a_hourly":
      return joinBrief(list, e => (ans(e.max_fio2) ? `max ${e.max_fio2}%` : ""));
    case "resp_b":
      return joinBrief(list, e => {
        const p = [ans(e.ph) && `pH ${e.ph}`, ans(e.pao2) && `PaO₂ ${e.pao2}`, ans(e.paco2) && `PaCO₂ ${e.paco2}`]
          .filter(Boolean)
          .join(", ");
        return p;
      });
    case "resp_c":
      return joinBrief(list, e =>
        [
          ans(e.apnea_episodes) && `apnea ${e.apnea_episodes}`,
          ans(e.desaturation_episodes) && `desat ${e.desaturation_episodes}`,
          ans(e.severe_desaturation_episodes) && `severe ${e.severe_desaturation_episodes}`,
        ]
          .filter(Boolean)
          .join(", "));
    case "resp_d":
      return joinBrief(list, e => {
        const s = Array.isArray(e.postnatal_steroids) ? e.postnatal_steroids.join(", ") : e.postnatal_steroids;
        return s ? `${s}${e.steroid_dose ? ` ${e.steroid_dose} mg/kg` : ""}` : "";
      });
    case "met_a":
      return joinBrief(list, e => (ans(e.glucose) ? `${e.glucose} mg/dL` : "")) || numRange(list, "glucose", "mg/dL") || "—";
    case "met_b":
      return joinBrief(list, e =>
        [
          ans(e.alp) && `ALP ${e.alp}`,
          ans(e.total_calcium) && `Ca ${e.total_calcium}`,
          ans(e.phosphorus) && `P ${e.phosphorus}`,
        ]
          .filter(Boolean)
          .join(", "));
    case "gi_a": {
      const vol = list
        .filter(e => e.status === "EF")
        .reduce((sum, e) => sum + (Number(e.volume_ml) || 0), 0);
      const detail = joinBrief(list, e =>
        e.status === "NPO"
          ? "NPO"
          : e.status === "EF"
            ? `${e.milk_type || "EF"} ${e.volume_ml || 0} ml`
            : "",
      );
      if (vol > 0 && detail) return `${detail} · total EF ${vol} ml`;
      return detail || (vol > 0 ? `Total EF ${vol} ml` : "—");
    }
    case "gi_b":
      return joinBrief(list, e => (ans(e.direct_bilirubin) ? `${e.direct_bilirubin} mg/dL` : ""));
    case "neuro":
      return joinBrief(list, e => {
        const a = [
          ans(e.ventriculomegaly_severity) && `VM ${e.ventriculomegaly_severity}`,
          ans(e.vi) && `VI ${e.vi}`,
          ans(e.tod) && `TOD ${e.tod}`,
          ans(e.aca_ri) && `ACA RI ${e.aca_ri}`,
        ].filter(Boolean);
        return a.join(", ");
      });
    case "heme_a":
      return joinBrief(list, e => {
        const prods = Array.isArray(e.transfusion_products) ? e.transfusion_products.join(", ") : e.transfusion_products;
        return [
          prods,
          ans(e.transfusion_count) && `×${e.transfusion_count}`,
          ans(e.prbc_volume) && `PRBC ${e.prbc_volume} ml/kg`,
        ]
          .filter(Boolean)
          .join(" ");
      });
    case "growth_a":
      return joinBrief(list, e => (ans(e.weight_g) ? `${e.weight_g} g` : "")) || numRange(list, "weight_g", "g");
    default:
      return `${list.length} entr${list.length === 1 ? "y" : "ies"}`;
  }
}

/** Block key for drill-in from a table row (opens that field on the sheet). */
export function mmlTableDrillBlock(row) {
  if (!row) return null;
  if (row.id === "neuro") return "neuro_combined";
  if (row.id === "cv_a_temp") return "cv_a_temp";
  if (row.id === "cv_a_bp") return "cv_a";
  return row.block || row.blocks?.[0] || null;
}

export function mmlRowEmptyForDays(row, days) {
  if (!days?.length) return true;
  return days.every(d => formatMmlTableCell(d.entries, row) === "—");
}

export function mmlDayFilledCount(entries) {
  return mmlDayFilledParamLabels(entries).length;
}

function csvEscape(v) {
  const t = String(v ?? "");
  if (/[",\n\r]/.test(t)) return `"${t.replace(/"/g, '""')}"`;
  return t;
}

export function buildMmlTableViewCsv({
  days,
  groups,
  visibleRowIds,
  hideEmptyRows,
  formatDate,
}) {
  const visDays = days || [];
  const header = ["Parameter", ...visDays.map(d => formatDate ? formatDate(d.date) : d.date)];
  const lines = [header.map(csvEscape).join(",")];
  groups.forEach(group => {
    let rows = group.rows;
    if (visibleRowIds) rows = rows.filter(r => visibleRowIds.has(r.id));
    rows = hideEmptyRows ? rows.filter(r => !mmlRowEmptyForDays(r, visDays)) : rows;
    rows.forEach(row => {
      lines.push([
        row.label,
        ...visDays.map(d => formatMmlTableCell(d.entries, row)),
      ].map(csvEscape).join(","));
    });
  });
  return lines.join("\r\n");
}