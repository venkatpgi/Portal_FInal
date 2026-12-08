"""Baby UID and Enrollment ID duplicate detection (Form B)."""

from __future__ import annotations

import re

from sqlalchemy.orm import Session

from models import BirthResuscitation

ENROLLMENT_ID_PATTERN = re.compile(r"^\d{2}-[A-D]-\d{3}$", re.IGNORECASE)
# Enrollment serials 900+ are test babies (01-D-901), outside the sequence.
TEST_SERIAL_FROM = 900


def site_prefix_from_screening_id(screening_id: str | None) -> str | None:
    if not screening_id:
        return None
    s = screening_id.strip()
    if "-" not in s:
        return None
    return s.split("-", 1)[0]


def find_baby_uid_conflict(
    db: Session,
    baby_uid: str | None,
    screening_id: str | None,
    enrollment_id: str | None = None,
) -> BirthResuscitation | None:
    """Another birth_resuscitation row at this site with the same baby_uid."""
    uid = (baby_uid or "").strip()
    if not uid:
        return None
    prefix = site_prefix_from_screening_id(screening_id)
    if not prefix:
        return None

    current_sid = (screening_id or "").strip()
    current_eid = (enrollment_id or "").strip()

    rows = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.baby_uid == uid)
        .filter(BirthResuscitation.screening_id.like(f"{prefix}-%"))
        .all()
    )
    for row in rows:
        if current_eid and row.enrollment_id and row.enrollment_id == current_eid:
            continue
        if current_sid and row.screening_id == current_sid:
            continue
        return row
    return None


def find_enrollment_id_conflict(
    db: Session,
    enrollment_id: str | None,
    screening_id: str | None,
) -> BirthResuscitation | None:
    """Another patient's birth row already owns this enrollment_id."""
    eid = (enrollment_id or "").strip()
    if not eid or eid.upper().startswith("NR-") or not ENROLLMENT_ID_PATTERN.match(eid):
        return None
    existing = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id.ilike(eid))
        .first()
    )
    if not existing:
        return None
    current_sid = (screening_id or "").strip()
    if current_sid and existing.screening_id == current_sid:
        return None
    return existing


def enrollment_id_conflict_message(
    enrollment_id: str,
    conflict: BirthResuscitation,
) -> str:
    sid = conflict.screening_id or "another patient"
    return (
        f"Enrollment ID '{enrollment_id}' is already used by screening {sid}. "
        "Please double-check — this may be a duplicate entry."
    )


def baby_uid_conflict_message(
    baby_uid: str,
    conflict: BirthResuscitation,
) -> str:
    sid = conflict.screening_id or "another patient"
    eid = conflict.enrollment_id
    if eid:
        return (
            f"Baby UID '{baby_uid}' is already used at this site for screening "
            f"{sid} (enrollment {eid}). Please verify this is not a duplicate entry."
        )
    return (
        f"Baby UID '{baby_uid}' is already used at this site for screening "
        f"{sid}. Please verify this is not a duplicate entry."
    )


SERIES_PATTERN = re.compile(r"^\d{2}-[A-D]-$")


def _series_last_serial(
    db: Session,
    series: str,
    screening_id: str | None,
    baby_number: int | None,
    own_eid: str | None = None,
) -> tuple[int, bool]:
    """Highest serial saved in this series by any other baby (900+ left out),
    and whether [own_eid] is already this baby's saved ID."""
    sid = (screening_id or "").strip()
    baby = baby_number or 1
    rows = (
        db.query(BirthResuscitation.enrollment_id,
                 BirthResuscitation.screening_id,
                 BirthResuscitation.baby_number)
        .filter(BirthResuscitation.enrollment_id.ilike(f"{series}%"))
        .all()
    )
    last = 0
    for row_eid, row_sid, row_baby in rows:
        row_eid = (row_eid or "").strip().upper()
        if not ENROLLMENT_ID_PATTERN.match(row_eid):
            continue
        if sid and row_sid == sid and (row_baby or 1) == baby:
            if own_eid and row_eid == own_eid:
                return last, True
            continue
        row_serial = int(row_eid[5:])
        if row_serial < TEST_SERIAL_FROM:
            last = max(last, row_serial)
    return last, False


def next_enrollment_for_series(
    db: Session,
    series: str | None,
    screening_id: str | None,
    baby_number: int | None = None,
) -> dict:
    """Next Enrollment ID for a blender series ("01-D-"), shown while the nurse
    is still typing the number (PI 2026-12-08)."""
    ser = (series or "").strip().upper()
    if not ser.endswith("-"):
        ser += "-"
    if not SERIES_PATTERN.match(ser):
        return {}
    last, _ = _series_last_serial(db, ser, screening_id, baby_number)
    return {
        "series": ser,
        "last": f"{ser}{last:03d}" if last else None,
        "expected": f"{ser}{last + 1:03d}",
    }


def enrollment_sequence_check(
    db: Session,
    enrollment_id: str | None,
    screening_id: str | None,
    baby_number: int | None = None,
) -> dict:
    """Is this Enrollment ID the next one for its blender series (PI 2026-12-08)?

    A series is the site code plus the blender letter ("01-D-"). The last one
    used is the highest serial already saved in that series by any other baby:
    this baby's own row (same screening and baby number) does not count, so an
    ID already saved for this baby never asks again, and a twin counts. A
    number that is not the last + 1 is only flagged for the nurse to check:
    the blender shows the real number and gaps can be genuine.

    Serials 900 and up are test babies (01-D-901): they are never asked about
    and do not count as the last one used (PI 2026-12-08).
    """
    eid = (enrollment_id or "").strip().upper()
    if not ENROLLMENT_ID_PATTERN.match(eid):
        return {"out_of_sequence": False}
    series = eid[:5]  # "01-D-"
    serial = int(eid[5:])
    if serial >= TEST_SERIAL_FROM:
        return {"out_of_sequence": False}
    last, own = _series_last_serial(db, series, screening_id, baby_number, eid)
    if own:
        return {"out_of_sequence": False}  # already this baby's

    expected = last + 1
    if serial == expected:
        return {"out_of_sequence": False}
    letter = eid[3]
    expected_id = f"{series}{expected:03d}"
    if last:
        msg = (
            f"{eid} is not next in sequence for blender {letter}: the last one "
            f"used is {series}{last:03d}, so the next should be {expected_id}. "
            "Please check the number shown by the blender."
        )
    else:
        msg = (
            f"{eid} is not next in sequence for blender {letter}: no baby has "
            f"a {series} number yet, so the first should be {expected_id}. "
            "Please check the number shown by the blender."
        )
    return {
        "out_of_sequence": True,
        "expected": expected_id,
        "last": f"{series}{last:03d}" if last else None,
        "sequence_message": msg,
    }
