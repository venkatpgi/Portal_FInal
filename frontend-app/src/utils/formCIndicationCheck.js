// Form C vs Form B 18. Indication for delivery (gap list 2026-12-11, B6).
// Form B lists pPROM / preterm labour / antepartum haemorrhage / placenta
// previa / PIH / pre-eclampsia as a reason
// for delivery, but Form C answers that item No: a note under the item, Save
// asks once, and a data query (FORMC_INDICATION_CONFLICT) follows if saved.
// "Not known" is not a conflict. Same rules: backend formc_indication_check.py
// and the app's lib/utils/form_c_indication_check.dart.

// User 2026-12-18: also placenta previa (26), PIH and pre-eclampsia (21).
const HDP_TYPE_LABEL = { "Gest HTN": "Gestational hypertension", PE: "Pre-eclampsia", "Severe PE": "Severe pre-eclampsia" };
const isNo = (item) => (c) => (c?.[item.field] === "No" ? `${item.item} is No` : null);

export const INDICATION_ITEMS = [
  { field: "pprom", item: "30. Preterm premature rupture of membranes (pPROM)", what: "pPROM", re: /pprom/i },
  { field: "preterm_labor", item: "31. Preterm labour", what: "preterm labour", re: /\bPTL\b|preterm labou?r/i },
  { field: "aph", item: "28. Antepartum haemorrhage (APH)", what: "antepartum haemorrhage (APH)", re: /\bAPH\b|antepartum ha?emorrhage/i },
  { field: "placental_abnormality", item: "26. Placental abnormality", what: "placenta previa", re: /placenta pr(a)?evia/i,
    // 26 (a) another type is a conflict too, unless 28 (a) APH type is Previa
    also: (c) => (c?.placental_abnormality === "Yes" && ["Accreta", "Others", "Other"].includes(c?.placental_type)
      && c?.aph_type !== "Previa" ? `26 (a) Type is ${c.placental_type === "Other" ? "Others" : c.placental_type}` : null) },
  { field: "hdp", item: "21. Hypertensive disorders of pregnancy", what: "pregnancy-induced hypertension (PIH)",
    re: /\bPIH\b|pregnancy.induced hypertension/i },
  { field: "hdp", item: "21. Hypertensive disorders of pregnancy", what: "pre-eclampsia / imminent eclampsia",
    re: /\bPE\b|pre-?eclampsia|eclampsia/i,
    also: (c) => (c?.hdp === "Yes" && c?.hdp_type === "Gest HTN"
      ? `21 (a) Type is ${HDP_TYPE_LABEL["Gest HTN"]}` : null) },
];

const asList = (raw) => (Array.isArray(raw) ? raw : String(raw || "").split(","))
  .map((v) => String(v).trim()).filter(Boolean);

/** Form B indication (array or comma-separated string) lists this item. */
export const indicationLists = (raw, item) => asList(raw).some((v) => item.re.test(v));

/** [{field, text}] for each item Form B lists but Form C answers No (or, for
 *  placenta previa and pre-eclampsia, gives another type). */
export function indicationConflicts(formBIndication, formC) {
  return INDICATION_ITEMS
    .filter((it) => indicationLists(formBIndication, it))
    .map((it) => ({ it, why: isNo(it)(formC) || it.also?.(formC) || null }))
    .filter((x) => x.why)
    .map(({ it, why }) => ({
      field: it.field,
      text: `Form B (18. Indication for delivery) lists ${it.what}, but ${why}.`,
    }));
}
