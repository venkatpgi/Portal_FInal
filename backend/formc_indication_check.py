"""Form C vs Form B 18. Indication for delivery (gap list 2026-12-11, B6).

Form B lists pPROM / preterm labour / antepartum haemorrhage as a reason for
delivery, but Form C answers that item No. The form warns and Save asks once;
the data query FORMC_INDICATION_CONFLICT follows it up. "Not known" is not a
conflict. Same rules: web frontend-app/src/utils/formCIndicationCheck.js and
the app's lib/utils/form_c_indication_check.dart.
"""
import re

ITEMS = [
    ("pprom", "30. Preterm premature rupture of membranes (pPROM)", "pPROM", re.compile(r"pprom", re.I)),
    ("preterm_labor", "31. Preterm labour", "preterm labour", re.compile(r"\bPTL\b|preterm labou?r", re.I)),
    ("aph", "28. Antepartum haemorrhage (APH)", "antepartum haemorrhage (APH)",
     re.compile(r"\bAPH\b|antepartum ha?emorrhage", re.I)),
]


def _as_list(raw):
    items = raw if isinstance(raw, (list, tuple)) else str(raw or "").split(",")
    return [str(v).strip() for v in items if str(v).strip()]


def conflicts(form_b_indication, form_c) -> list:
    """[(field, text)] for each item Form B lists but Form C answers No."""
    get = (lambda k: form_c.get(k)) if isinstance(form_c, dict) else (lambda k: getattr(form_c, k, None))
    listed = _as_list(form_b_indication)
    return [(field, f"Form B (18. Indication for delivery) lists {what}, but {item} is No.")
            for field, item, what, rx in ITEMS
            if any(rx.search(v) for v in listed) and get(field) == "No"]
