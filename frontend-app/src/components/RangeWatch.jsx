// Watches every number typed on a form page and lists values outside the
// PI-approved ranges (utils/valueRanges.js) in one panel, with the input
// outlined. Inputs are matched by name attribute, or data-range="<key>".
// Typing only: values loaded from the server are checked by Data queries.
// The panel can be closed (x) and hides itself after HIDE_MS unless a value
// is impossible; a new or changed warning shows it again (PI 2026-12-09).
// The outline on the input stays.
import React, { useCallback, useEffect, useRef, useState } from "react";
import { RANGE_BY_KEY, RANGE_BY_NAME, rangeCheckText } from "../utils/valueRanges";
import "./RangeWatch.css";

let nextId = 1;
const HIDE_MS = 6000;

export default function RangeWatch({ children }) {
  const ref = useRef(null);
  const [items, setItems] = useState({}); // id -> {el, text, level}
  const [hidden, setHidden] = useState(false);
  const [shownAt, setShownAt] = useState(0); // bumps when a warning is new or changed

  const onInput = useCallback((e) => {
    const el = e.target;
    if (!el || el.tagName !== "INPUT") return;
    const rule = RANGE_BY_KEY[el.dataset?.range] || RANGE_BY_NAME[el.name];
    if (!rule) return;
    if (!el.dataset.rangeId) el.dataset.rangeId = String(nextId++);
    const id = el.dataset.rangeId;
    const res = rangeCheckText(rule, el.value);
    if (res) el.setAttribute("data-range-level", res.level);
    else el.removeAttribute("data-range-level");
    setItems((prev) => {
      const next = { ...prev };
      if (res) next[id] = { el, ...res };
      else delete next[id];
      return next;
    });
    if (res) {
      setHidden(false);
      setShownAt(Date.now());
    }
  }, []);

  useEffect(() => {
    const root = ref.current;
    if (!root) return undefined;
    root.addEventListener("input", onInput, true);
    root.addEventListener("change", onInput, true);
    return () => {
      root.removeEventListener("input", onInput, true);
      root.removeEventListener("change", onInput, true);
    };
  }, [onInput]);

  // Drop entries whose input left the page (row removed, day or baby
  // switched): the page re-renders without this component, so watch the DOM.
  useEffect(() => {
    const root = ref.current;
    if (!root || typeof MutationObserver === "undefined") return undefined;
    const obs = new MutationObserver(() => {
      setItems((prev) => {
        const keep = Object.entries(prev).filter(([, v]) => v.el.isConnected && !v.el.disabled);
        return keep.length === Object.keys(prev).length ? prev : Object.fromEntries(keep);
      });
    });
    obs.observe(root, { childList: true, subtree: true, attributes: true, attributeFilter: ["disabled"] });
    return () => obs.disconnect();
  }, []);
  const live = Object.entries(items).filter(([, v]) => v.el.isConnected);
  const anyImpossible = live.some(([, v]) => v.level === "impossible");

  useEffect(() => {
    if (!shownAt || anyImpossible) return undefined;
    const t = setTimeout(() => setHidden(true), HIDE_MS);
    return () => clearTimeout(t);
  }, [shownAt, anyImpossible]);

  return (
    <div ref={ref} className="range-watch-root">
      {children}
      {live.length > 0 && !hidden && (
        <div className="range-watch-panel" role="status" aria-live="polite">
          <button type="button" className="range-watch-close" aria-label="Close"
            title="Close" onClick={() => setHidden(true)}>×</button>
          <div className="range-watch-title">Check these values</div>
          {live.map(([id, v]) => (
            <button key={id} type="button" className={`range-watch-item range-watch-item--${v.level}`}
              onClick={() => { v.el.scrollIntoView({ block: "center", behavior: "smooth" }); v.el.focus(); }}>
              {v.text}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
