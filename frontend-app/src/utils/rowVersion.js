/**
 * Which saved copy of a form this page holds (backend/row_version.py).
 *
 * Form pages save the whole form, and the server copies every field sent
 * onto the saved record. A page that failed to load shows a blank form; an
 * older tab or a colleague's screen shows an older copy. Saving from either
 * used to overwrite the saved form (Form F scans, 01-B-001 / 01-B-006,
 * 2026-12-15). Every save now sends back the version the page loaded, and
 * the server refuses (409, "Reload the page") when it is not the saved one.
 *
 * Usage in a page:
 *   const rowVersionRef = useRef(NO_SAVED_FORM);
 *   // load:  rowVersionRef.current = rowVersionOf(record)      (404 / null: leave it)
 *   // save:  const res = await api.put(url, payload, withRowVersion(rowVersionRef));
 *   //        noteSavedVersion(rowVersionRef, res);
 * A page that has not loaded (still loading, or the load failed) keeps
 * NO_SAVED_FORM, so the server refuses its save if a form is saved already.
 */
export const ROW_VERSION_HEADER = "X-Row-Version";
export const NO_SAVED_FORM = "none";

/** Version of a loaded record; null / missing record = no saved form. */
export function rowVersionOf(record) {
  if (!record) return NO_SAVED_FORM;
  return record.row_version || "unknown";
}

/** axios config carrying the version the page holds. */
export function withRowVersion(ref, config = {}) {
  const v = (ref && ref.current) || NO_SAVED_FORM;
  return { ...config, headers: { ...(config.headers || {}), [ROW_VERSION_HEADER]: v } };
}

/** After a successful save: the page now holds what the server returned. */
export function noteSavedVersion(ref, res) {
  if (!ref) return;
  const data = res && res.data;
  ref.current = (data && data.row_version) || "unknown";
}

/**
 * One save at a time per page, each carrying the version the previous one
 * returned (pages that also autosave could otherwise send two saves with the
 * same version and have the second refused). `send(config)` makes the request.
 */
export function saveWithVersion(ref, send) {
  const run = async () => {
    const res = await send(withRowVersion(ref));
    noteSavedVersion(ref, res);
    return res;
  };
  const p = (ref.chain || Promise.resolve()).then(run, run);
  ref.chain = p.catch(() => {});
  return p;
}
