import React, { useState } from "react";

// Spurious AE check (PI 2026-12-16): every AE on the scale, in an expandable
// panel with a search box and All / None per group. options = [{key, label,
// group}] from /reports/ready; picked = Set of keys; onChange(newSet).
export const GROUPS = [
  ["values", "Checked value by value against the daily logs"],
  ["scan", "Checked against the AE scan of the forms and logs"],
  ["other", "Other"],
];

const norm = s => String(s || "").toLowerCase();

export default function AeTermPicker({ options, picked, onChange }) {
  const [open, setOpen] = useState(false);
  const [find, setFind] = useState("");
  const all = options.map(o => o.key);
  const on = all.filter(k => picked?.has(k)).length;
  const shown = options.filter(o => !find.trim() || norm(o.label).includes(norm(find.trim())));

  const set = (keys, yes) => {
    const next = new Set(picked);
    keys.forEach(k => (yes ? next.add(k) : next.delete(k)));
    onChange(next);
  };

  const summary = on === all.length ? `All ${all.length}` : on === 0 ? "None" : `${on} of ${all.length}`;

  return (
    <div className={`rr-terms${open ? " rr-terms--open" : ""}`}>
      <button type="button" className="rr-terms-head" aria-expanded={open} onClick={() => setOpen(o => !o)}>
        <span>AEs to check: <strong>{summary}</strong></span>
        <span aria-hidden="true">{open ? "▲" : "▼"}</span>
      </button>
      {!open && on > 0 && on < all.length && (
        <div className="rr-terms-chips">
          {options.filter(o => picked?.has(o.key)).map(o => o.label.split(" (")[0]).join(", ")}
        </div>
      )}
      {open && (
        <div className="rr-terms-body">
          <div className="rr-terms-tools">
            <input type="search" className="rr-terms-find" placeholder="Find an AE" aria-label="Find an AE"
              value={find} onChange={e => setFind(e.target.value)} />
            <label className="rr-term rr-term--all">
              <input type="checkbox" checked={on === all.length} onChange={e => set(all, e.target.checked)} />
              All
            </label>
            <button type="button" className="rb-link" onClick={() => set(all, false)}>Clear</button>
          </div>
          <div className="rr-terms-list">
            {GROUPS.map(([g, title]) => {
              const items = shown.filter(o => (o.group || "values") === g);
              if (!items.length) return null;
              const keys = items.map(o => o.key);
              const allOn = keys.every(k => picked?.has(k));
              return (
                <fieldset key={g} className="rr-terms-group">
                  <legend>
                    {title}
                    <button type="button" className="rb-link" onClick={() => set(keys, !allOn)}>
                      {allOn ? "None" : "All"}
                    </button>
                  </legend>
                  {items.map(o => (
                    <label key={o.key} className="rr-term">
                      <input type="checkbox" checked={!!picked?.has(o.key)} onChange={() => set([o.key], !picked?.has(o.key))} />
                      {o.label}
                    </label>
                  ))}
                </fieldset>
              );
            })}
            {!shown.length && <div className="rb-muted">No AE matches “{find}”.</div>}
          </div>
        </div>
      )}
    </div>
  );
}
