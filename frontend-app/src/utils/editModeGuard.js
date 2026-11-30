/** Deep-clone form state when entering Edit on an already-saved form. */
export function cloneFormSnapshot(value) {
  return JSON.parse(JSON.stringify(value ?? {}));
}