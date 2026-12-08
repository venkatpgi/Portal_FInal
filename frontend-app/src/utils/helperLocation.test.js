import {
  LOCATION_AREAS,
  formDAdmissionArea,
  helperLocationOptions,
  isPgimerBaby,
  locationLabel,
  normalizeHelperLocations,
} from "./helperLocation";

test("PGIMER is enrollment prefix 01, not the logged-in user", () => {
  expect(isPgimerBaby({ enrollmentId: "01-C-099" })).toBe(true);
  expect(isPgimerBaby({ enrollmentId: "02-A-001", site: "PGIMER" })).toBe(false);
  expect(isPgimerBaby({ enrollmentId: "06-B-010" })).toBe(false);
  expect(isPgimerBaby({ site: "PGIMER" })).toBe(true);
  expect(isPgimerBaby({ site: "GMCH" })).toBe(false);
});

test("every site gets the same generic areas; Form D has no DR", () => {
  expect(helperLocationOptions()).toEqual(LOCATION_AREAS);
  expect(helperLocationOptions({ noDR: true })).not.toContain("DR");
  expect(helperLocationOptions({ noDR: true })).toContain("NICU");
});

test("PGIMER buttons show the AMCC ward; other sites the area only", () => {
  expect(locationLabel("NICU", { enrollmentId: "01-C-099" })).toBe("NICU (AMCC 4A / 4B)");
  expect(locationLabel("KMC nursery", { site: "PGIMER" })).toBe("KMC nursery (AMCC 5C)");
  expect(locationLabel("HDU", { enrollmentId: "01-C-099" })).toBe("HDU");
  expect(locationLabel("NICU", { enrollmentId: "03-A-002" })).toBe("NICU");
});

test("GMCH Chandigarh and AMC wards (PI 2026-12-07)", () => {
  const gmch = { enrollmentId: "02-A-001" };
  expect(locationLabel("DR", gmch)).toBe("DR (CLR)");
  expect(locationLabel("NICU", gmch)).toBe("NICU");
  expect(locationLabel("Nursery", gmch)).toBe("Nursery (ICN)");
  expect(locationLabel("Transitional nursery", gmch)).toBe("Transitional nursery (Post natal ward)");
  expect(locationLabel("HDU", gmch)).toBe("HDU");
  const amc = { enrollmentId: "06-B-010" };
  expect(locationLabel("HDU", amc)).toBe("HDU");
  expect(locationLabel("Transitional nursery", amc)).toBe("Transitional nursery (Post natal ward)");
  expect(locationLabel("Other ICU", amc)).toBe("Other ICU (CICU)");
  expect(locationLabel("DR", amc)).toBe("DR");
  expect(locationLabel("Nursery", { site: "GMCH" })).toBe("Nursery (ICN)");
  expect(locationLabel("Nursery", { site: "GMCH-A" })).toBe("Nursery");
});

test("Other ICU (CICU) is offered to AMC babies only", () => {
  expect(helperLocationOptions({ enrollmentId: "06-B-010" })).toEqual([...LOCATION_AREAS, "Other ICU"]);
  expect(helperLocationOptions({ site: "AMC", noDR: true })).toContain("Other ICU");
  expect(helperLocationOptions({ enrollmentId: "02-A-001" })).toEqual(LOCATION_AREAS);
  expect(helperLocationOptions({ enrollmentId: "01-C-099" })).toEqual(LOCATION_AREAS);
  // A saved Other ICU elsewhere is still shown, never dropped.
  expect(helperLocationOptions({ enrollmentId: "02-A-001", selected: ["Other ICU"] }))
    .toEqual([...LOCATION_AREAS, "Other ICU"]);
});

test("earlier labels map onto the generic areas; unknown values are kept", () => {
  expect(normalizeHelperLocations(["Step-down/Nursery", "KMC-N", "AMCC-4A (NICU)", "AMCC-1C(NURSERY)"]))
    .toEqual(["Nursery", "KMC nursery", "NICU", "Transitional nursery"]);
  expect(helperLocationOptions({ selected: ["NICU", "Other"] })).toEqual([...LOCATION_AREAS, "Other"]);
});

test("Form E area autofills from Form D only when transferred out is Yes", () => {
  expect(formDAdmissionArea({ transferred_out_day1: true, transferred_out_location: "HDU" })).toBe("HDU");
  expect(formDAdmissionArea({ transferred_out_day1: "Yes", transferred_out_location: "AMCC-4A (NICU)" })).toBe("NICU");
  expect(formDAdmissionArea({ transferred_out_day1: false, transferred_out_location: "HDU" })).toBe("");
  expect(formDAdmissionArea({ transferred_out_day1: "No", transferred_out_location: "HDU" })).toBe("");
  expect(formDAdmissionArea({ transferred_out_day1: true, transferred_out_location: "" })).toBe("");
});
