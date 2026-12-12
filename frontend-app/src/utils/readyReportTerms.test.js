import { termsParam, toggleTerm } from "./readyReportTerms";

const OPTIONS = [{ key: "hyponatremia" }, { key: "hyperkalemia" }, { key: "other" }];

test("all ticked sends nothing (server default = all)", () => {
  expect(termsParam(OPTIONS, new Set(["hyponatremia", "hyperkalemia", "other"]))).toBe("");
});

test("some ticked sends them in list order", () => {
  expect(termsParam(OPTIONS, new Set(["other", "hyponatremia"]))).toBe("hyponatremia,other");
});

test("none ticked gives null", () => {
  expect(termsParam(OPTIONS, new Set())).toBeNull();
  expect(termsParam(OPTIONS, undefined)).toBeNull();
});

test("toggle adds and removes without changing the original", () => {
  const a = new Set(["hyperkalemia"]);
  const b = toggleTerm(a, "other");
  expect([...b].sort()).toEqual(["hyperkalemia", "other"]);
  expect(toggleTerm(b, "hyperkalemia").has("hyperkalemia")).toBe(false);
  expect(a.size).toBe(1);
});
