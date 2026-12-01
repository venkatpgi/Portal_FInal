import { filterFormsForPathway, pathwayAllowedForms } from "./enrollmentPath";

test("no_ppv caps ticks to A–C", () => {
  const status = { no_ppv: true };
  expect(pathwayAllowedForms(status)).toEqual(
    new Set(["form_a", "form_b", "form_c"]),
  );
  expect(
    filterFormsForPathway(
      ["form_a", "form_b", "form_c", "form_d", "form_e", "form_f"],
      status,
    ),
  ).toEqual(["form_a", "form_b", "form_c"]);
});