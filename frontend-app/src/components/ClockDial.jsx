import React, { useRef, useState } from "react";

/**
 * Clock-face time picker (PI 2026-12-08), 24-hour like a phone clock:
 * tap or drag the hour (outer ring 00–11, inner ring 12–23), then the
 * minute; seconds in the small box. Limits (maxHour/maxMinute) grey out
 * what cannot be picked. Calls onPick(part, value) with part "h" | "m" | "s".
 * minSec (MM:SS durations): tap the minutes, then the seconds, on one ring.
 */
const SIZE = 236;
const C = SIZE / 2;
const R_OUTER = 94;
const R_INNER = 62;

const pad = (n) => String(n).padStart(2, "0");

function polar(angleDeg, r) {
  const a = ((angleDeg - 90) * Math.PI) / 180;
  return { x: C + r * Math.cos(a), y: C + r * Math.sin(a) };
}

export default function ClockDial({
  hour, minute, second, showSeconds = true, minSec = false,
  maxHour = 23, maxMinute = 59, maxSecond = 59,
  onPick, onNow, onDone,
}) {
  const [mode, setMode] = useState(minSec ? "m" : "h");
  const svgRef = useRef(null);
  const dragging = useRef(false);

  const h = hour === "" || hour == null ? null : Number(hour);
  const m = minute === "" || minute == null ? null : Number(minute);
  const s = second === "" || second == null ? 0 : Number(second);

  const hourOk = (v) => v <= maxHour;
  const minuteOk = (v) => minSec || (h ?? 0) < maxHour || v <= maxMinute;
  const secondMax = minSec || (h ?? 0) < maxHour || (m ?? 0) < maxMinute ? 59 : maxSecond;

  const valueAt = (clientX, clientY) => {
    const box = svgRef.current.getBoundingClientRect();
    const x = ((clientX - box.left) / box.width) * SIZE - C;
    const y = ((clientY - box.top) / box.height) * SIZE - C;
    let angle = (Math.atan2(y, x) * 180) / Math.PI + 90;
    if (angle < 0) angle += 360;
    if (mode === "h") {
      const idx = Math.round(angle / 30) % 12;
      const inner = Math.hypot(x, y) < (R_OUTER + R_INNER) / 2;
      return inner ? idx + 12 : idx;
    }
    return Math.round(angle / 6) % 60;
  };

  const choose = (clientX, clientY) => {
    const v = valueAt(clientX, clientY);
    if (mode === "h" ? !hourOk(v) : mode === "m" ? !minuteOk(v) : v > secondMax) return;
    onPick(mode, v);
  };

  const onDown = (e) => {
    dragging.current = true;
    e.currentTarget.setPointerCapture?.(e.pointerId);
    choose(e.clientX, e.clientY);
  };
  const onMove = (e) => {
    if (dragging.current) choose(e.clientX, e.clientY);
  };
  const onUp = () => {
    if (!dragging.current) return;
    dragging.current = false;
    if (mode === "h") setMode("m");
    else if (mode === "m" && minSec) setMode("s");
  };

  const selected = mode === "h" ? h : mode === "m" ? m : s;
  let hand = null;
  if (selected != null) {
    const angle = mode === "h" ? (selected % 12) * 30 : selected * 6;
    const r = mode === "h" && selected >= 12 ? R_INNER : R_OUTER;
    hand = polar(angle, r);
  }

  const labels = [];
  if (mode === "h") {
    for (let i = 0; i < 24; i += 1) {
      const p = polar((i % 12) * 30, i < 12 ? R_OUTER : R_INNER);
      labels.push({ v: i, text: pad(i), p, small: i >= 12, ok: hourOk(i) });
    }
  } else {
    for (let i = 0; i < 60; i += 5) {
      // A value between the fives sits on its own knob: hide the five beside it.
      const off = selected == null || selected % 5 === 0 ? 99 : Math.min(Math.abs(selected % 60 - i), 60 - Math.abs(selected % 60 - i));
      if (off <= 2) continue;
      labels.push({ v: i, text: pad(i), p: polar(i * 6, R_OUTER), small: false, ok: mode === "m" ? minuteOk(i) : i <= secondMax });
    }
  }

  const stepSecond = (d) => {
    let next = s + d;
    if (next < 0) next = secondMax;
    if (next > secondMax) next = 0;
    onPick("s", next);
  };

  return (
    <div className="cd-wrap" onWheel={(e) => e.stopPropagation()}>
      {minSec ? (
      <div className="cd-readout">
        <button type="button" className={`cd-seg${mode === "m" ? " cd-seg-on" : ""}`} onClick={() => setMode("m")}>
          {m == null ? "--" : pad(m)}
        </button>
        <span className="cd-colon">:</span>
        <button type="button" className={`cd-seg${mode === "s" ? " cd-seg-on" : ""}`} onClick={() => setMode("s")}>
          {pad(s)}
        </button>
      </div>
      ) : (
      <div className="cd-readout">
        <button type="button" className={`cd-seg${mode === "h" ? " cd-seg-on" : ""}`} onClick={() => setMode("h")}>
          {h == null ? "--" : pad(h)}
        </button>
        <span className="cd-colon">:</span>
        <button type="button" className={`cd-seg${mode === "m" ? " cd-seg-on" : ""}`} onClick={() => setMode("m")}>
          {m == null ? "--" : pad(m)}
        </button>
        {showSeconds && (
          <>
            <span className="cd-colon">:</span>
            <span className="cd-sec">
              <button type="button" className="cd-sec-btn" aria-label="Second up" onClick={() => stepSecond(1)}>▲</button>
              <input
                className="cd-sec-input"
                inputMode="numeric"
                value={pad(s)}
                aria-label="Seconds"
                onChange={(e) => {
                  const v = Number(String(e.target.value).replace(/\D/g, "").slice(-2));
                  if (!Number.isNaN(v) && v <= secondMax) onPick("s", v);
                }}
              />
              <button type="button" className="cd-sec-btn" aria-label="Second down" onClick={() => stepSecond(-1)}>▼</button>
            </span>
          </>
        )}
      </div>
      )}
      <div className="cd-hint">
        {mode === "h" ? "Tap the hour (inner ring 12–23)"
          : minSec ? (mode === "m" ? "Tap the minutes" : "Tap the seconds")
          : mode === "m" ? "Tap the minute" : "Tap the seconds"}
      </div>
      <svg
        ref={svgRef}
        className="cd-face"
        viewBox={`0 0 ${SIZE} ${SIZE}`}
        width={SIZE}
        height={SIZE}
        onPointerDown={onDown}
        onPointerMove={onMove}
        onPointerUp={onUp}
        onPointerLeave={onUp}
        role="application"
        aria-label={mode === "h" ? "Hour dial" : mode === "m" ? "Minute dial" : "Second dial"}
      >
        <circle cx={C} cy={C} r={C - 2} className="cd-bg" />
        {hand && (
          <>
            <line x1={C} y1={C} x2={hand.x} y2={hand.y} className="cd-hand" />
            <circle cx={hand.x} cy={hand.y} r={17} className="cd-knob" />
          </>
        )}
        <circle cx={C} cy={C} r={4} className="cd-pin" />
        {labels.map((l) => (
          <text
            key={l.v}
            x={l.p.x}
            y={l.p.y}
            dy="0.35em"
            textAnchor="middle"
            className={`cd-num${l.small ? " cd-num-inner" : ""}${!l.ok ? " cd-num-off" : ""}${selected === l.v ? " cd-num-on" : ""}`}
          >
            {l.text}
          </text>
        ))}
        {mode !== "h" && selected != null && selected % 5 !== 0 && hand && (
          <text x={hand.x} y={hand.y} dy="0.35em" textAnchor="middle" className="cd-num cd-num-on">{pad(selected)}</text>
        )}
      </svg>
      <div className="cd-actions">
        {onNow ? <button type="button" className="cd-btn" onClick={onNow}>Now</button> : <span />}
        <button type="button" className="cd-btn cd-btn-primary" onClick={onDone}>Done</button>
      </div>
    </div>
  );
}
