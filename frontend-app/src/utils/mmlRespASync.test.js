import { mmlPayloadKeepingFirstEntryId } from "./mmlHelperWindow";
import {
  computeRespAAutofillFromMml,
  mmlSuppO2GreaterThan21,
  parseRespAEntries,
  parseRespAHourlySupportRows,
} from "./mmlRespASync";

const fmt = (n) => String(n);

describe("DMS 5.2.A → Helper 2", () => {
  it("parses modes from another sheet dated for the helper day", () => {
    const payload = {
      record_date: "2026-09-18",
      entries_json: JSON.stringify({
        resp_a: [
          {
            date: "2026-09-17",
            respiratory_modes: ["CPAP", "HFNC"],
            max_fio2: "35",
          },
        ],
      }),
    };
    const rows = parseRespAEntries(payload, "2026-09-17");
    expect(rows.length).toBeGreaterThan(0);
    const agg = computeRespAAutofillFromMml(rows, fmt);
    expect(agg.hasRows).toBe(true);
    expect(agg.modesUnion).toContain("CPAP");
    expect(agg.suggestSuppO2).toBe(true);
  });

  it("suggestSuppO2 when max FiO₂ > 21 only", () => {
    expect(mmlSuppO2GreaterThan21([21])).toBe(false);
    expect(mmlSuppO2GreaterThan21([21.5, 30])).toBe(true);
  });

  it("ignores stale flat modes when hourly respiratory support exists", () => {
    const payload = {
      record_date: "2026-09-17",
      respiratory_modes: "SIMV,AC,HFOV,CPAP",
      max_fio2: 55,
      entries_json: JSON.stringify({
        resp_a_hourly: [
          {
            date: "2026-09-17",
            slot_time: "09:30",
            respiratory_modes: ["CPAP"],
            max_map_cpap: "6",
            max_fio2: "30",
          },
        ],
      }),
    };
    const rows = [
      ...parseRespAEntries(payload, "2026-09-17"),
      ...parseRespAHourlySupportRows(payload, "2026-09-17"),
    ];
    const agg = computeRespAAutofillFromMml(rows, fmt);
    expect(agg.hasRows).toBe(true);
    expect(agg.modesUnion).toEqual(["CPAP"]);
  });

  it("keeps the first copy of an hour and drops the stale duplicate", () => {
    const agg = computeRespAAutofillFromMml([
      {
        id: "hour-8",
        respiratory_modes: ["NC", "HFNC", "NIPPV", "SIMV"],
        max_map_cpap: "10",
        max_fio2: "25",
      },
      {
        id: "hour-8",
        respiratory_modes: ["NC", "HFNC", "AC"],
        max_map_cpap: "35",
        max_fio2: "30",
      },
    ], fmt);
    expect(agg.modesUnion).toEqual(["NC", "HFNC", "NIPPV", "SIMV"]);
    expect(agg.map_cpap).toBe("10");
    expect(agg.max_fio2).toBe("25");
  });

  it("drops a later copy of the same reading in any DMS section", () => {
    const seen = new Set();
    const first = mmlPayloadKeepingFirstEntryId({
      record_date: "2026-12-02",
      entries_json: {
        gi_a: [{ id: "feed-1", volume_ml: "10" }],
        met_a: [{ id: "gluc-1", glucose: "40" }],
      },
    }, seen);
    const second = mmlPayloadKeepingFirstEntryId({
      record_date: "2026-12-03",
      entries_json: {
        gi_a: [{ id: "feed-1", volume_ml: "80" }, { id: "feed-2", volume_ml: "5" }],
        met_a: [{ id: "gluc-1", glucose: "20" }],
      },
    }, seen);
    expect(first.entries_json.gi_a).toHaveLength(1);
    expect(second.entries_json.gi_a).toEqual([{ id: "feed-2", volume_ml: "5" }]);
    expect(second.entries_json.met_a).toEqual([]);
  });
});

describe("modesArraysEqual (PI 2026-12-07)", () => {
  const { modesArraysEqual } = require("./mmlRespASync");
  test("an empty list is not equal to a filled one", () => {
    expect(modesArraysEqual([], ["CPAP"])).toBe(false);
    expect(modesArraysEqual(["CPAP"], [])).toBe(false);
  });
  test("same modes in any order are equal; A/C is AC", () => {
    expect(modesArraysEqual([], [])).toBe(true);
    expect(modesArraysEqual(["CPAP", "NC"], ["NC", "CPAP"])).toBe(true);
    expect(modesArraysEqual(["A/C"], ["AC"])).toBe(true);
    expect(modesArraysEqual(["CPAP"], ["CPAP", "NC"])).toBe(false);
  });
});
