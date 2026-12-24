import { indicationConflicts } from "./formCIndicationCheck";

const B = "Preterm Premature Rupture of Membranes (pPROM), Preterm Labor (PTL), Antepartum Hemorrhage (APH)";

test("each listed reason answered No is a conflict", () => {
  const c = indicationConflicts(B, { pprom: "No", preterm_labor: "No", aph: "No" });
  expect(c.map((x) => x.field)).toEqual(["pprom", "preterm_labor", "aph"]);
  expect(c[1].text).toContain("lists preterm labour, but 31. Preterm labour is No");
});

test("Yes, Not known or blank is not a conflict", () => {
  expect(indicationConflicts(B, { pprom: "Yes", preterm_labor: "", aph: "Not known" })).toEqual([]);
});

test("only what Form B lists", () => {
  expect(indicationConflicts(["Preterm Labor (PTL)"], { pprom: "No", preterm_labor: "No", aph: "No" })
    .map((x) => x.field)).toEqual(["preterm_labor"]);
  expect(indicationConflicts("pPROM, APH", { pprom: "No", aph: "No" }).map((x) => x.field)).toEqual(["pprom", "aph"]);
  expect(indicationConflicts("", { pprom: "No" })).toEqual([]);
  expect(indicationConflicts("Placenta Previa", { aph: "No" })).toEqual([]);
});

test("placenta previa, PIH and pre-eclampsia (user 2026-12-18)", () => {
  const all = "Placenta Previa, Pregnancy-Induced Hypertension (PIH), Preeclampsia / Imminent Eclampsia (PE)";
  const c = indicationConflicts(all, { placental_abnormality: "No", hdp: "No" });
  expect(c.map((x) => x.field)).toEqual(["placental_abnormality", "hdp", "hdp"]);
  expect(c[0].text).toBe("Form B (18. Indication for delivery) lists placenta previa, but 26. Placental abnormality is No.");
  expect(c[2].text).toContain("lists pre-eclampsia / imminent eclampsia, but 21. Hypertensive disorders of pregnancy is No");
  expect(indicationConflicts("Placenta Previa", { placental_abnormality: "Yes", placental_type: "Accreta" })[0].text)
    .toContain("but 26 (a) Type is Accreta");
  expect(indicationConflicts("Placenta Previa", { placental_abnormality: "Yes", placental_type: "Previa" })).toEqual([]);
  expect(indicationConflicts("Placenta Previa", { placental_abnormality: "Yes", placental_type: "Accreta", aph_type: "Previa" })).toEqual([]);
  expect(indicationConflicts("PE/Imminent Eclampsia", { hdp: "Yes", hdp_type: "Gest HTN" })[0].text)
    .toContain("but 21 (a) Type is Gestational hypertension");
  expect(indicationConflicts("Preeclampsia / Imminent Eclampsia (PE)", { hdp: "Yes", hdp_type: "Severe PE" })).toEqual([]);
  expect(indicationConflicts("Pregnancy-Induced Hypertension (PIH)", { hdp: "Yes", hdp_type: "Gest HTN" })).toEqual([]);
  expect(indicationConflicts("Preterm Premature Rupture of Membranes (pPROM)", { hdp: "No" })).toEqual([]);
  expect(indicationConflicts("Pregnancy-Induced Hypertension (PIH)", { hdp: "Not known" })).toEqual([]);
});
