/** Location / area of the baby (PI 2026-11-04): Helper 5 4.6 Location, Form E
 *  area of admission, Form D transferred out on day 1.
 *
 *  Every site stores the same generic area, so sites compare like with like.
 *  A site that has sent its ward names sees them on the buttons (PGIMER:
 *  AMCC wards); the stored value is still the generic area. Form D has no
 *  DR (a transfer out of the delivery room cannot go to the delivery room).
 */

export const LOCATION_AREAS = [
  "DR",
  "NICU",
  "HDU",
  "Nursery",
  "Transitional nursery",
  "KMC nursery",
];

/** Areas only some sites have (PI 2026-12-07): AMC's CICU is not a newborn
 *  unit, so it is its own area, offered to AMC babies only. */
export const SITE_EXTRA_AREAS = {
  "06": ["Other ICU"],
};

/** Ward names per site, by enrolment-ID site prefix. A site with no ward for
 *  an area shows the area name. */
const SITE_WARDS = {
  "01": {   // PGIMER, PI 2026-11-04
    DR: "AMCC 1A",
    NICU: "AMCC 4A / 4B",
    Nursery: "AMCC 5A / 5B",
    "Transitional nursery": "AMCC 1C, LR nursery",
    "KMC nursery": "AMCC 5C",
  },
  "02": {   // GMCH Chandigarh, PI 2026-12-07
    DR: "CLR",
    NICU: "NICU",
    Nursery: "ICN",
    "Transitional nursery": "Post natal ward",
  },
  "06": {   // AMC Dibrugarh, PI 2026-12-07
    HDU: "HDU",
    "Transitional nursery": "Post natal ward",
    "Other ICU": "CICU",
  },
};

/** Site code (users / screening) → enrolment-ID prefix. */
const SITE_PREFIX = {
  PGIMER: "01", GMCH: "02", IOG: "03", AFMC: "04", "GMCH-A": "05", AMC: "06",
};

/** Earlier labels → generic area (old generic chips; AMCC labels saved on training). */
const LEGACY_AREA = {
  "Step-down/Nursery": "Nursery",
  NURSERY: "Nursery",
  "KMC-N": "KMC nursery",
  "AMCC-1A (DR)": "DR",
  "AMCC-1A(DR)": "DR",
  "AMCC-1C (NURSERY)": "Transitional nursery",
  "AMCC-1C(NURSERY)": "Transitional nursery",
  "AMCC-4A (NICU)": "NICU",
  "AMCC-4A(NICU)": "NICU",
  "AMCC-5B (NNN)": "Nursery",
  "AMCC-5B(NNN)": "Nursery",
};

function sitePrefix({ site, enrollmentId } = {}) {
  const m = String(enrollmentId || "").trim().match(/^(\d{2})-/);
  if (m) return m[1];
  const s = String(site || "").trim().toUpperCase();
  if (/^\d{2}$/.test(s)) return s;
  return SITE_PREFIX[s] || null;
}

export function isPgimerBaby(ctx = {}) {
  return sitePrefix(ctx) === "01";
}

export function normalizeHelperLocations(values) {
  const list = Array.isArray(values) ? values : [];
  return list.map((v) => LEGACY_AREA[v] || v).filter(Boolean);
}

export function normalizeHelperLocation(value) {
  return normalizeHelperLocations(value ? [value] : [])[0] || "";
}

export function isTransferredOutDay1(value) {
  return value === true || value === "Yes" || value === 1 || value === "true";
}

/** Form E area of admission from Form D Q18. Empty = not transferred — enter E5 manually. */
export function formDAdmissionArea(d) {
  if (!isTransferredOutDay1(d?.transferred_out_day1)) return "";
  return normalizeHelperLocation(d?.transferred_out_location);
}

/** Values to offer. noDR for Form D. A saved value not in the list is kept.
 *  enrollmentId / site add that site's own areas (AMC: Other ICU). */
export function helperLocationOptions({ selected, noDR = false, enrollmentId, site } = {}) {
  const all = [...LOCATION_AREAS, ...(SITE_EXTRA_AREAS[sitePrefix({ site, enrollmentId })] || [])];
  const base = noDR ? all.filter((a) => a !== "DR") : all;
  const extras = (selected || []).filter((v) => v && !base.includes(v));
  return [...base, ...extras];
}

/** Button text: "NICU (AMCC 4A / 4B)" where the site has a ward name; the
 *  area alone when the ward is called the same ("HDU", not "HDU (HDU)"). */
export function locationLabel(value, ctx = {}) {
  const ward = (SITE_WARDS[sitePrefix(ctx)] || {})[value];
  if (!ward || ward.trim().toLowerCase() === String(value || "").trim().toLowerCase()) return value;
  return `${value} (${ward})`;
}
