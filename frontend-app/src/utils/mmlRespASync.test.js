import {
  computeRespAAutofillFromMml,
  mmlSuppO2GreaterThan21,
  parseRespAEntries,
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
});