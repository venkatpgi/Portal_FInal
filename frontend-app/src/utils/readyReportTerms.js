// Spurious AE check (PI 2026-12-12): the AEs ticked at generation, sent as
// ?terms=a,b. Nothing is sent when every AE is ticked (the server's default
// is all), and null means none is ticked, so the report cannot be built.
export function termsParam(options, picked) {
  const keys = (options || []).map(o => o.key);
  const on = keys.filter(k => picked?.has(k));
  if (on.length === 0) return null;
  return on.length === keys.length ? "" : on.join(",");
}

export function toggleTerm(picked, key) {
  const next = new Set(picked);
  if (next.has(key)) next.delete(key); else next.add(key);
  return next;
}
