import {
  computeGlucoseAutofill,
  parseMetAGlucoseReadings,
} from "./mmlGlucoseAutofill";
import { mmlHelperWindowCtx, shouldUseMmlPayloadForAutofill } from "./mmlHelperWindow";

test("uses met_a without persisted sheet id", () => {
  const data = {
    id: null,
    record_date: "2026-11-30",
    entries_json: {
      met_a: [{ date: "2026-11-30", time: "06:00", glucose: 50 }],
    },
  };
  expect(shouldUseMmlPayloadForAutofill(data, "met_a")).toBe(true);
  expect(shouldUseMmlPayloadForAutofill({ id: null, entries_json: {} }, "met_a")).toBe(false);
});

test("first NICU day: parses birth→08:00 glucose with calendar DOB", () => {
  const ctx = mmlHelperWindowCtx("2026-11-30", "03:00");
  const payload = {
    record_date: "2026-11-30",
    entries_json: {
      met_a: [
        { date: "2026-11-30", time: "04:00", glucose: 38 },
        { date: "2026-11-30", time: "06:00", glucose: 52 },
        { date: "2026-11-30", time: "07:30", glucose: 140 },
      ],
    },
  };
  const readings = parseMetAGlucoseReadings(payload, "2026-11-29", ctx);
  expect(readings).toEqual([38, 52, 140]);
  const computed = computeGlucoseAutofill(readings);
  expect(computed.lowest_glucose).toBe("38");
  expect(computed.hypoglycemia_episodes).toBe(1);
  expect(computed.highest_glucose).toBe("140");
});

test("pre-birth stamp on first sheet is excluded with calendar DOB + TOB", () => {
  const ctx = mmlHelperWindowCtx("2026-11-30", "03:00");
  const payload = {
    record_date: "2026-11-30",
    entries_json: {
      met_a: [{ date: "2026-11-30", time: "02:00", glucose: 38 }],
    },
  };
  expect(parseMetAGlucoseReadings(payload, "2026-11-29", ctx)).toEqual([]);
  expect(parseMetAGlucoseReadings(
    {
      ...payload,
      entries_json: { met_a: [{ date: "2026-11-30", time: "04:00", glucose: 38 }] },
    },
    "2026-11-29",
    ctx,
  )).toEqual([38]);
});

test("NICU day 2 excludes day-1-only pre-08:00 stamps", () => {
  const ctx = mmlHelperWindowCtx("2026-11-30", "03:00");
  const payload = {
    record_date: "2026-11-30",
    entries_json: {
      met_a: [{ date: "2026-11-30", time: "05:00", glucose: 40 }],
    },
  };
  expect(parseMetAGlucoseReadings(payload, "2026-11-29", ctx)).toEqual([40]);
  expect(parseMetAGlucoseReadings(payload, "2026-11-30", ctx)).toEqual([]);
});