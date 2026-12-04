import { dateProblem, dateBounds } from "./safetyDates";

const LIM = { dob: "2026-11-20", end: "2026-11-28", died: true, today: "2026-12-04" };

test("before birth, before start, after death, future", () => {
  expect(dateProblem("2026-11-19", LIM)).toBe("Before birth (20/11/2026)");
  expect(dateProblem("2026-11-22", LIM, { start: "2026-11-25" })).toBe("Before the start date");
  expect(dateProblem("2026-11-29", LIM)).toBe("After 28/11/2026 (death)");
  expect(dateProblem("2026-11-29", LIM, { kind: "paper" })).toBe("");
  expect(dateProblem("2026-12-05", LIM, { kind: "paper" })).toBe("In the future");
  expect(dateProblem("2-10-30", LIM)).toBe("Date not valid");
  expect(dateProblem("2026-11-28T17:00", LIM)).toBe("");
});

test("calendar limits", () => {
  expect(dateBounds(LIM)).toEqual({ minDate: "2026-11-20", maxDate: "2026-11-28" });
  expect(dateBounds(LIM, { kind: "paper", start: "2026-11-25" })).toEqual({ minDate: "2026-11-25", maxDate: "2026-12-04" });
  expect(dateBounds(null)).toEqual({ minDate: "", maxDate: "" });
});

test("end dates: after discharge allowed, after a death in hospital not", () => {
  const discharged = { dob: "2026-11-20", end: "2026-11-28", died: false, today: "2026-12-04" };
  expect(dateProblem("2026-12-01", discharged, { kind: "end", start: "2026-11-25" })).toBe("");
  expect(dateProblem("2026-11-29", LIM, { kind: "end", start: "2026-11-25" })).toBe("After 28/11/2026 (death)");
  expect(dateBounds(discharged, { kind: "end" }).maxDate).toBe("2026-12-04");
  expect(dateBounds(LIM, { kind: "end" }).maxDate).toBe("2026-11-28");
});
