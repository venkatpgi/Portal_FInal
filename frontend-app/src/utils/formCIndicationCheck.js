// Form C vs Form B 18. Indication for delivery (gap list 2026-12-11, B6).
// Form B lists pPROM / preterm labour / antepartum haemorrhage as a reason
// for delivery, but Form C answers that item No: a note under the item, Save
// asks once, and a data query (FORMC_INDICATION_CONFLICT) follows if saved.
// "Not known" is not a conflict. Same rules: backend formc_indication_check.py
// and the app's lib/utils/form_c_indication_check.dart.

export const INDICATION_ITEMS = [
  { field: "pprom", item: "30. Preterm premature rupture of membranes (pPROM)", what: "pPROM", re: /pprom/i },
  { field: "preterm_labor", item: "31. Preterm labour", what: "preterm labour", re: /\bPTL\b|preterm labou?r/i },
  { field: "aph", item: "28. Antepartum haemorrhage (APH)", what: "antepartum haemorrhage (APH)", re: /\bAPH\b|antepartum ha?emorrhage/i },
];

const asList = (raw) => (Array.isArray(raw) ? raw : String(raw || "").split(","))
  .map((v) => String(v).trim()).filter(Boolean);

/** Form B indication (array or comma-separated string) lists this item. */
export const indicationLists = (raw, item) => asList(raw).some((v) => item.re.test(v));

/** [{field, text}] for each item Form B lists but Form C answers No. */
export function indicationConflicts(formBIndication, formC) {
  return INDICATION_ITEMS
    .filter((it) => indicationLists(formBIndication, it) && formC?.[it.field] === "No")
    .map((it) => ({
      field: it.field,
      text: `Form B (18. Indication for delivery) lists ${it.what}, but ${it.item} is No.`,
    }));
}
