"""Which NAESS term an AE-form row is, and whether a detected candidate is
already on the form (PI 2026-10-26).

The AE form's "No." is free text: staff type the term key, the CDISC / MedDRA
codes ("C154928 | 10082059"), "NA" or nothing, and the description in their
own words ("Patent  Ductus  Arteriosus ", "Apnea"). The scan's candidates use
the term key, so matching on key + start date (as the page did) added every
hand-typed AE again. Here a row is matched to a term by key, then code, then
name (ignoring case, spacing, a bracketed abbreviation and a leading
"Neonatal" / "Infantile").
"""
from __future__ import annotations

import re
from datetime import date

from ae_reference import AE_DEFINITIONS

_CODE_RE = re.compile(r"\b(?:C\d{5,}|\d{8})\b")

# Codes staff use on the AE form for terms whose definition text quotes none
# (seen on PGIMER forms, Oct 2026).
EXTRA_CODES = {
    "apnea": {"C154938", "10077322"},
    "feeding_intolerance": {"C154944", "10076042"},
}

# Same event if the start dates are this close (or either is missing).
SAME_EVENT_DAYS = 3


def _norm(s) -> str:
    return re.sub(r"[^a-z0-9]+", " ", str(s or "").lower()).strip()


def name_keys(text) -> set[str]:
    """Spellings a term name or a typed description may match on."""
    out = set()
    for part in re.split(r"\s*/\s*", str(text or "")):
        bare = re.sub(r"\([^)]*\)", " ", part)
        for v in (part, bare):
            n = _norm(v)
            if n:
                out.add(n)
                out.add(re.sub(r"^(neonatal|infantile) ", "", n))
        out.update(_norm(a) for a in re.findall(r"\(([^)]*)\)", part) if _norm(a))
    return out


_CODES = {slug: set(_CODE_RE.findall(d.get("definition") or "")) | EXTRA_CODES.get(slug, set())
          for slug, d in AE_DEFINITIONS.items()}
_NAMES: dict[str, str] = {}
for _slug, _d in AE_DEFINITIONS.items():
    for _k in name_keys(_d["name"]):
        _NAMES.setdefault(_k, _slug)


# INC Adverse Event scale (PORTAL_Trial_v2_AdvEvents.pdf): S.No and the
# "Definition C... | MedDRA" code of each term the scan detects. Read from the
# PDF 2026-12-04; blank code = the scale quotes none for that term.
SCALE = {
    "seizure_clinical": (1, "C154952 | 10028932"),
    "seizure_eeg": (2, "C154934 | 10082068"),
    "ivh": (3, "C154937 | 10022844"),
    "hie": (4, "C154945 | 10070512"),
    "pvl": (5, "C154923 | 10052594"),
    "ventriculomegaly_hydrocephalus": (8, ""),
    "meningitis": (9, ""),
    "hypotension": (13, "C154930 | 10049223"),
    "shock": (19, ""),
    "pda": (20, ""),
    "thromboembolism": (22, ""),
    "apnea": (23, "C154938 | 10077322"),
    "rds": (25, "C154950 | 10028974"),
    "pulmonary_hemorrhage": (26, "C154936 | 10082199"),
    "pphn": (27, "C154940 | 10082195"),
    "pneumothorax": (28, "C154920 | 10082056"),
    "bpd": (29, "C154919 | 10006475"),
    "vap": (30, ""),
    "nec": (35, "C154922 | 10052818"),
    "feeding_intolerance": (38, "C154944 | 10076042"),
    "cholestasis": (44, ""),
    "sepsis_culture_negative": (47, "C154928 | 10082059"),
    "sepsis_culture_positive": (48, "C154927 | 10082058"),
    "administration_site": (50, "C154947 | 10082193"),
    "bone_joint_infection": (52, ""),
    "coagulopathy": (53, "C154921 | 10009732"),
    "thrombocytopenia": (55, ""),
    "anemia": (57, ""),
    "hyperbilirubinemia": (59, ""),
    "hypernatremia": (60, ""),
    "hyperkalemia": (61, ""),
    "hyponatremia": (62, ""),
    "hypoglycemia": (63, ""),
    "hyperglycemia": (64, ""),
    "hypothermia": (65, ""),
    "hyperthermia": (66, ""),
    "rop": (67, "C154925 | 10038933"),
    "aki": (70, ""),
    "uti": (72, ""),
    "osteopenia": (75, ""),
    "extravasation_injury": (79, ""),
}
_BY_SNO = {sno: slug for slug, (sno, _code) in SCALE.items()}
for _slug, (_sno, _code) in SCALE.items():      # codes staff type match these terms too
    _CODES.setdefault(_slug, set()).update(_CODE_RE.findall(_code))


def definition_text(slug) -> str:
    """AE form "Definition number" for a term (PI 2026-12-04: both): the
    scale's S.No with its code, "35 (C154922 | 10052818)", or the S.No alone
    when the scale quotes no code, "62". The scan put the term key there
    before, which read as the AE name again."""
    sno, code = SCALE.get(slug, (None, ""))
    if sno is None:
        return ""
    return f"{sno} ({code})" if code else str(sno)


def term_of(e) -> str | None:
    """The NAESS term key of an AE row or candidate, or None."""
    no = str((e or {}).get("definition_no") or "").strip()
    if no in AE_DEFINITIONS:
        return no
    m = re.match(r"(\d{1,2})(?:\s*\(|\s*$)", no)   # "62" or "35 (C154922 | ...)"
    if m and int(m.group(1)) in _BY_SNO:
        return _BY_SNO[int(m.group(1))]
    codes = set(_CODE_RE.findall(no))
    if codes:
        for slug, known in _CODES.items():
            if codes & known:
                return slug
    for k in sorted(name_keys((e or {}).get("description")), key=len, reverse=True):
        if k in _NAMES:
            return _NAMES[k]
    return None


def _day(v) -> date | None:
    try:
        return date.fromisoformat(str(v)[:10]) if v else None
    except ValueError:
        return None


def duplicate_of(candidate: dict, rows: list) -> int | None:
    """1-based number of the AE-form row that already records this candidate:
    same term, and its start within SAME_EVENT_DAYS of the row's start..end
    (or a start date missing on either side). None if it is new."""
    term = term_of(candidate)
    if not term:
        return None
    c_start = _day(candidate.get("start_date"))
    for i, r in enumerate(rows or [], start=1):
        if not isinstance(r, dict) or term_of(r) != term:
            continue
        r_start = _day(r.get("start_date"))
        if c_start is None or r_start is None:
            return i
        r_end = _day(r.get("end_date")) or r_start
        if (r_start - c_start).days <= SAME_EVENT_DAYS and (c_start - r_end).days <= SAME_EVENT_DAYS:
            return i
    return None
