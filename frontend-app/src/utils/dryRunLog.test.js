import { sanitizeUhid, uhidFormatError, uhidPlaceholder } from "./dryRunLog";
import { BLANK_ROW, apiErrorText, formatGestation, formatMinSec, parseMinSec, rowErrors, toEditable, toPayload } from "./dryRunLog";

test("minutes:seconds parse and format", () => {
  expect(parseMinSec("7:30")).toBe(450);
  expect(parseMinSec(" 07:05 ")).toBe(425);
  expect(parseMinSec("12")).toBe(720);
  expect(parseMinSec("")).toBeNull();
  expect(parseMinSec("7:60")).toBeNaN();
  expect(parseMinSec("abc")).toBeNaN();
  expect(formatMinSec(450)).toBe("7:30");
  expect(formatMinSec(5)).toBe("0:05");
  expect(formatMinSec(null)).toBe("");
});

test("gestation shown in words", () => {
  expect(formatGestation(28, 3)).toBe("28 weeks 3 days");
  expect(formatGestation(30, null)).toBe("30 weeks 0 days");
  expect(formatGestation(null, null)).toBe("");
});

test("row checks", () => {
  const ok = { ...BLANK_ROW, uhid: "X1", enrollment_date: "2026-12-01", gestation_weeks: "28", gestation_days: "3", blender_exit: "7:30" };
  expect(rowErrors(ok, "2026-12-09")).toEqual({});
  expect(Object.keys(rowErrors(BLANK_ROW, "2026-12-09")).sort()).toEqual(["enrollment_date", "uhid"]);
  expect(rowErrors({ ...ok, enrollment_date: "2026-12-10" }, "2026-12-09").enrollment_date).toMatch(/future/);
  expect(rowErrors({ ...ok, gestation_weeks: "", gestation_days: "2" }).gestation).toMatch(/weeks/);
  expect(rowErrors({ ...ok, gestation_weeks: "50" }).gestation).toMatch(/20 to 44/);
  expect(rowErrors({ ...ok, gestation_days: "7" }).gestation).toMatch(/0 to 6/);
  expect(rowErrors({ ...ok, blender_exit: "7.30" }).blender_exit).toMatch(/minutes:seconds/);
});

test("payload and back", () => {
  const row = { ...BLANK_ROW, uhid: " X1 ", enrollment_date: "2026-12-01", gestation_weeks: "28",
                blender_used: "Yes", blender_exit: "7:30", outcome: "  " };
  const body = toPayload(row, "AMC");
  expect(body).toMatchObject({ uhid: "X1", gestation_weeks: 28, gestation_days: 0, blender_used: "Yes",
                               pulse_oximeter_used: null, blender_exit_seconds: 450, outcome: null, site_name: "AMC" });
  expect(toPayload(row).site_name).toBeUndefined();
  expect(toEditable({ ...body, id: 1 })).toMatchObject({ uhid: "X1", blender_exit: "7:30", gestation_days: 0 });
});

test("server errors read plainly", () => {
  expect(apiErrorText({ response: { data: { detail: "Dry run entry not found." } } })).toBe("Dry run entry not found.");
  expect(apiErrorText({ response: { data: { detail: [{ msg: "Value error, Enter the UHID." }] } } })).toBe("Enter the UHID.");
  expect(apiErrorText({})).toMatch(/Could not save/);
});

test("UHID follows the site's hospital number rule", () => {
  expect(sanitizeUhid("PGIMER", "2016-abc-1234567890")).toBe("201612345678");
  expect(uhidFormatError("PGIMER", "2016")).toBe("Must be exactly 12 digits");
  expect(uhidFormatError("PGIMER", "201612345678")).toBe("");
  expect(uhidFormatError("AMC", "45-2026")).toMatch(/serial\/year/);
  expect(uhidFormatError("IOG", "2026-0495")).toBe("");
  expect(uhidFormatError("", "123")).toMatch(/UHID format depends on the site/);
  expect(uhidPlaceholder("PGIMER")).toBe("12-digit UHID");
  expect(uhidPlaceholder("")).toBe("Choose the site first");
});
