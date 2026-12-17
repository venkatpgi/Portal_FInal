"""Form H discharge weight vs the last DMS weight (PI 2026-12-17).

Same rule as frontend-app/src/utils/dischargeWeightCheck.js; keep in step.

  * Baby did not die (discharged, back referred, transferred, LAMA): the
    discharge weight should be close to the last DMS weight on or before the
    discharge date. More than 5% either way: message on the form and a
    DISCHARGE_WEIGHT_VS_DMS data query. The save is never refused.
  * Baby died: any weight from 300 g is accepted, also below birth weight, and
    the "low (expected 1000-4000 g)" query is not raised. Only a difference of
    more than 20% from the last DMS weight is queried (a typing slip).
  * The last DMS weight more than 3 days before the discharge / death date is
    not compared (a growing preterm can gain about 2% a day): the form says so,
    no query.
"""
from datetime import date
from typing import Optional

ALIVE_PCT = 5
DEATH_PCT = 20
MAX_GAP_DAYS = 3


def _d(v) -> Optional[date]:
    if v is None or v == "":
        return None
    if isinstance(v, date):
        return v
    try:
        return date.fromisoformat(str(v)[:10])
    except ValueError:
        return None


def compare(outcome, weight_g, discharge_date, dms_kg, dms_date) -> Optional[dict]:
    """None when nothing to say. Otherwise {"level": "flag" | "note", "message", ...}:
    flag = query; note = shown on the form only."""
    try:
        w = float(weight_g)
    except (TypeError, ValueError):
        return None
    if w <= 0:
        return None   # 0 / blank: the range rule (300-8000 g) deals with it
    died = (outcome or "").strip() == "Died"
    dd, md = _d(discharge_date), _d(dms_date)
    if not dd:
        return None
    when = "the date of death" if died else "the discharge date"
    if dms_kg in (None, "") or not md or md > dd:
        return None if died else {"level": "note", "message": f"No DMS weight on or before {when} to compare with."}
    dms_g = round(float(dms_kg) * 1000)
    if dms_g <= 0:
        return None
    gap = (dd - md).days
    if gap > MAX_GAP_DAYS:
        return None if died else {
            "level": "note", "gap_days": gap, "dms_g": dms_g, "dms_date": md.isoformat(),
            "message": f"Last DMS weight ({dms_g} g on {md:%d/%m/%Y}) is {gap} days before {when}: not compared."}
    dev = (w - dms_g) / dms_g * 100
    limit = DEATH_PCT if died else ALIVE_PCT
    if abs(dev) <= limit:
        return None
    return {"level": "flag", "dev_pct": round(dev, 1), "dms_g": dms_g, "dms_date": md.isoformat(), "gap_days": gap,
            "limit_pct": limit,
            "message": (f"Discharge weight {w:g} g is {abs(dev):.1f}% {'above' if dev > 0 else 'below'} the last DMS "
                        f"weight ({dms_g} g on {md:%d/%m/%Y}); expected within {limit}%"
                        f"{' for a baby who died' if died else ''}. Check both records; a data query will ask the "
                        "site to confirm.")}
