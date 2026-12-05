"""Form H answers the nurse saved that still disagree with a helper or Form F / G.

One data query per field. It closes by itself when the saved answer and the
source say the same thing again. Day counts are left out: they move every day.
"""
from __future__ import annotations

import json
import logging
from datetime import date, datetime

logger = logging.getLogger(__name__)

# Same fields the Form H comparison card reviews. Day counts are not here.
FIELDS = [
    (["ivh_present", "ivh_side", "ivh_grade_right", "ivh_grade_left", "vp_shunt", "pvhi", "phh",
      "pvl_present", "pvl_side", "pvl_grade_right", "pvl_grade_left", "ventriculomegaly_present"],
     "Form F"),
    (["ventriculomegaly_present", "seizures"], "Helper 2"),
    (["nasal_cannula", "cpap", "nippv", "hfnc", "invasive_ventilation", "postnatal_steroids",
      "pulmonary_hemorrhage", "pneumothorax", "chest_drain", "pulmonary_hypertension",
      "extubation_failure", "apnea", "caffeine_used"], "Helper 2"),
    (["feed_intolerance", "nec", "pn", "probiotic"], "Helper 3"),
    (["hypoglycemia_rx", "hyperglycemia", "hyperglycemia_rx", "metabolic_acidosis",
      "hyponatremia", "hypernatremia", "hypokalemia", "hyperkalemia",
      "hypocalcemia", "hypercalcemia", "osteopenia"], "Helper 4"),
    # Combined pda_courses / pda_cumulative_dose are legacy columns with no
    # Form H question any more (per-agent fields replaced them), so a query
    # on them could not be fixed in Form H (PI 2026-12-05).
    (["pda_medical_rx", "pda_indo", "pda_ibu", "pda_pcm",
      "pda_indo_courses", "pda_indo_cumulative_dose", "pda_ibu_courses", "pda_ibu_cumulative_dose",
      "pda_pcm_courses", "pda_pcm_cumulative_dose",
      "shock", "fluid_bolus", "inotropes",
      "inotrope_dopa", "inotrope_dobu", "inotrope_adr", "inotrope_nadr", "inotrope_milri", "inotrope_vaso",
      "sbp", "dbp", "map"], "Helper 2"),
    (["jaundice_intervention", "phototherapy", "dvet", "prbc", "platelets", "ffp_cryo"], "Helper 3"),
    (["aki", "aki_stage1", "aki_stage2", "aki_stage3", "aki_dialysis"], "Helper 4"),
    (["hypothermia", "hyperthermia", "rop_screened", "rop", "rop_side",
      "rop_stage_right", "rop_zone_right", "rop_plus_right", "rop_arop_right", "rop_treatment_right",
      "rop_stage_left", "rop_zone_left", "rop_plus_left", "rop_arop_left", "rop_treatment_left"], "Helper 4"),
    (["picc", "uvc", "uac", "peripheral_venous", "peripheral_arterial", "extravasation"], "Helper 4"),
]

LABELS = {
    "ivh_present": "IVH", "ivh_side": "IVH Side", "ivh_grade_right": "IVH Grade (Right)",
    "ivh_grade_left": "IVH Grade (Left)", "vp_shunt": "VP Shunt", "pvhi": "PVHI", "phh": "PHH",
    "pvl_present": "cPVL", "pvl_side": "cPVL Side", "pvl_grade_right": "cPVL Grade (Right)",
    "pvl_grade_left": "cPVL Grade (Left)", "ventriculomegaly_present": "Ventriculomegaly",
    "seizures": "Seizures", "nasal_cannula": "Nasal Cannula", "cpap": "CPAP", "nippv": "NIPPV",
    "hfnc": "HFNC", "invasive_ventilation": "Invasive Ventilation",
    "postnatal_steroids": "Postnatal Steroids", "pulmonary_hemorrhage": "Pulmonary Hemorrhage",
    "pneumothorax": "Pneumothorax", "chest_drain": "Chest Drain",
    "pulmonary_hypertension": "Pulmonary Hypertension", "extubation_failure": "Extubation Failure",
    "apnea": "Apnea", "caffeine_used": "Caffeine", "feed_intolerance": "Feed Intolerance",
    "nec": "NEC", "pn": "PN", "probiotic": "Probiotic", "cholestasis": "Cholestasis",
    "hypoglycemia_rx": "Hypoglycemia Rx", "hyperglycemia": "Hyperglycemia",
    "hyperglycemia_rx": "Hyperglycemia Rx", "metabolic_acidosis": "Metabolic Acidosis",
    "hyponatremia": "Hyponatremia", "hypernatremia": "Hypernatremia",
    "hypokalemia": "Hypokalemia", "hyperkalemia": "Hyperkalemia",
    "hypocalcemia": "Hypocalcemia", "hypercalcemia": "Hypercalcemia", "osteopenia": "Osteopenia",
    "pda_medical_rx": "PDA Medical Rx", "pda_indo": "PDA agent Indo", "pda_ibu": "PDA agent Ibu",
    "pda_pcm": "PDA agent PCM", "pda_courses": "PDA courses", "pda_cumulative_dose": "PDA cumulative dose",
    "pda_indo_courses": "Indomethacin courses", "pda_indo_cumulative_dose": "Indomethacin cumulative dose",
    "pda_ibu_courses": "Ibuprofen courses", "pda_ibu_cumulative_dose": "Ibuprofen cumulative dose",
    "pda_pcm_courses": "Paracetamol courses", "pda_pcm_cumulative_dose": "Paracetamol cumulative dose",
    "shock": "Shock", "fluid_bolus": "Fluid Bolus", "inotropes": "Vasoactives",
    "inotrope_dopa": "Dopamine", "inotrope_dobu": "Dobutamine", "inotrope_adr": "Adrenaline",
    "inotrope_nadr": "Noradrenaline", "inotrope_milri": "Milrinone", "inotrope_vaso": "Vasopressin",
    "sbp": "SBP", "dbp": "DBP", "map": "MAP", "jaundice_intervention": "Jaundice",
    "phototherapy": "Phototherapy", "dvet": "Exchange Transfusion", "prbc": "PRBC Transfusion",
    "platelets": "Platelet Transfusion", "ffp_cryo": "FFP/Cryo Transfusion", "aki": "AKI",
    "aki_stage1": "AKI Stage 1", "aki_stage2": "AKI Stage 2", "aki_stage3": "AKI Stage 3",
    "aki_dialysis": "Dialysis/CRRT", "hypothermia": "Hypothermia", "hyperthermia": "Hyperthermia",
    "rop_screened": "ROP Screened", "rop": "ROP Diagnosed", "rop_side": "ROP Side",
    "rop_stage_right": "Right Eye Stage", "rop_zone_right": "Right Eye Zone",
    "rop_plus_right": "Right Eye Plus", "rop_arop_right": "Right Eye A-ROP",
    "rop_treatment_right": "Right Eye Treatment", "rop_stage_left": "Left Eye Stage",
    "rop_zone_left": "Left Eye Zone", "rop_plus_left": "Left Eye Plus",
    "rop_arop_left": "Left Eye A-ROP", "rop_treatment_left": "Left Eye Treatment",
    "picc": "PICC", "uvc": "UVC", "uac": "UAC", "peripheral_venous": "Peripheral venous line",
    "peripheral_arterial": "Peripheral arterial line", "extravasation": "Extravasation",
}

_MISSING = object()


def blank(value) -> bool:
    return value is None or (isinstance(value, str) and value.strip() == "")


def show(value) -> str:
    if value is True:
        return "Yes"
    if value is False:
        return "No"
    if isinstance(value, str):
        text = value.strip()
        low = text.lower()
        if low in ("yes", "true"):
            return "Yes"
        if low in ("no", "false"):
            return "No"
        return text
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    if isinstance(value, (date, datetime)):
        return value.isoformat()[:10]
    return str(value).strip()


def same(saved, source) -> bool:
    if blank(saved) or blank(source):
        return True
    left, right = show(saved), show(source)
    try:
        if float(left) == float(right):
            return True
    except ValueError:
        pass
    return left == right


def _saved(row, field):
    if isinstance(row, dict):
        return row.get(field, _MISSING)
    return getattr(row, field, _MISSING)


def _where(payload, field, fallback):
    evidence = (payload.get("evidence") or {}).get(field) or {}
    helper = evidence.get("helper")
    if (payload.get("sources") or {}).get(field) == "form_g":
        helper = helper or "Form G"
    helper = helper or fallback
    day = evidence.get("day")
    if day in (None, ""):
        return helper
    return f"{helper}, day {day}"


def _equal(a, b) -> bool:
    left, right = show(a), show(b)
    try:
        if float(left) == float(right):
            return True
    except ValueError:
        pass
    return left == right


def kept_answers(row) -> dict:
    """Form H answers the nurse chose to keep ("Keep" on the card), saved in
    neonatal_morbidities.source_kept as {field: {form_h, source}}."""
    raw = _saved(row, "source_kept")
    if raw is _MISSING or blank(raw):
        return {}
    if isinstance(raw, dict):
        return raw
    try:
        data = json.loads(raw)
    except (TypeError, ValueError):
        return {}
    return data if isinstance(data, dict) else {}


def is_kept(kept: dict, field, saved, source) -> bool:
    """True while both answers are still the ones the nurse saw when she
    pressed Keep. A change on either side raises the query again."""
    entry = kept.get(field)
    if not isinstance(entry, dict):
        return False
    return _equal(entry.get("form_h"), saved) and _equal(entry.get("source"), source)


def compare(enrollment_id, row, payloads):
    """payloads: (prefill dict, field names, fallback source name)."""
    grouped = {}
    kept = kept_answers(row)
    for payload, fields, fallback in payloads:
        if not payload or not payload.get("has_data"):
            continue
        for field in fields:
            saved = _saved(row, field)
            if saved is _MISSING or blank(saved):
                continue
            source = payload.get(field)
            if same(saved, source) or is_kept(kept, field, saved, source):
                continue
            grouped.setdefault(field, []).append({
                "name": _where(payload, field, fallback),
                "value": show(source),
            })
    out = []
    for field, sources in grouped.items():
        sources = sorted(sources, key=lambda s: (s["name"], s["value"]))
        label = LABELS.get(field, field)
        saved_show = show(_saved(row, field))
        said = ". ".join(f"{s['name']} says {s['value']}" for s in sources)
        out.append({
            "record_key": f"{enrollment_id}|{field}",
            "title": f"Form H {label} does not match the source",
            "detail": f"{enrollment_id}. Form H says {saved_show}. {said}.",
            "facts": {"field": field, "form_h": saved_show, "sources": sources},
        })
    return out


def _prefill_calls():
    from deps import ROLE_SUPERADMIN
    from models import User
    import main

    reader = User(username="data-checks", role=ROLE_SUPERADMIN, is_active=True)
    return reader, [
        (main.get_cranial_usg_prefill, FIELDS[0][0], FIELDS[0][1]),
        (main.get_neuro_prefill, FIELDS[1][0], FIELDS[1][1]),
        (main.get_resp_prefill, FIELDS[2][0], FIELDS[2][1]),
        (main.get_gi_prefill, FIELDS[3][0], FIELDS[3][1]),
        (main.get_metabolic_prefill, FIELDS[4][0], FIELDS[4][1]),
        (main.get_cv_prefill, FIELDS[5][0], FIELDS[5][1]),
        (main.get_heme_prefill, FIELDS[6][0], FIELDS[6][1]),
        (main.get_renal_prefill, FIELDS[7][0], FIELDS[7][1]),
        (main.get_rop_thermoreg_prefill, FIELDS[8][0], FIELDS[8][1]),
        (main.get_vascular_access_prefill, FIELDS[9][0], FIELDS[9][1]),
    ]


def _read_only_session():
    """A separate session whose transactions are READ ONLY in Postgres.

    The prefill endpoints overlay DMS values onto Helper day-log rows in
    memory (read-time overlay, docs ch03). Run inside the data-check session,
    which commits, those overlays were written into Helper 2 (2026-12-03,
    training: 43 rows changed by "system"). Here they can never be saved:
    every change is rolled back and Postgres refuses any write."""
    from sqlalchemy import event, text
    from db import SessionLocal

    session = SessionLocal()

    @event.listens_for(session, "after_begin")
    def _read_only(sess, transaction, connection):  # noqa: ARG001
        connection.execute(text("SET TRANSACTION READ ONLY"))

    return session


def findings(db, now, site_of):
    from data_checks import finding
    from models import NeonatalMorbidities

    latest = {}
    for row in db.query(NeonatalMorbidities).order_by(NeonatalMorbidities.id.asc()).all():
        if row.enrollment_id:
            latest[row.enrollment_id] = row
    if not latest:
        return []
    reader, calls = _prefill_calls()
    out = []
    scratch = _read_only_session()
    try:
        for eid, row in latest.items():
            payloads = []
            for fn, fields, fallback in calls:
                try:
                    data = fn(eid, db=scratch, current_user=reader)
                except Exception:
                    logger.exception("Form H source check failed for %s", eid)
                    continue
                finally:
                    scratch.rollback()   # drop the in-memory overlay
                if isinstance(data, dict):
                    payloads.append((data, fields, fallback))
            for item in compare(eid, row, payloads):
                out.append(finding(
                    site_of.get(eid), "enrollment", item["record_key"],
                    item["title"], item["detail"], item["facts"], now,
                ))
    finally:
        scratch.rollback()
        scratch.close()
    return out
