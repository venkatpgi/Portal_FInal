import { clampBeforeBirth, cordClampMessage, deferredClampNote, initialStepsNote, mmssToSeconds, ppvTotalNote, spo2TimeNote, ppvEffortsNote } from "./formBTimeChecks";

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
  expect(ppvTotalNote("120", "60")).toContain("(60 sec)");
  expect(ppvTotalNote("120", "01:00")).toContain("(60 sec)"); // old MM:SS value
  expect(ppvTotalNote("60", "60")).toBe("");
  expect(ppvTotalNote("120", "NA")).toBe("");
  expect(ppvTotalNote("120", "")).toBe("");
});

test("cord clamped before birth says so", () => {
  expect(cordClampMessage(0)).toContain("at least 1 sec after birth");
  expect(cordClampMessage(1)).toBe("");
  expect(cordClampMessage(60)).toBe("");
  expect(cordClampMessage(300)).toBe("");
  expect(cordClampMessage(400)).toBe(
    "Must be 300 sec (5 min) or less. Cord clamped at (34) is 400 sec (6 min 40 sec) after Time of Birth (11). Check both times.");
  expect(cordClampMessage(86400 - 360)).toBe(
    "Cord clamped at (34) is 6 min earlier than Time of Birth (11). "
    + "The cord can only be clamped after birth, so one of these times is wrong. Check both.");
  expect(cordClampMessage(86400 - 45)).toContain("is 45 sec earlier");
  expect(cordClampMessage(86400 - 375)).toContain("is 6 min 15 sec earlier");
});

test("clamp before birth", () => {
  expect(clampBeforeBirth(86400 - 120)).toBe(true);
  expect(clampBeforeBirth(400)).toBe(false);
  expect(clampBeforeBirth(null)).toBe(false);
});

test("deferred clamping needs at least 30 sec (user 2026-12-18)", () => {
  expect(deferredClampNote("Deferred clamping", 0)).toBe(
    "Deferred clamping (33 a) means the cord is clamped at least 30 sec after birth, "
    + "but Cord clamped at (34) is the same as Time of Birth (11). Check the times or the method.");
  expect(deferredClampNote("Deferred clamping", "20")).toContain("is only 20 sec after");
  expect(deferredClampNote("Deferred clamping", 30)).toBe("");
  expect(deferredClampNote("Deferred clamping", "")).toBe("");
  expect(deferredClampNote("Intact cord milking", 0)).toBe("");
  expect(deferredClampNote("", 0)).toBe("");
});

test("initial steps Not required although 19-21 not normal", () => {
  const n = initialStepsNote("Yes", "No", "Yes", "No");
  expect(n).toContain("19. Respiratory effort is Absent/poor");
  expect(n).toContain("21. HR < 100 is Yes");
  expect(initialStepsNote("No", "No", "No", "No")).toBe("");
  expect(initialStepsNote("Yes", "Yes", "Yes", "Yes")).toBe("");
  expect(initialStepsNote("Yes", "Yes", "Yes", "NotDone")).toBe("");
});

test("PI 2026-12-27: PPV longer than the time to spontaneous efforts warns (no refusal)", () => {
  expect(ppvEffortsNote("90", "60")).toBe(
    "28. Duration of PPV (90 sec) is longer than 36. Time to spontaneous respiratory efforts (60 sec). 36 must be more than 28. Check both.");
  expect(ppvEffortsNote("60", "60")).toContain("is the same as 28. Duration of PPV");
  expect(ppvEffortsNote("60", "90")).toBe("");
  expect(ppvEffortsNote("90", "NA")).toBe("");
  expect(ppvEffortsNote("", "60")).toBe("");
});

test("PI 2026-12-28: 22 (a) Other makes the consent invalid, like a forego", () => {
  const { ND_OTHER_NOTE, NOT_DONE_REASONS } = require("./formBTimeChecks");
  expect(NOT_DONE_REASONS).toContain("Other");
  expect(ND_OTHER_NOTE).toMatch(/makes the consent invalid/);
});
