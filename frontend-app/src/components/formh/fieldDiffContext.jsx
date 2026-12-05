// "Answers differ" cards next to their own question (PI 2026-12-05).
// Form H provides renderCard(field) plus register/unregister; a question that
// shows a FieldDiffSlot claims its fields, so the tab's top list leaves them
// out. A question that is not on screen (closed card, hidden by an answer)
// claims nothing, and its card stays in the top list.
import React, { createContext, useContext, useEffect } from "react";

export const FieldDiffContext = createContext(null);

export function FieldDiffSlot({ names }) {
  const ctx = useContext(FieldDiffContext);
  const key = (names || []).filter(Boolean).join("|");
  const register = ctx?.register;
  const unregister = ctx?.unregister;
  useEffect(() => {
    if (!register || !key) return undefined;
    const list = key.split("|");
    register(list);
    return () => unregister(list);
  }, [register, unregister, key]);
  if (!ctx || !key) return null;
  const cards = key.split("|").map((n) => ctx.renderCard(n)).filter(Boolean);
  if (!cards.length) return null;
  return <div className="fh-source-list fh-source-list--inline">{cards}</div>;
}
