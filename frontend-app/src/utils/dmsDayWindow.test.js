import {
  alignEntryDateToSheet,
  mergeHydratedEntries,
  describeDmsSheetWindowBanner,
  dmsExpectedSlots,
  dmsSlotCalendarDate,
  entryInDmsWindow,
  flowsheetSlotIsBeforeBirth,
  formatDmsSlotRange,
  formatDmsSlotStart,
} from "./dmsDayWindow";

test("dmsExpectedSlots start at 08:00 and end at 07:00 for 1h cadence", () => {
  expect(dmsExpectedSlots(2)[0]).toBe("08:00");
  expect(dmsExpectedSlots(2)).toContain("00:00");
  const hourly = dmsExpectedSlots(1);
  expect(hourly[0]).toBe("08:00");
  expect(hourly[hourly.length - 1]).toBe("07:00");
});

test("formatDmsSlotRange shows hour block (respiratory)", () => {
  expect(formatDmsSlotRange("08:00", 1)).toMatch(/8:00 AM.*9:00 AM/);
  expect(formatDmsSlotRange("07:00", 1)).toMatch(/7:00 AM.*8:00 AM/);
});

test("formatDmsSlotStart shows slot start only", () => {
  expect(formatDmsSlotStart("08:00")).toBe("08:00 am");
  expect(formatDmsSlotStart("12:00")).toBe("12:00 pm");
  expect(formatDmsSlotStart("07:00")).toBe("07:00 am");
});

test("1h slot order is 08:00 through 07:00 within NICU day", () => {
  const slots = dmsExpectedSlots(1);
  expect(slots[0]).toBe("08:00");
  expect(slots[slots.length - 1]).toBe("07:00");
  expect(slots.indexOf("00:00")).toBeGreaterThan(slots.indexOf("23:00"));
});

test("overnight entry belongs to the sheet that started the morning before", () => {
  expect(entryInDmsWindow("2026-01-10", { date: "2026-01-11", time: "03:00" }, "2026-01-11")).toBe(true);
  expect(entryInDmsWindow("2026-01-10", { date: "2026-01-10", time: "03:00" }, "2026-01-10")).toBe(false);
});

test("post-midnight slots use next calendar date", () => {
  expect(dmsSlotCalendarDate("2026-01-10", "02:00")).toBe("2026-01-11");
  expect(dmsSlotCalendarDate("2026-01-10", "10:00")).toBe("2026-01-10");
});

test("born 20:00: an overnight reading is on one sheet only (PI 2026-11-30)", () => {
  const dob = "2026-11-30";
  const e = { date: "2026-12-01", time: "03:00" };
  const on = ["2026-11-29", "2026-11-30", "2026-12-01"].filter((s) => entryInDmsWindow(s, e, "2026-12-01", dob, "20:00"));
  expect(on).toEqual(["2026-11-30"]);
});

test("PI case 01-A-786: born 1 Dec 07:00, 07:11 reading is on the first (30 Nov) sheet", () => {
  const dob = "2026-12-01";
  const r1 = { date: dob, time: "07:11", pao2: "67" };
  const r2 = { date: dob, time: "12:13", pao2: "63" };
  expect(entryInDmsWindow("2026-11-30", r1, dob, dob, "07:00")).toBe(true);
  expect(entryInDmsWindow("2026-12-01", r1, dob, dob, "07:00")).toBe(false);
  expect(entryInDmsWindow("2026-12-01", r2, dob, dob, "07:00")).toBe(true);
});

test("birth-date pre-08:00 scheduled slots before TOB are before birth", () => {
  const dob = "2026-01-01";
  const min = "07:00";
  expect(flowsheetSlotIsBeforeBirth(dob, "00:00", min, dob, "07:00")).toBe(true);
  expect(flowsheetSlotIsBeforeBirth(dob, "06:00", min, dob, "07:00")).toBe(true);
  expect(flowsheetSlotIsBeforeBirth(dob, "08:00", min, dob, "07:00")).toBe(false);
  expect(flowsheetSlotIsBeforeBirth(dob, "06:00", min, dob, "07:00")).toBe(true);
  expect(flowsheetSlotIsBeforeBirth(dob, "06:00", min, dob, "2026-01-01T07:00:00")).toBe(true);
  expect(flowsheetSlotIsBeforeBirth(dob, "06:00", min, null, null)).toBe(true);
});

test("sheet window banner: real start and end (10 Jan 08:00 to 11 Jan 08:00)", () => {
  const banner = describeDmsSheetWindowBanner("2026-01-10");
  expect(banner?.primary).toMatch(/10 Jan 2026 08:00 → 11 Jan 2026 08:00/);
  expect(banner?.primary).toContain("(IST");
});

test("first-sheet banner, born 1 Dec 07:00 (PI 2026-12-01): from birth to 08:00", () => {
  const b = describeDmsSheetWindowBanner("2026-11-30", "2026-12-01", "07:00");
  expect(b?.primary).toMatch(/from birth 1 Dec 2026 07:00 → 1 Dec 2026 08:00/);
  expect(b?.secondary).toMatch(/First sheet/);
});
test("night first sheet (born 03:00): slots before birth are before birth", () => {
  const dob = "2026-11-30";
  expect(flowsheetSlotIsBeforeBirth("2026-11-29", "20:00", null, dob, "03:00")).toBe(true);
  expect(flowsheetSlotIsBeforeBirth("2026-11-29", "02:00", null, dob, "03:00")).toBe(true);
  expect(flowsheetSlotIsBeforeBirth("2026-11-29", "04:00", null, dob, "03:00")).toBe(false);
});

test("a corrected 8–9 AM hour on this sheet wins over the copy on the next day", () => {
  const merged = mergeHydratedEntries(
    "2026-12-02",
    {
      resp_a_hourly: [{
        id: "hour-8",
        date: "2026-12-02",
        time: "08:00",
        slot_time: "08:00",
        respiratory_modes: ["NC", "HFNC", "NIPPV", "SIMV"],
        max_map_cpap: "10",
        max_fio2: "25",
      }],
    },
    {
      resp_a_hourly: [{
        id: "hour-8",
        date: "2026-12-02",
        time: "08:00",
        slot_time: "08:00",
        respiratory_modes: ["NC", "HFNC", "NIPPV", "SIMV", "AC"],
        max_map_cpap: "35",
        max_fio2: "30",
      }],
    },
    "2026-12-03",
    "2026-12-01",
    "13:12",
  );
  expect(merged.resp_a_hourly).toHaveLength(1);
  expect(merged.resp_a_hourly[0].max_map_cpap).toBe("10");
  expect(merged.resp_a_hourly[0].respiratory_modes).toEqual(["NC", "HFNC", "NIPPV", "SIMV"]);
});

test("3:29 PM typed on the 1 Dec sheet is stored as 1 Dec, not today", () => {
  const row = { date: "2026-12-03", time: "15:29", vi: "20" };
  const aligned = alignEntryDateToSheet(row, "2026-12-01", "2026-11-20", "10:00");
  expect(aligned.date).toBe("2026-12-01");
  expect(aligned.time).toBe("15:29");
});

test("born 10:00: the night slots of the first sheet are the next morning, not before birth", () => {
  const dob = "2026-12-07";
  for (const s of ["08:00", "09:00"]) {
    expect(flowsheetSlotIsBeforeBirth(dob, s, "10:00", dob, "10:00")).toBe(true);
  }
  for (const s of ["10:00", "14:00", "23:00", "00:00", "03:00", "07:00"]) {
    expect(flowsheetSlotIsBeforeBirth(dob, s, "10:00", dob, "10:00")).toBe(false);
  }
  expect(dmsSlotCalendarDate(dob, "01:00")).toBe("2026-12-08");
});
