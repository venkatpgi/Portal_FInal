import { canUseDryRunLog } from "./roles";

// PI 2026-12-09: own site for site staff; every site for the Global PI and
// the Project Scientist only. No other central role gets the menu link.
test("who gets the Dry run log", () => {
  expect(canUseDryRunLog({ role: "superadmin" })).toBe(true);
  expect(canUseDryRunLog({ role: "project_scientist" })).toBe(true);
  expect(canUseDryRunLog({ role: "site_pi", site_name: "PGIMER" })).toBe(true);
  expect(canUseDryRunLog({ role: "nurse", site_name: "AMC" })).toBe(true);
  expect(canUseDryRunLog({ role: "global_scientist" })).toBe(false);
  expect(canUseDryRunLog({ role: "tech_support" })).toBe(false);
  expect(canUseDryRunLog(null)).toBe(false);
});
