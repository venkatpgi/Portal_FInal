"""Form C vs Form B 18. Indication for delivery (gap list 2026-12-11, B6).

Form B lists pPROM / preterm labour / antepartum haemorrhage / placenta previa /
PIH / pre-eclampsia as a reason for delivery, but Form C answers that item No. The form warns and Save asks once;
the data query FORMC_INDICATION_CONFLICT follows it up. "Not known" is not a
conflict. Same rules: web frontend-app/src/utils/formCIndicationCheck.js and
the app's lib/utils/form_c_indication_check.dart.
"""
import re

HDP_TYPE_LABEL = {"Gest HTN": "Gestational hypertension", "PE": "Pre-eclampsia", "Severe PE": "Severe pre-eclampsia"}


def _previa_type(get):
    """26 (a) another type than Previa, unless 28 (a) APH type is Previa."""
    t = get("placental_type")
    if get("placental_abnormality") == "Yes" and t in ("Accreta", "Others", "Other") and get("aph_type") not in ("Previa", "Vasa Previa"):
        return f"26 (a) Type is {'Others' if t == 'Other' else t}"
    return None


def _pe_type(get):
    if get("hdp") == "Yes" and get("hdp_type") == "Gest HTN":
        return f"21 (a) Type is {HDP_TYPE_LABEL['Gest HTN']}"
    return None


# (field, item, what, regex, extra check); user 2026-12-18 added 26 and 21.
ITEMS = [
    ("pprom", "30. Preterm premature rupture of membranes (pPROM)", "pPROM", re.compile(r"pprom", re.I), None),
    ("preterm_labor", "31. Preterm labour", "preterm labour", re.compile(r"\bPTL\b|preterm labou?r", re.I), None),
    ("aph", "28. Antepartum haemorrhage (APH)", "antepartum haemorrhage (APH)",
     re.compile(r"\bAPH\b|antepartum ha?emorrhage", re.I), None),
    ("placental_abnormality", "26. Placental abnormality", "placenta previa",
     re.compile(r"placenta pra?evia", re.I), _previa_type),
    ("hdp", "21. Hypertensive disorders of pregnancy", "pregnancy-induced hypertension (PIH)",
     re.compile(r"\bPIH\b|pregnancy.induced hypertension", re.I), None),
    ("hdp", "21. Hypertensive disorders of pregnancy", "pre-eclampsia / imminent eclampsia",
     re.compile(r"\bPE\b|pre-?eclampsia|eclampsia", re.I), _pe_type),
]


def _as_list(raw):
    items = raw if isinstance(raw, (list, tuple)) else str(raw or "").split(",")
    return [str(v).strip() for v in items if str(v).strip()]


def conflicts(form_b_indication, form_c) -> list:
    """[(field, text)] for each item Form B lists but Form C answers No."""
    get = (lambda k: form_c.get(k)) if isinstance(form_c, dict) else (lambda k: getattr(form_c, k, None))
    listed = _as_list(form_b_indication)
    out = []
    for field, item, what, rx, extra in ITEMS:
        if not any(rx.search(v) for v in listed):
            continue
        why = f"{item} is No" if get(field) == "No" else (extra(get) if extra else None)
        if why:
            out.append((field, f"Form B (18. Indication for delivery) lists {what}, but {why}."))
    return out
