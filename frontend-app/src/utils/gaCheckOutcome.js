/** Gestation Log outcome — consent refused is never "Form A started". */

export function gaCheckFormAOutcome(e) {
  if (!e || e.found_iufd) return null;
  const consent = String(e.form_a_consent || "").trim();
  const sid = e.screening_id ? ` — ${e.screening_id}` : "";
  if (consent === "No") {
    return { label: `Consent refused${sid}`, tone: "refused" };
  }
  if (consent === "Not approached") {
    return { label: `Not approached for consent${sid}`, tone: "muted" };
  }
  if (consent === "Invalid") {
    return { label: `Form A consented; now invalid${sid}`, tone: "refused" };
  }
  if (consent === "Yes") {
    return { label: `Form A consented${sid}`, tone: "continued" };
  }
  if (e.continued_to_screening || e.has_form_a) {
    return { label: `Form A started${sid}`, tone: "continued" };
  }
  return null;
}

/** Short label for the large Form A link (without screening id suffix). */
export function gaCheckFormAShortLabel(e) {
  const out = gaCheckFormAOutcome(e);
  if (!out) return "Form A";
  return String(out.label).replace(/\s—\s.*$/, "").trim() || "Form A";
}

export function gaCheckHasFilledFormA(e) {
  if (!e || e.found_iufd) return false;
  const sid = String(e.screening_id || "").trim();
  return sid.length > 0 && (e.continued_to_screening || e.has_form_a);
}