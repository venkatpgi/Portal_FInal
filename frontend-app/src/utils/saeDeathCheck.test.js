import { saeDeathProblems, saeDeathKey } from "./saeDeathCheck";

const one = (kw) => ({ multi_sae: false, diagnosis: "Pulmonary haemorrhage", seriousness: [], severity: "", outcome: "", ...kw });

test("walkthrough case: Death, Grade 1, Resolved, Ongoing warns on grade and outcome only", () => {
  const p = saeDeathProblems(one({ seriousness: ["Death"], severity: "Grade 1 — Mild", outcome: "Resolved", ongoing: true }));
  expect(p.map((x) => x.field)).toEqual(["severity", "outcome"]);
  expect(p[0].text).toMatch(/Grade 1 — Mild: a death is Grade 5 — Death/);
  expect(p[1].text).toMatch(/Resolved: the outcome of a death is Fatal/);
});

test("death with Grade 5 and Fatal is fine", () => {
  expect(saeDeathProblems(one({ seriousness: ["Death"], severity: "Grade 5 — Death", outcome: "Fatal" }))).toEqual([]);
});

test("outcome Fatal without the Death tick still needs Grade 5", () => {
  const p = saeDeathProblems(one({ severity: "Grade 3 — Severe", outcome: "Fatal" }));
  expect(p).toHaveLength(1);
  expect(p[0].field).toBe("severity");
});

test("Grade 5 without a death", () => {
  const p = saeDeathProblems(one({ severity: "Grade 5 — Death", outcome: "Not Resolved" }));
  expect(p).toHaveLength(1);
  expect(p[0].text).toMatch(/Death is not ticked/);
});

test("an empty report and a report written as Death give no note", () => {
  expect(saeDeathProblems(one({ diagnosis: "" }))).toEqual([]);
  expect(saeDeathProblems(one({ diagnosis: "Death, cause not known", seriousness: ["Death"] }))).toEqual([]);
});

test("several SAEs: grade of the one that led to the death, Grade 5 on one that did not", () => {
  const data = {
    multi_sae: true,
    events: [
      { term: "NEC", grade: "3", seriousness: ["Death"], led_to_death: true },
      { term: "", grade: "5" },
      { term: "Sepsis", grade: "5", seriousness: [] },
      { term: "Death, cause not known", grade: "", seriousness: ["Death"], led_to_death: true },
    ],
  };
  const p = saeDeathProblems(data);
  expect(p.map((x) => x.field)).toEqual(["event:0", "event:2"]);
  expect(p[0].text).toMatch(/^SAE 1 \(NEC\) led to the death but its grade is Grade 3 — Severe/);
  expect(p[1].text).toMatch(/^SAE 3 \(Sepsis\) is Grade 5 — Death/);
  expect(saeDeathKey(p)).toContain("|");
});
