/** Modes shown on each DMS 5.2.A hour. Order is the on-screen grid. */
export const RESP_MODE_OPTIONS = ["NC", "HFNC", "CPAP", "NIPPV", "SIMV", "A/C", "PSV", "HFOV"];

const COPY_KEYS = ["max_map_cpap", "max_map_cpap_secondary", "max_fio2"];

export function respHourHasCopyableData(entry) {
  if (!entry) return false;
  const modes = Array.isArray(entry.respiratory_modes) ? entry.respiratory_modes : [];
  if (modes.length > 0) return true;
  return COPY_KEYS.some((key) => String(entry[key] ?? "").trim() !== "");
}

/** Clinical fields only. Time, slot, and id stay on the destination hour. */
export function respHourCopyFromPrevious(previous) {
  if (!respHourHasCopyableData(previous)) return null;
  const modes = Array.isArray(previous.respiratory_modes) ? previous.respiratory_modes : [];
  return {
    respiratory_modes: [...modes],
    max_map_cpap: previous.max_map_cpap ?? "",
    max_map_cpap_secondary: previous.max_map_cpap_secondary ?? "",
    max_fio2: previous.max_fio2 ?? "",
  };
}

/** Nearest earlier hour on this sheet that already has a mode or a value. */
export function earlierRespHourEntry(rows, index) {
  const source = earlierRespHourSource(rows, index);
  return source ? source.entry : null;
}

/** Same hour as earlierRespHourEntry, including its slot. */
export function earlierRespHourSource(rows, index) {
  for (let i = index - 1; i >= 0; i -= 1) {
    const row = rows[i];
    if (row && respHourHasCopyableData(row.entry)) return row;
  }
  return null;
}

/** Modes and FiO₂, for the button subtitle. */
export function respHourCopySummary(entry) {
  const modes = Array.isArray(entry?.respiratory_modes)
    ? entry.respiratory_modes.map((m) => String(m).trim()).filter(Boolean)
    : [];
  const fio = String(entry?.max_fio2 ?? "").trim();
  const parts = [];
  if (modes.length) parts.push(modes.join(", "));
  if (fio) parts.push(`FiO₂ ${fio}%`);
  return parts.join(" · ");
}

const SKIP_FORWARD = new Set(["dol", "upcoming", "before-birth"]);

/**
 * Empty hours after index, stopping at the first hour that already has
 * a mode or a value. Upcoming and before-birth rows are left alone.
 */
export function laterEmptyRespHours(rows, index) {
  const out = [];
  for (let i = index + 1; i < rows.length; i += 1) {
    const row = rows[i];
    if (!row || SKIP_FORWARD.has(row.kind)) continue;
    if (respHourHasCopyableData(row.entry)) break;
    if (row.slot) out.push(row);
  }
  return out;
}
