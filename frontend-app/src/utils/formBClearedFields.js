// Form B: tell the server which saved answers the form has emptied.
// The server skips empty values on save (so the tablet app's half-record
// saves keep the other half), so without this list a saved answer could
// never be removed (audit 2026-12-07). Mirrors main.py FORM_B_NEVER_CLEAR.
const NEVER_CLEAR = new Set([
  "screening_id", "enrollment_id", "baby_number", "number_of_babies",
  "explicitly_saved", "is_complete", "blender_activated", "blender_letter",
  "cleared_fields",
]);

const isEmpty = (v) => v === null || v === undefined || v === "";

/** payload + cleared_fields: keys the server record holds a value for that
 *  the payload now sends empty. No record (new form / not loaded): none. */
export function withClearedFields(payload, serverRecord) {
  if (!serverRecord) return payload;
  const cleared = Object.keys(payload).filter(
    (k) => !NEVER_CLEAR.has(k) && isEmpty(payload[k]) && !isEmpty(serverRecord[k]),
  );
  return cleared.length ? { ...payload, cleared_fields: cleared } : payload;
}
