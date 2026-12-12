import { clampBeforeBirth, cordClampMessage, mmssToSeconds, ppvTotalNote, spo2TimeNote } from "./formBTimeChecks";

test("MM:SS to seconds", () => {
  expect(mmssToSeconds("01:00")).toBe(60);
  expect(mmssToSeconds("8:05")).toBe(485);
  expect(mmssToSeconds("NA")).toBeNull();
});

test("SpO2 85% at 5 minutes but 8 minutes to SpO2 > 80%", () => {
  const n = spo2TimeNote("85", "08:00");
  expect(n).toContain("85%");
  expect(n).toContain("08:00");
  expect(spo2TimeNote("85", "04:00")).toBe("");
  expect(spo2TimeNote("85", "05:00")).toBe("");
  expect(spo2TimeNote("80", "08:00")).toBe("");
  expect(spo2TimeNote("", "08:00")).toBe("");
});

test("PPV longer than total resuscitation time", () => {
  expect(ppvTotalNote("120", "01:00")).toContain("(01:00 = 60 sec)");
  expect(ppvTotalNote("60", "01:00")).toBe("");
  expect(ppvTotalNote("120", "NA")).toBe("");
  expect(ppvTotalNote("120", "")).toBe("");
});

test("cord clamped before birth says so", () => {
  expect(cordClampMessage(60)).toBe("");
  expect(cordClampMessage(300)).toBe("");
  expect(cordClampMessage(400)).toContain("≤ 300 sec");
  const before = cordClampMessage(86400 - 120);
  expect(before).toContain("120 sec before");
  expect(before).not.toContain("≤ 300");
});

test("clamp before birth", () => {
  expect(clampBeforeBirth(86400 - 120)).toBe(true);
  expect(clampBeforeBirth(400)).toBe(false);
  expect(clampBeforeBirth(null)).toBe(false);
});
