/**
 * Form B → downstream carry for "field 2" on Form D/E (web BirthResuscitationForm rules).
 * GMCH-A (Aurangabad) uses MRD (baby_admission_no), not baby_annual_no.
 */

const ANNUAL_SITES = new Set(["PGIMER", "AMC", "IOG"]);

const ANNUAL_LABELS = {
  PGIMER: "Baby Annual No.",
  AMC: "Delivery Room Logbook Serial No.",
  IOG: "SNCU No.",
};

export function formDSecondIdLabel(siteName) {
  const site = String(siteName || "").trim();
  if (site === "GMCH-A") return "MRD Number";
  if (ANNUAL_SITES.has(site)) return ANNUAL_LABELS[site] || "Annual Number";
  return "Baby Admission No.";
}

export function formDSecondIdBadgeTitle(siteName) {
  const site = String(siteName || "").trim();
  if (site === "GMCH-A") {
    return "Auto from Form B MRD number — Birth & Resuscitation";
  }
  if (ANNUAL_SITES.has(site)) {
    return "Auto from Form B baby annual number — Birth & Resuscitation";
  }
  return "Auto from Form B baby admission number — Birth & Resuscitation";
}

export function formDSecondIdFromBirthB(birthB, siteName) {
  const site = String(siteName || "").trim();
  if (!birthB) return "";
  if (site === "GMCH-A" || site === "GMCH") {
    return birthB.baby_admission_no || "";
  }
  if (ANNUAL_SITES.has(site)) return birthB.baby_annual_no || "";
  return birthB.baby_admission_no || birthB.baby_annual_no || "";
}