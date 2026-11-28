import {
  addHoursToHhmm,
  applyFio2StartTimesIfBlank,
  defaultFio2WindowStartTimes,
} from "./fio2StartTimes";

test("day 1 uses TOB and TOB+12h", () => {
  expect(defaultFio2WindowStartTimes(1, "15:30")).toEqual({
    start1: "15:30",
    start2: "03:30",
  });
});

test("every NICU day uses TOB when known", () => {
  expect(defaultFio2WindowStartTimes(5, "09:04")).toEqual({
    start1: "09:04",
    start2: "21:04",
  });
});

test("without TOB falls back to midnight/noon", () => {
  expect(defaultFio2WindowStartTimes(2, "")).toEqual({
    start1: "00:00",
    start2: "12:00",
  });
});

test("fill-if-blank keeps nurse-entered start times", () => {
  const out = applyFio2StartTimesIfBlank(
    { start1: "08:15", start2: "", w1: [], w2: [] },
    1,
    "15:30",
  );
  expect(out.start1).toBe("08:15");
  expect(out.start2).toBe("20:15");
});

test("addHoursToHhmm wraps past midnight", () => {
  expect(addHoursToHhmm("22:00", 12)).toBe("10:00");
});
test("fill-if-blank: typed window 2 start sets window 1 twelve hours apart", () => {
  const out = applyFio2StartTimesIfBlank({ start1: "", start2: "21:00" }, 1, "15:30");
  expect(out.start1).toBe("09:00");
  expect(out.start2).toBe("21:00");
});

test("fill-if-blank: both blank use TOB and TOB+12h", () => {
  const out = applyFio2StartTimesIfBlank({ start1: "", start2: "" }, 1, "15:30");
  expect(out).toMatchObject({ start1: "15:30", start2: "03:30" });
});
