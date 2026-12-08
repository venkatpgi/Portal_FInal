import React, { useState, useEffect, useLayoutEffect, useRef } from "react";
import { createPortal } from "react-dom";
import { Clock } from "lucide-react";
import ClockDial from "./ClockDial";

const HOUR_OPTIONS = Array.from({ length: 24 }, (_, i) => String(i).padStart(2, "0"));
const MIN_SEC_OPTIONS = Array.from({ length: 60 }, (_, i) => String(i).padStart(2, "0"));

function TimeColumn({ part, label, options, current, onPick }) {
  return (
    <div className="mt-popover-col">
      <div className="mt-popover-label">{label}</div>
      <div
        className="mt-popover-list"
        onWheel={e => e.stopPropagation()}
      >
        {options.map(v => (
          <div
            key={v}
            className={`mt-popover-item${current === v ? " mt-popover-item-active" : ""}`}
            onClick={() => onPick(part, v)}
          >
            {v}
          </div>
        ))}
      </div>
    </div>
  );
}

/**
 * Typed time → "HH:MM[:SS]" as the person types (PI 2026-12-08: type or use
 * the clock). Digits fill two per part; a ":" after one digit pads it ("9:" →
 * "09:"). Returns the shown text and the parts once every part has 2 digits.
 */
export function formatTypedTime(raw, nParts) {
  const parts = [""];
  for (const ch of String(raw)) {
    const cur = parts.length - 1;
    if (/\d/.test(ch)) {
      if (parts[cur].length === 2) {
        if (parts.length >= nParts) continue;
        parts.push(ch);
      } else {
        parts[cur] += ch;
      }
    } else if (ch === ":" || ch === "." || ch === " ") {
      if (parts[cur].length === 0) continue;
      if (parts[cur].length === 1) parts[cur] = `0${parts[cur]}`;
      if (parts.length < nParts) parts.push("");
    }
  }
  const text = parts.join(":");
  const complete = parts.length === nParts && parts.every(p => p.length === 2);
  return { text, parts: complete ? parts.map(Number) : null };
}

/**
 * Finishing a typed time (Enter / leaving the box): a one-digit last part gets
 * a leading 0 and missing seconds are 00, so "9:52:7" → 09:52:07 and
 * "0952" → 09:52:00 in an HH:MM:SS box. Returns the parts, or null.
 */
export function finishTypedTime(raw, nParts, secondsOptional) {
  const { text, parts } = formatTypedTime(raw, nParts);
  if (parts) return parts;
  const segs = text.split(":").filter(x => x !== "");
  if (segs.length === 0) return null;
  const last = segs.length - 1;
  if (segs[last].length === 1) segs[last] = `0${segs[last]}`;
  if (secondsOptional && segs.length === nParts - 1) segs.push("00");
  if (segs.length !== nParts || segs.some(x => x.length !== 2)) return null;
  return segs.map(Number);
}

/**
 * 24-hour clock picker. No AM/PM.
 * format "hms" → HH:MM:SS (hours 0–23)
 * format "hm"  → HH:MM
 * format "ms"  → MM:SS
 * Popover is portaled to document.body so card overflow cannot clip it.
 */
export default function ModernTimeInput({
  hour,
  minute,
  second,
  onChange,
  disabled = false,
  withSeconds = true,
  format,
  placeholder,
  hasError = false,
  maxHour = 23,
  maxMinute = 59,
  maxSecond = 59,
  // "clock" = clock face (PI 2026-12-08: Time of Birth, cord clamp, MM:SS);
  // default "columns" keeps the scroll lists.
  variant = "columns",
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState(null);
  // Text while the person is typing in the box (null = show the value).
  const [typed, setTyped] = useState(null);
  const [typedBad, setTypedBad] = useState(false);
  const wrapRef = useRef(null);
  const popoverRef = useRef(null);
  const mode = format || (withSeconds ? "hms" : "hm");
  const showHours = mode !== "ms";
  const showSeconds = mode !== "hm";
  const useDial = variant === "clock";
  const dialMinSec = useDial && !showHours;

  const h = hour === "" || hour === undefined || hour === null ? "" : String(hour).padStart(2, "0");
  const m = minute === "" || minute === undefined || minute === null ? "" : String(minute).padStart(2, "0");
  const s = second === "" || second === undefined || second === null ? "" : String(second).padStart(2, "0");

  let display = "";
  if (mode === "ms") display = (m || s) ? `${m || "00"}:${s || "00"}` : "";
  else if (mode === "hm") display = (h || m) ? `${h || "00"}:${m || "00"}` : "";
  else display = (h || m || s) ? `${h || "00"}:${m || "00"}:${s || "00"}` : "";

  const ph = placeholder || (mode === "ms" ? "MM:SS" : mode === "hm" ? "HH:MM" : "HH:MM:SS");

  const calcCoords = () => {
    const el = wrapRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    const popH = useDial ? (dialMinSec ? 350 : 380) : 210;
    const spaceBelow = window.innerHeight - rect.bottom;
    const placeAbove = spaceBelow < popH && rect.top > spaceBelow;
    const minW = useDial ? 268 : showHours && showSeconds ? 150 : 108;
    let top = placeAbove ? rect.top - 6 : rect.bottom + 6;
    // The dial is tall: when neither side has room, slide it up or down so
    // Now / Done stay on screen (it may then cover the field itself).
    if (useDial) {
      top = placeAbove
        ? Math.min(Math.max(top, popH + 8), window.innerHeight - 8)
        : Math.max(8, Math.min(top, window.innerHeight - popH - 8));
    }
    return {
      top,
      left: Math.min(Math.max(8, rect.left), window.innerWidth - minW - 8),
      width: useDial ? minW : Math.max(rect.width, minW),
      placeAbove,
    };
  };

  const toggleOpen = () => {
    if (disabled) return;
    if (open) {
      setOpen(false);
      setCoords(null);
      return;
    }
    setCoords(calcCoords());
    setOpen(true);
  };

  useLayoutEffect(() => {
    if (!open) return undefined;
    const onReposition = e => {
      if (popoverRef.current && e.target && popoverRef.current.contains(e.target)) return;
      setCoords(calcCoords());
    };
    window.addEventListener("scroll", onReposition, true);
    window.addEventListener("resize", onReposition);
    return () => {
      window.removeEventListener("scroll", onReposition, true);
      window.removeEventListener("resize", onReposition);
    };
  }, [open, mode]);

  useEffect(() => {
    if (!open || !popoverRef.current) return;
    popoverRef.current.querySelectorAll(".mt-popover-item-active").forEach(node => {
      node.scrollIntoView({ block: "center" });
    });
  }, [open]);

  useEffect(() => {
    if (!open) return undefined;
    const onClickOutside = e => {
      const inTrigger = wrapRef.current && wrapRef.current.contains(e.target);
      const inPopover = popoverRef.current && popoverRef.current.contains(e.target);
      if (!inTrigger && !inPopover) {
        setOpen(false);
        setCoords(null);
      }
    };
    document.addEventListener("mousedown", onClickOutside);
    return () => document.removeEventListener("mousedown", onClickOutside);
  }, [open]);

  const pick = (part, val) => {
    let nextH = hour === "" || hour == null ? 0 : Number(hour);
    let nextM = minute === "" || minute == null ? 0 : Number(minute);
    let nextS = second === "" || second == null ? 0 : Number(second);
    if (part === "h") nextH = Number(val);
    else if (part === "m") nextM = Number(val);
    else nextS = Number(val);
    if (nextH > maxHour) return;
    if (nextH === maxHour && nextM > maxMinute) {
      if (part === "h") { nextM = maxMinute; nextS = Math.min(nextS, maxSecond); }
      else return;
    }
    if (nextH === maxHour && nextM === maxMinute && nextS > maxSecond) {
      if (part === "h" || part === "m") nextS = maxSecond;
      else return;
    }
    onChange(showHours ? nextH : 0, nextM, showSeconds ? nextS : 0);
  };

  const hourOptions = HOUR_OPTIONS.filter((v) => Number(v) <= maxHour);
  const curH = hour === "" || hour == null ? 0 : Number(hour);
  const curM = minute === "" || minute == null ? 0 : Number(minute);
  const minuteOptions = MIN_SEC_OPTIONS.filter((v) => {
    if (curH < maxHour) return true;
    return Number(v) <= maxMinute;
  });
  const secondOptions = MIN_SEC_OPTIONS.filter((v) => {
    if (curH < maxHour) return true;
    if (curH === maxHour && curM < maxMinute) return true;
    return Number(v) <= maxSecond;
  });

  const nParts = mode === "hms" ? 3 : 2;
  const onType = raw => {
    const { text, parts } = formatTypedTime(raw, nParts);
    setTyped(text);
    if (!parts) { setTypedBad(false); return; }
    commitTyped(parts);
  };
  // Enter / leaving the box with a short entry: finish it if it makes a time.
  const finishTyped = () => {
    if (typed == null || typed === display) return;
    const parts = finishTypedTime(typed, nParts, mode === "hms");
    if (parts) commitTyped(parts);
  };
  const commitTyped = parts => {
    let nh = 0, nm, ns = 0;
    if (mode === "hms") [nh, nm, ns] = parts;
    else if (mode === "hm") [nh, nm] = parts;
    else [nm, ns] = parts;
    const bad = nh > 23 || nm > 59 || ns > 59;
    setTypedBad(bad);
    if (bad) return;
    // Past the latest allowed time: the latest allowed time (the form says why).
    if (showHours && (nh > maxHour || (nh === maxHour && (nm > maxMinute || (nm === maxMinute && ns > maxSecond))))) {
      nh = maxHour; nm = maxMinute; ns = maxSecond;
    }
    onChange(showHours ? nh : 0, nm, showSeconds ? ns : 0);
  };

  const popover = open && !disabled && coords && createPortal(
    <div
      ref={popoverRef}
      className="mt-popover mt-popover-portal"
      onWheel={e => e.stopPropagation()}
      style={{
        position: "fixed",
        top: coords.placeAbove ? undefined : coords.top,
        bottom: coords.placeAbove ? window.innerHeight - coords.top : undefined,
        left: coords.left,
        minWidth: coords.width,
        width: useDial ? coords.width : undefined,
        zIndex: 10050,
      }}
    >
      {useDial ? (
        <ClockDial
          hour={hour}
          minute={minute}
          second={second}
          showSeconds={showSeconds}
          minSec={dialMinSec}
          maxHour={maxHour}
          maxMinute={maxMinute}
          maxSecond={maxSecond}
          onPick={pick}
          onNow={dialMinSec ? undefined : () => {
            const now = new Date();
            let nh = now.getHours(), nm = now.getMinutes(), ns = showSeconds ? now.getSeconds() : 0;
            if (nh > maxHour || (nh === maxHour && (nm > maxMinute || (nm === maxMinute && ns > maxSecond)))) {
              nh = maxHour; nm = maxMinute; ns = showSeconds ? maxSecond : 0;
            }
            onChange(nh, nm, ns);
          }}
          onDone={() => { setOpen(false); setCoords(null); }}
        />
      ) : (
        <>
          {showHours && (
            <TimeColumn part="h" label="HH (24h)" options={hourOptions} current={h} onPick={pick} />
          )}
          <TimeColumn part="m" label="MM" options={minuteOptions} current={m} onPick={pick} />
          {showSeconds && (
            <TimeColumn part="s" label="SS" options={secondOptions} current={s} onPick={pick} />
          )}
        </>
      )}
    </div>,
    document.body
  );

  return (
    <div className="mt-wrap" ref={wrapRef}>
      <div className={`mt-display${disabled ? " mt-disabled" : ""}${hasError || typedBad ? " mt-error" : ""}`}>
        <input
          className="mt-display-input"
          type="text"
          inputMode="numeric"
          autoComplete="off"
          placeholder={ph}
          aria-label={`Type the time (${ph})`}
          value={typed ?? display}
          disabled={disabled}
          onFocus={e => { setTyped(display); e.target.select(); }}
          onChange={e => onType(e.target.value)}
          onBlur={() => { finishTyped(); setTyped(null); setTypedBad(false); }}
          onKeyDown={e => {
            if (e.key === "Enter") { e.preventDefault(); e.currentTarget.blur(); }
            if (e.key === "Escape" && open) { setOpen(false); setCoords(null); }
          }}
        />
        <button
          type="button"
          className="mt-clock-toggle"
          aria-label="Open the clock"
          title="Pick on the clock"
          disabled={disabled}
          onClick={toggleOpen}
        >
          <Clock size={16} className="mt-clock-btn" />
        </button>
      </div>
      {typedBad && <div className="mt-typed-bad">Not a valid time ({ph})</div>}
      {popover}
    </div>
  );
}
