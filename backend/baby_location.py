"""Where a baby still in hospital is now, for the Outcome column of the
Randomised list on View Entries (PI 2026-12-07: B/O Amisha and B/O Sarbjot
were in Nursery 5B but the list said "In NICU" for every baby).

Source, newest first:
  1. Helper 4 (4.6 Location) on the latest day that has one. A day can hold
     several areas ("NICU, Nursery" when the baby moved that day): the last
     one is where the baby went.
  2. Form E area of admission.
  3. Nothing recorded: "In NICU", as before.

Same generic areas and old labels as frontend-app/src/utils/helperLocation.js:
keep the two in step.
"""
from __future__ import annotations

LEGACY_AREA = {
    "Step-down/Nursery": "Nursery",
    "NURSERY": "Nursery",
    "KMC-N": "KMC nursery",
    "AMCC-1A (DR)": "DR",
    "AMCC-1A(DR)": "DR",
    "AMCC-1C (NURSERY)": "Transitional nursery",
    "AMCC-1C(NURSERY)": "Transitional nursery",
    "AMCC-4A (NICU)": "NICU",
    "AMCC-4A(NICU)": "NICU",
    "AMCC-5B (NNN)": "Nursery",
    "AMCC-5B(NNN)": "Nursery",
}

# Ward names by enrolment-ID site prefix (helperLocation.js SITE_WARDS).
SITE_WARDS = {
    "01": {
        "DR": "AMCC 1A",
        "NICU": "AMCC 4A / 4B",
        "Nursery": "AMCC 5A / 5B",
        "Transitional nursery": "AMCC 1C, LR nursery",
        "KMC nursery": "AMCC 5C",
    },
    "02": {   # GMCH Chandigarh, PI 2026-12-07
        "DR": "CLR",
        "NICU": "NICU",
        "Nursery": "ICN",
        "Transitional nursery": "Post natal ward",
    },
    "06": {   # AMC Dibrugarh, PI 2026-12-07 (CICU: not a newborn unit)
        "HDU": "HDU",
        "Transitional nursery": "Post natal ward",
        "Other ICU": "CICU",
    },
}


def _areas(raw) -> list[str]:
    out = []
    for part in str(raw or "").split(","):
        part = part.strip()
        if part:
            out.append(LEGACY_AREA.get(part, part))
    return out


def current_area(helper_days, admission_area=None) -> str | None:
    """helper_days: iterable of (nicu_day, location string). The area the baby
    is in now, or None when nothing is recorded."""
    latest = None
    for day, raw in helper_days or []:
        areas = _areas(raw)
        if areas and (latest is None or (day or 0) >= latest[0]):
            latest = (day or 0, areas[-1])
    if latest:
        return latest[1]
    areas = _areas(admission_area)
    return areas[-1] if areas else None


def location_label(enrollment_id: str, area: str | None) -> str:
    """"In Nursery (AMCC 5A / 5B)"; "In NICU" when nothing is recorded."""
    if not area:
        return "In NICU"
    if area.strip().lower() == "other":   # an older Helper 4 option
        return "In other area"
    prefix = str(enrollment_id or "")[:2]
    ward = SITE_WARDS.get(prefix, {}).get(area)
    if not ward or ward.strip().lower() == area.strip().lower():
        return f"In {area}"
    return f"In {area} ({ward})"
