// Form Y: grade and outcome that do not fit a death (gap list 2026-12-11, A1).
// A death is Grade 5 (Death) with outcome Fatal, and Grade 5 is only for an
// SAE that led to the death. Warned under the fields and asked once on Save;
// never refused. The server raises the same as data query
// SAE_DEATH_GRADE_OUTCOME (backend sae_rules.death_grade_problems; app
// lib/utils/sae_death_check.dart). "Ongoing" is not a problem: the SAE that
// led to the death is recorded as ongoing at death (PI 2026-12-04).

const GRADE_LABELS = {
  1: "Grade 1 — Mild",
  2: "Grade 2 — Moderate",
  3: "Grade 3 — Severe",
  4: "Grade 4 — Life-threatening",
  5: "Grade 5 — Death",
};

const gradeOf = (v) => (String(v ?? "").match(/([1-5])/) || [])[1] || "";
const gradeText = (g) => GRADE_LABELS[g] || "not chosen";
const isDeathTerm = (t) => /^\s*death\b/i.test(String(t || ""));
const txt = (v) => String(v ?? "").trim();

/**
 * Problems for the report as typed: [{ field, text }].
 * field: "severity" / "outcome" (one SAE) or "event:<index>" (several SAEs).
 */
export function saeDeathProblems(data) {
  const out = [];
  if (data?.multi_sae) {
    const named = (data.events || []).filter((e) => txt(e?.term));
    named.forEach((e) => {
      const i = (data.events || []).indexOf(e);
      const who = `SAE ${i + 1} (${txt(e.term)})`;
      const deathTerm = isDeathTerm(e.term);
      const died = deathTerm || !!e.led_to_death || (e.seriousness || []).includes("Death");
      const g = deathTerm ? "5" : gradeOf(e.grade);
      // the outcome of an SAE that led to the death is set to Fatal
      if (died && g !== "5") {
        out.push({ field: `event:${i}`, text: `${who} led to the death but its grade is ${gradeText(g)}: a death is Grade 5 — Death.` });
      }
      if (!died && g === "5") {
        out.push({ field: `event:${i}`, text: `${who} is Grade 5 — Death, but it is not marked as leading to the death: choose Death as its seriousness, or a lower grade.` });
      }
    });
    return out;
  }
  if (!txt(data?.diagnosis) && !gradeOf(data?.severity) && !txt(data?.outcome)) return out;
  // an SAE written as "Death" is the death itself: Grade 5 and Fatal (as the server reads it)
  if (isDeathTerm(data.diagnosis)) return out;
  const died = data.outcome === "Fatal" || (data.seriousness || []).includes("Death");
  const g = gradeOf(data.severity);
  if (died && g !== "5") {
    out.push({ field: "severity", text: `This SAE led to the death but its grade is ${gradeText(g)}: a death is Grade 5 — Death.` });
  }
  if (died && data.outcome !== "Fatal") {
    out.push({ field: "outcome", text: `This SAE led to the death but its outcome is ${txt(data.outcome) || "not chosen"}: the outcome of a death is Fatal.` });
  }
  if (!died && g === "5") {
    out.push({ field: "severity", text: "Grade 5 — Death is chosen, but Death is not ticked under seriousness: tick Death, or choose a lower grade." });
  }
  return out;
}

/** Key of the problems shown, so Save asks once for the same answers. */
export const saeDeathKey = (problems) => problems.map((p) => p.text).join("|");
