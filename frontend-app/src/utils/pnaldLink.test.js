import { linkPnald } from "./pnaldLink";

test("PNALD in #87 selects PNALD in jaundice #157, and back", () => {
  const f = {};
  expect(linkPnald("pn_pnald", true, f)).toBe(true);
  expect([f.jaundice_intervention, f.jaundice_type, f.jaundice_etiology]).toEqual(["Yes", "Conjugated", "PNALD"]);
  linkPnald("pn_pnald", false, f);
  expect(f.jaundice_etiology).toBe("");
  const g = { jaundice_etiology: "Hepatitis" };
  expect(linkPnald("pn_pnald", false, g)).toBe(false);
});

test("PNALD in #157 ticks PNALD in #87, and back", () => {
  const f = {};
  linkPnald("jaundice_etiology", "PNALD", f);
  expect([f.pn, f.pn_adverse, f.pn_pnald]).toEqual(["Yes", "Yes", true]);
  linkPnald("jaundice_etiology", "Hepatitis", f);
  expect(f.pn_pnald).toBe(false);
});
