import {
  nicuDayForCalendarYmd,
  parseApiUtcDate,
  formatAuditClock,
  formatAuditDateTime,
  formatAuditDay,
  mmlMinAllowedTimeForSheetDate,
  normalizeClockTimeHm,
  parseWallClockDateTime,
} from "./datetime";

test("death on 30 Oct with Day 1 = 28 Oct is NICU Day 3", () => {
  expect(nicuDayForCalendarYmd("2026-10-28", "2026-10-30")).toBe(3);
  expect(nicuDayForCalendarYmd("2026-10-28", "2026-11-04")).toBe(8);
});

test("naive ISO timestamps from the API are treated as UTC", () => {
  const naive = parseApiUtcDate("2026-09-26T04:26:17");
  const zulu = parseApiUtcDate("2026-09-26T04:26:17Z");
  expect(naive.getTime()).toBe(zulu.getTime());
});

test("audit timestamps are shown in IST", () => {
  expect(formatAuditDateTime("2026-09-26T04:26:17Z")).toMatch(
    /26\/09\/2026.*09:56 IST/,
  );
  expect(formatAuditClock("2026-09-26T04:26:17Z")).toBe("09:56 IST");
  expect(formatAuditDay("2026-09-26T04:26:17Z")).toMatch(/Sat.*26\/09\/2026/);
});

test("DMS day-1 slots before birth are floored at time of birth", () => {
  expect(mmlMinAllowedTimeForSheetDate("2026-11-12", "2026-11-12", "15:00")).toBe("15:00");
  expect(mmlMinAllowedTimeForSheetDate("2026-11-12", "2026-11-12", "07:00")).toBe("07:00");
  expect(mmlMinAllowedTimeForSheetDate("2026-11-13", "2026-11-12", "15:00")).toBe("08:00");
  expect(mmlMinAllowedTimeForSheetDate("2026-11-12", "2026-11-12", "2026-11-12T07:00:00")).toBe("07:00");
});

test("normalizeClockTimeHm accepts ISO timestamps and plain HH:MM:SS", () => {
  expect(normalizeClockTimeHm("07:00:00")).toBe("07:00");
  expect(normalizeClockTimeHm("2026-11-12T07:15:00")).toBe("07:15");
  expect(normalizeClockTimeHm("2026-11-12T07:15:00Z")).toBe("07:15");
});

test("parseWallClockDateTime keeps 05:50 as 05:50 even with a Z suffix", () => {
  const naive = parseWallClockDateTime("2026-11-16T05:50:00");
  const zulu = parseWallClockDateTime("2026-11-16T05:50:00Z");
  const pipe = parseWallClockDateTime("16-11-2026 | 05:50");
  expect(naive.getHours()).toBe(5);
  expect(naive.getMinutes()).toBe(50);
  expect(zulu.getHours()).toBe(5);
  expect(zulu.getMinutes()).toBe(50);
  expect(pipe.getHours()).toBe(5);
  expect(pipe.getMinutes()).toBe(50);
});

test("naive IST wall-clock times are not shifted +5:30", () => {
  const realNow = Date.now;
  Date.now = () => Date.UTC(2026, 10, 11, 10, 18, 0); // 15:48 IST
  try {
    expect(formatAuditDateTime("2026-11-11T15:47:00")).toMatch(/15:47 IST/);
    expect(formatAuditDateTime("2026-11-11T15:47:00Z")).toMatch(/15:47 IST/);
    expect(formatAuditDateTime("2026-11-11T10:17:00Z")).toMatch(/15:47 IST/);
  } finally {
    Date.now = realNow;
  }
});
