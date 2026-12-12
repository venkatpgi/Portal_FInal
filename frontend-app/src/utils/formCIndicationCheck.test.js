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
