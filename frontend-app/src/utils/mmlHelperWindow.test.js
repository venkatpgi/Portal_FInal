import {
  mmlDobYmdForWindow,
  mmlHelperWindowCtx,
  shouldUseMmlPayloadForAutofill,
} from "./mmlHelperWindow";
import { entryInDmsWindow } from "./dmsDayWindow";

test("mmlDobYmdForWindow ignores day1 anchor", () => {
  expect(mmlDobYmdForWindow("2026-11-30")).toBe("2026-11-30");
  expect(mmlDobYmdForWindow("")).toBeNull();
  expect(mmlDobYmdForWindow(null)).toBeNull();
});

test("glucose on first NICU day uses calendar DOB for DMS window (PI 2026-11-30)", () => {
  const early = { date: "2026-11-30", time: "05:00", glucose: 40 };
  const ctx = mmlHelperWindowCtx("2026-11-30", "03:00");
  expect(entryInDmsWindow("2026-11-29", early, "2026-11-30", ctx.dobYmd, ctx.tobHm)).toBe(true);
  expect(entryInDmsWindow("2026-11-30", early, "2026-11-30", ctx.dobYmd, ctx.tobHm)).toBe(false);
});

test("shouldUseMmlPayloadForAutofill accepts unsaved met_a rows", () => {
  expect(
    shouldUseMmlPayloadForAutofill(
      { id: null, entries_json: { met_a: [{ glucose: 40 }] } },
      "met_a",
    ),
  ).toBe(true);
});