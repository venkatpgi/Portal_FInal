import {
  birthClockPick,
  screeningClockLabel,
  calendarDateError,
  clampBirthHmsToScreening,
  isBirthBeforeScreening,
  isBirthDateTimeInFuture,
  isCalendarDateAfterToday,
  isCalendarDateBefore,
  isDateTimeBeforeBirth,
  maxBirthClockHms,
  randomisationDateError,
  randomisationDateMaxYmd,
} from "./clinicalDateBounds";
import { birthMoment } from "./dayOfLife";

test("future calendar dates are rejected using local days, not UTC midnight", () => {
  const now = new Date(2026, 10, 12, 10, 30, 0);
  expect(isCalendarDateAfterToday("2026-11-12", now)).toBe(false);
  expect(isCalendarDateAfterToday("2026-11-22", now)).toBe(true);
  expect(calendarDateError("2026-11-22", { now })).toBe("Future date not allowed");
});

test("dates before birth are rejected", () => {
  expect(isCalendarDateBefore("2026-11-02", "2026-11-12")).toBe(true);
  expect(calendarDateError("2026-11-02", { minYmd: "2026-11-12" }))
    .toBe("Cannot be before date of birth");
  expect(calendarDateError("2026-11-12", { minYmd: "2026-11-12" })).toBe(null);
});

test("randomisation date is only DOB or the next calendar day, never future", () => {
  const now = new Date(2026, 10, 14, 10, 0, 0);
  expect(randomisationDateMaxYmd("2026-11-14", now)).toBe("2026-11-14");
  expect(randomisationDateMaxYmd("2026-11-13", now)).toBe("2026-11-14");
  expect(randomisationDateMaxYmd("2026-11-01", now)).toBe("2026-11-02");
  expect(randomisationDateError("2026-11-14", "2026-11-14", now)).toBe(null);
  expect(randomisationDateError("2026-11-13", "2026-11-13", now)).toBe(null);
  expect(randomisationDateError("2026-11-14", "2026-11-13", now)).toBe(null);
  expect(randomisationDateError("2026-11-15", "2026-11-14", now)).toBe(
    "Future date not allowed",
  );
  expect(randomisationDateError("2026-11-03", "2026-11-01", now)).toBe(
    "Must be date of birth or the next day",
  );
  expect(randomisationDateError("2026-10-31", "2026-11-01", now)).toBe(
    "Cannot be before date of birth",
  );
});

test("time of birth cannot be later than now on the same calendar day", () => {
  const now = new Date(2026, 10, 14, 13, 40, 0);
  expect(maxBirthClockHms("2026-11-14", now)).toEqual({ hour: 13, minute: 40, second: 0 });
  expect(maxBirthClockHms("2026-11-13", now)).toEqual({ hour: 23, minute: 59, second: 59 });
  expect(isBirthDateTimeInFuture("2026-11-14", "13:40:00", now)).toBe(false);
  expect(isBirthDateTimeInFuture("2026-11-14", "14:00:00", now)).toBe(true);
  expect(isBirthDateTimeInFuture("2026-11-13", "23:59:00", now)).toBe(false);
});

test("DMS times before birth on day 1 are rejected", () => {
  const birth = birthMoment("2026-11-12", "15:00");
  expect(isDateTimeBeforeBirth("2026-11-12", "08:00", birth)).toBe(true);
  expect(isDateTimeBeforeBirth("2026-11-12", "15:00", birth)).toBe(false);
  expect(isDateTimeBeforeBirth("2026-11-12", "16:00", birth)).toBe(false);
});

test("05:53 birth is allowed after a 05:50 screening, even if the API tagged Z", () => {
  expect(isBirthBeforeScreening(
    "2026-11-16",
    "05:53:00",
    "2026-11-16T05:50:00Z",
  )).toBe(false);
  expect(isBirthBeforeScreening(
    "2026-11-16",
    "05:53:00",
    "2026-11-16T05:50:00",
  )).toBe(false);
  expect(isBirthBeforeScreening(
    "2026-11-16",
    "05:00:00",
    "2026-11-16T05:50:00",
  )).toBe(true);
});

test("picking hour 05 first clamps to screening 05:50 so 05:53 can be composed", () => {
  const clamped = clampBirthHmsToScreening(
    5, 0, 0, "2026-11-16", "2026-11-16T05:50:00",
  );
  expect(clamped).toEqual({
    hour: 5, minute: 50, second: 0, clamped: true, blocked: false,
  });
  const kept = clampBirthHmsToScreening(
    5, 53, 0, "2026-11-16", "2026-11-16T05:50:00Z",
  );
  expect(kept).toEqual({
    hour: 5, minute: 53, second: 0, clamped: false, blocked: false,
  });
});

test("Time of Birth keeps the picked time; no snap to the screening time (PI 2026-12-08)", () => {
  const now = new Date(2026, 11, 8, 22, 10, 0);
  // Screening 21:56 on the birth day: 20:30 is kept, flagged, not snapped to 21:56.
  const early = birthClockPick(20, 30, 0, "2026-12-08", "2026-12-08T21:56:00", now);
  expect(early).toMatchObject({ hour: 20, minute: 30, second: 0, beforeScreening: true, cappedToNow: false });
  // Composing 22:05 from 21:56: hour 22 first (22:56 is past now) comes back to now, then minute 05.
  const hourFirst = birthClockPick(22, 56, 0, "2026-12-08", "2026-12-08T21:56:00", now);
  expect(hourFirst).toMatchObject({ hour: 22, minute: 10, second: 0, cappedToNow: true, beforeScreening: false });
  const then = birthClockPick(22, 5, 0, "2026-12-08", "2026-12-08T21:56:00", now);
  expect(then).toMatchObject({ hour: 22, minute: 5, cappedToNow: false, beforeScreening: false });
  // An earlier birth day has no "now" limit.
  expect(birthClockPick(23, 59, 0, "2026-12-07", "2026-12-07T08:00:00", now))
    .toMatchObject({ hour: 23, minute: 59, cappedToNow: false, beforeScreening: false });
});

test("screening time label for the message", () => {
  expect(screeningClockLabel("2026-12-08T21:56:00")).toBe("08/12/2026 21:56");
});
