// Grouping of the Data Queries list (DataQueries.jsx): by baby (PI
// 2026-12-09) or by problem type, and for reviewers who see every site,
// by site first (2026-12-22).
import { SITE_ORDER } from "./siteNames";

// Which baby (or mother / log entry) a query is about, from its record.
// Enrollment and range keys start with the enrollment ID ("01-D-901",
// "01-D-901/e_temp_skin", "01-D-901/followup/..").
export function babyOf(q) {
  const key = String(q.record_key || "");
  if (q.record_type === "enrollment" || q.record_type === "range") {
    const eid = key.split(/[/|]/)[0];
    if (eid.startsWith("birth#")) return { key: eid, label: `Form B #${eid.slice(6)} (no enrollment ID yet)` };
    return { key: eid, label: eid };
  }
  if (q.record_type === "screening") return { key: `screening:${key}`, label: `Mother, Form A ${key}` };
  if (q.record_type === "ga_check") return { key: `ga:${key}`, label: `Gestation log entry #${key}` };
  if (q.record_type === "birth_log") return { key: `birth:${key}`, label: `Birth log entry #${key}` };
  return { key: `${q.record_type}:${key}`, label: key || "Other" };
}

const ts = (iso) => (iso ? new Date(iso.endsWith("Z") ? iso : `${iso}Z`).getTime() : Infinity);
// Earliest due first (follows the baby's own timeline), then oldest raised,
// then by title so Form C, D, E... sit in order.
export const byTime = (a, b) => ts(a.due_at) - ts(b.due_at) || ts(a.first_seen_at) - ts(b.first_seen_at)
  || String(a.title || "").localeCompare(String(b.title || "")) || a.id - b.id;

/** [key, heading, queries]: by baby (oldest problem first, babies by their
 *  oldest problem) or by problem type. */
export function groupQueries(rows, groupBy) {
  const g = new Map();
  rows.forEach((q) => {
    const { key, label } = groupBy === "baby" ? babyOf(q) : { key: q.area || "Other", label: q.area || "Other" };
    if (!g.has(key)) g.set(key, [key, label, []]);
    g.get(key)[2].push(q);
  });
  const list = [...g.values()];
  list.forEach(([, , qs]) => qs.sort(byTime));
  if (groupBy === "baby") list.sort((a, b) => byTime(a[2][0], b[2][0]));
  return list;
}

const siteRank = (s) => {
  const i = SITE_ORDER.indexOf(s);
  return i < 0 ? SITE_ORDER.length : i;
};

/** [site, count, groups] per site, in the trial's site order (queries with
 *  no site last), each site grouped as groupQueries does. Every trial site
 *  is listed, with none, unless allSites is false. */
export function groupQueriesBySite(rows, groupBy, { allSites = true } = {}) {
  const bySite = new Map(allSites ? SITE_ORDER.map((s) => [s, []]) : []);
  rows.forEach((q) => {
    const s = q.site_name || "";
    if (!bySite.has(s)) bySite.set(s, []);
    bySite.get(s).push(q);
  });
  return [...bySite.entries()]
    .sort(([a], [b]) => (a === "") - (b === "") || siteRank(a) - siteRank(b) || a.localeCompare(b))
    .map(([s, qs]) => [s, qs.length, groupQueries(qs, groupBy)]);
}
