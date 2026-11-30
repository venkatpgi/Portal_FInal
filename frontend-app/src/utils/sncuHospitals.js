/** SNCU list from Updated SNCU DATA.xlsx (portal data/sncuHospitals.json). */
import data from "../data/sncuHospitals.json";

/** Until site-specific masters exist — non-PGIMER H12.5. */
export const LEGACY_BACK_REFERRAL_HOSPITALS = [
  "GMCH Chandigarh",
  "Civil Hospital Mohali",
  "Civil Hospital Panchkula",
  "Civil Hospital Ludhiana",
  "District Hospital Ambala",
  "Other",
];

export const SNCU_STATES = data.states;

export const SNCU_HOSPITALS_BY_STATE = data.byState;

const HOSPITAL_TO_STATE = Object.fromEntries(
  (data.hospitals || []).map(h => [h.name, h.state]),
);

export const SNCU_HOSPITAL_NAMES = new Set((data.hospitals || []).map(h => h.name));

export function sncuStateForHospital(hospitalName) {
  if (!hospitalName) return "";
  return HOSPITAL_TO_STATE[hospitalName] || "";
}

export function hospitalsInState(state) {
  return SNCU_HOSPITALS_BY_STATE[state] || [];
}