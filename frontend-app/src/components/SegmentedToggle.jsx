/**
 * Compact Yes/No (or multi-option) segmented control for Form D and peers.
 * Uses .fc-toggle-group / .fc-toggle-btn from FormC1.css (scoped under .screening-form).
 */
import React from "react";

function isActive(value, opt) {
  const v = typeof opt === "object" ? opt.value : opt;
  if (value === v) return true;
  if (v === "Yes" && value === true) return true;
  if (v === "No" && value === false) return true;
  return String(value) === String(v);
}

export default function SegmentedToggle({ name, value, options, onChange, disabled, error }) {
  const opts = options.map((o) => (typeof o === "object" ? o : { label: o, value: o }));

  return (
    <div className="fd-segmented-toggle-host">
      <div
        className={`fc-toggle-group${disabled ? " fc-disabled" : ""}${error ? " fc-toggle-error" : ""}`}
        data-field={name || undefined}
      >
        {opts.map((opt, idx) => {
          const active = isActive(value, opt);
          const sv = String(opt.value).toLowerCase();
          let activeCls = "";
          if (active) {
            if (sv === "yes" || opt.value === true) activeCls = " fc-yes";
            else if (sv === "no" || opt.value === false) activeCls = " fc-no";
            else activeCls = " fc-other";
          }
          return (
            <button
              key={String(opt.value)}
              type="button"
              disabled={disabled}
              className={`fc-toggle-btn${active ? ` fc-active${activeCls}` : ""}${idx > 0 ? " fc-divider" : ""}`}
              onClick={() => !disabled && onChange(name, opt.value)}
            >
              {opt.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}