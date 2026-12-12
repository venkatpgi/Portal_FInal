// A death, discharge or back-referral carried into the other forms (gap list
// 2026-12-11, A2). The end of stay is entered first in the Daily Monitoring
// Sheet ("Record death or discharge" -> Form H outcome, date, time) or by
// Helper 4 "Survived the day: No". The facts come from GET
// /enrollment/{id}/death-facts; the rules are backend death_carry.py (data
// query DEATH_NOT_CARRIED) and the app's lib/utils/death_carry.dart.
// Warnings only: nothing is refused.
import { useEffect, useState } from "react";
import api from "../api/axios";
import "../styles/deathCarry.css";

const day = (v) => (v ? new Date(`${String(v).slice(0, 10)}T00:00:00Z`) : null);
const dmy = (v) => {
  const m = String(v || "").match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "-";
};
const daysBetween = (a, b) => Math.round((day(b) - day(a)) / 86400000);
const yes = (v) => v === true || ["yes", "true"].includes(String(v ?? "").trim().toLowerCase());
const no = (v) => v === false || ["no", "false"].includes(String(v ?? "").trim().toLowerCase());

function where(f) {
  if (f.form_h_outcome === "Died" && f.form_h_date) {
    return `the daily monitoring sheet / Form H record the death on ${dmy(f.form_h_date)}`;
  }
  return `Helper 4 records the death on Day ${f.helper4_death_day} (${dmy(f.helper4_death_date)})`;
}

/** Helper day of the death (days from the first sheet, as stay_end.py). */
export function deathDay(f) {
  if (!f?.death_date || !f?.sheet1) return f?.helper4_death_day ?? null;
  return daysBetween(f.sheet1, f.death_date) + 1;
}

export function helper4Note(f, nicuDay, survived) {
  if (!f || nicuDay == null) return "";
  if (yes(survived) && f.died && deathDay(f) === Number(nicuDay)) {
    return `"Survived the day: Yes", but ${where(f)} (Day ${deathDay(f)}). Check which is right.`;
  }
  if (no(survived) && f.form_h_outcome && f.form_h_outcome !== "Died") {
    return `"Survived the day: No" means the baby died, but the daily monitoring sheet / Form H outcome is `
      + `${f.form_h_outcome} (${dmy(f.form_h_date)}). Check which is right.`;
  }
  return "";
}

export function hospitalCourseNote(f, outcome) {
  const o = String(outcome || "").trim();
  if (!f || !o || o === "Died") return "";
  const why = [];
  if (f.helper4_death_day) why.push(`Helper 4 Day ${f.helper4_death_day} says the baby did not survive the day`);
  if ((f.sae_deaths || []).length) {
    why.push(`an SAE report records a death (${f.sae_deaths.map((s) => `#${s.id}`).join(", ")})`);
  }
  return why.length ? `The outcome is ${o}, but ${why.join(" and ")}. Check which is right.` : "";
}

/** [{ field, text }] for Form I's mortality answers. */
export function formINotes(f, data) {
  if (!f?.died || !f.death_date) return [];
  const out = [];
  const age = f.dob ? daysBetween(f.dob, f.death_date) : null;
  const w = where(f);
  if (age != null && age <= 7 && !yes(data?.mortality_7_days)) {
    out.push({ field: "mortality_7_days", text: `Mortality ≤ 7 days should be Yes: ${w} (age ${age} days).` });
  }
  if (age != null && age <= 28 && !yes(data?.mortality_28_days)) {
    out.push({ field: "mortality_28_days", text: `Mortality ≤ 28 days should be Yes: ${w} (age ${age} days).` });
  }
  if (!yes(data?.mortality_in_hospital)) {
    out.push({ field: "mortality_in_hospital", text: `Mortality in hospital should be Yes: ${w}.` });
  }
  return out;
}

/** Date (YYYY-MM-DD) the baby reaches `weeks` of postmenstrual age. */
export function weekDate(f, weeks) {
  if (!f?.dob || f.ga_days == null || weeks === "" || weeks == null) return null;
  const d = day(f.dob);
  d.setUTCDate(d.getUTCDate() + Number(weeks) * 7 - Number(f.ga_days));
  return d.toISOString().slice(0, 10);
}

export function formKNote(f, weeks, death) {
  if (!f?.died || !f.death_date || !no(death)) return "";
  const reached = weekDate(f, weeks);
  if (!reached || reached < f.death_date.slice(0, 10)) return "";
  return `Death is No, but ${where(f)}, before ${weeks} weeks (reached on ${dmy(reached)}). Check which is right.`;
}

export function saeNote(f, deathDate) {
  if (!f) return "";
  if (!f.died) {
    return "This SAE report records a death, but the daily monitoring sheet has none: record it there first "
      + "(\"Record death or discharge\").";
  }
  if (deathDate && f.death_date && String(deathDate).slice(0, 10) !== f.death_date.slice(0, 10)) {
    return `The date of death here is ${dmy(deathDate)}, but ${where(f)}. Check which is right.`;
  }
  return "";
}

/** The baby's death facts; reloads when a death is recorded ("portal:death-recorded"). */
export function useDeathFacts(enrollmentId) {
  const [facts, setFacts] = useState(null);
  useEffect(() => {
    if (!enrollmentId) return undefined;
    let live = true;
    const load = () => api.get(`/enrollment/${encodeURIComponent(enrollmentId)}/death-facts`)
      .then((r) => { if (live) setFacts(r.data || null); })
      .catch(() => { if (live) setFacts(null); });
    load();
    window.addEventListener("portal:death-recorded", load);
    return () => { live = false; window.removeEventListener("portal:death-recorded", load); };
  }, [enrollmentId]);
  return facts;
}
