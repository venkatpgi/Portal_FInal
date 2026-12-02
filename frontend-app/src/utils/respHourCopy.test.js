import {
  RESP_MODE_OPTIONS,
  earlierRespHourEntry,
  laterEmptyRespHours,
  respHourCopyFromPrevious,
  respHourCopySummary,
  respHourHasCopyableData,
} from "./respHourCopy";

describe("DMS respiratory hour — same as previous hour", () => {
  it("lists every mode, including SIMV and A/C", () => {
    expect(RESP_MODE_OPTIONS).toEqual([
      "NC", "HFNC", "CPAP", "NIPPV", "SIMV", "A/C", "PSV", "HFOV",
    ]);
  });

  it("copies modes, CPAP, MAP, and FiO₂ and leaves the source hour unchanged", () => {
    const previous = {
      id: "hour-1",
      slot_time: "08:00",
      time: "08:10",
      respiratory_modes: ["CPAP", "NIPPV"],
      max_map_cpap: "8",
      max_map_cpap_secondary: "6",
      max_fio2: "35",
    };
    const copy = respHourCopyFromPrevious(previous);
    expect(copy).toEqual({
      respiratory_modes: ["CPAP", "NIPPV"],
      max_map_cpap: "8",
      max_map_cpap_secondary: "6",
      max_fio2: "35",
    });
    expect(copy).not.toHaveProperty("id");
    expect(copy).not.toHaveProperty("time");
    expect(copy).not.toHaveProperty("slot_time");
    copy.respiratory_modes.push("HFOV");
    expect(previous.respiratory_modes).toEqual(["CPAP", "NIPPV"]);
  });

  it("does not copy a blank hour", () => {
    expect(respHourCopyFromPrevious(null)).toBeNull();
    expect(respHourCopyFromPrevious({
      respiratory_modes: [],
      max_map_cpap: "",
      max_map_cpap_secondary: "",
      max_fio2: "  ",
    })).toBeNull();
    expect(respHourHasCopyableData({ max_fio2: "28" })).toBe(true);
  });

  it("uses the nearest earlier filled hour and skips a blank row", () => {
    const filled = {
      respiratory_modes: ["SIMV"],
      max_map_cpap: "10",
      max_fio2: "40",
    };
    const nc = { respiratory_modes: ["NC"], max_fio2: "25" };
    const rows = [
      { entry: filled },
      { kind: "dol" },
      { entry: { respiratory_modes: [], max_fio2: "" } },
      { entry: nc },
      { entry: { respiratory_modes: ["HFOV"], max_fio2: "50" } },
    ];
    expect(earlierRespHourEntry(rows, 0)).toBeNull();
    expect(earlierRespHourEntry(rows, 2)).toBe(filled);
    expect(earlierRespHourEntry(rows, 3)).toBe(filled);
    expect(earlierRespHourEntry(rows, 4)).toBe(nc);
  });

  it("names the copied mode and FiO₂", () => {
    expect(respHourCopySummary({
      respiratory_modes: ["CPAP", "NIPPV"],
      max_fio2: "40",
    })).toBe("CPAP, NIPPV · FiO₂ 40%");
    expect(respHourCopySummary({ respiratory_modes: [], max_fio2: "" })).toBe("");
  });

  it("fills later empty hours and stops at the next filled hour", () => {
    const rows = [
      { slot: "08:00", kind: "filled", entry: { respiratory_modes: ["CPAP"], max_fio2: "30" } },
      { slot: "09:00", kind: "missing" },
      { slot: "10:00", kind: "missing", entry: { respiratory_modes: [], max_fio2: "" } },
      { kind: "dol" },
      { slot: "11:00", kind: "filled", entry: { respiratory_modes: ["HFOV"], max_fio2: "50" } },
      { slot: "12:00", kind: "missing" },
      { slot: "13:00", kind: "upcoming" },
    ];
    expect(laterEmptyRespHours(rows, 0).map((row) => row.slot)).toEqual(["09:00", "10:00"]);
    expect(laterEmptyRespHours(rows, 4).map((row) => row.slot)).toEqual(["12:00"]);
  });
});