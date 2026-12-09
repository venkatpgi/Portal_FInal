"""Dry run log (PI 2026-12-09): replaces the sites' dry run Google Sheet.

Columns as on the sheet: S.No, UHID, gestation, date of enrollment, PORTAL
blender used, PORTAL pulse oximeter used, stopwatch timer used to record
timings, outcome, blender exit timing (from birth), remarks (problems in the
dry run).

Who sees what (enforced here, not only in the page):
  - Every site's staff: their own site's rows; they add, edit and delete them.
  - PGIMER (coordinating centre) Site PI and Site Scientist: every site's rows;
    they edit PGIMER's rows only.
  - Global PI (superadmin, also the PGIMER PI's login) and the Project
    Research Scientist III (Medical) (project_scientist / global_scientist):
    every site, and they choose the site when adding a row (PI 2026-12-09).
    Their dry run writes are let through in deps.OVERSIGHT_ALLOWED_WRITE_PATTERNS.
  - Technical support: every site, read only.
  - Everyone else: the site comes from their login; they never choose it.
  - UHID: the same per-site format as the hospital number on the forms
    (identity_rules.cr_error: 12 digits at PGIMER, serial/year at AMC,
    numbers only elsewhere). A stored UHID saved again unchanged is not
    re-checked.
  - UHID: shown to everyone who sees the row, except roles that never see
    identifiers (technical support). PGIMER's Site PI and Site Scientist see
    every site's UHID (PI 2026-12-09), beyond the usual own-site rule.

The dry run happens before a site goes live, so these writes are exempt from
the "site not enrolling yet" block (deps.WRITE_EXEMPT_PATH_PREFIXES): the log
must be on the one server PGIMER reads.

Every change is in the audit trail (audit_trail.py writes INSERT / UPDATE rows;
UHID is written as "[redacted]"). Delete is a soft delete (is_deleted).

GET    /dry-run-log/?site=     {"rows", "all_sites", "own_site", "can_edit_sites"}
POST   /dry-run-log/           add a row (own site; Global PI / Project Scientist name the site)
PUT    /dry-run-log/{id}       change a row
DELETE /dry-run-log/{id}       remove a row (soft delete)
"""
from __future__ import annotations

from datetime import date
from typing import Literal, Optional

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field, field_validator, model_validator
from sqlalchemy import func
from sqlalchemy.orm import Session

from audit_service import soft_delete_record, stamp_created, stamp_updated
from clinical_time import clinical_today
from db import get_db
from deps import (ROLE_SITE_PI, ROLE_SITE_SCIENTIST, get_current_user, is_global, is_oversight,
                  is_read_only, is_superadmin)
from identity_rules import cr_error
from models import DryRunLogEntry, User
from pii_service import can_view_pii_for_site

router = APIRouter(prefix="/dry-run-log", tags=["Dry run log"])

COORDINATING_SITE = "PGIMER"
ALL_SITE_SITE_ROLES = frozenset({ROLE_SITE_PI, ROLE_SITE_SCIENTIST})
SITES = ("PGIMER", "GMCH", "GMCH-A", "AMC", "AFMC", "IOG")
MAX_EXIT_SECONDS = 24 * 60 * 60 - 1   # under a day from birth

YesNo = Optional[Literal["Yes", "No"]]
OUTCOMES = ("Responded", "Exit")   # PI 2026-12-09
GA_MIN_WEEKS, GA_MAX_WEEKS = 25, 35   # 25 weeks 0 days to 35 weeks 0 days (PI 2026-12-09)
GA_RANGE_TEXT = "Gestation must be from 25 weeks 0 days to 35 weeks 0 days."


class DryRunLogIn(BaseModel):
    site_name: Optional[str] = None            # only the Global PI chooses; others get their own site
    uhid: str = Field(..., max_length=40)
    gestation_weeks: Optional[int] = None
    gestation_days: Optional[int] = None
    enrollment_date: date
    blender_used: YesNo = None
    pulse_oximeter_used: YesNo = None
    stopwatch_used: YesNo = None
    outcome: Optional[Literal["Responded", "Exit"]] = None
    blender_exit_seconds: Optional[int] = None
    remarks: Optional[str] = Field(None, max_length=2000)

    @field_validator("uhid")
    @classmethod
    def _uhid(cls, v: str) -> str:
        v = (v or "").strip()
        if not v:
            raise ValueError("Enter the UHID.")
        return v

    @field_validator("outcome", mode="before")
    @classmethod
    def _outcome(cls, v):
        return (v or "").strip() or None if isinstance(v, str) or v is None else v

    @field_validator("remarks")
    @classmethod
    def _text(cls, v):
        v = (v or "").strip()
        return v or None

    @field_validator("enrollment_date")
    @classmethod
    def _date(cls, v: date) -> date:
        if v > clinical_today():
            raise ValueError("The date of enrollment cannot be in the future.")
        return v

    @field_validator("blender_exit_seconds")
    @classmethod
    def _exit(cls, v):
        if v is not None and not 0 <= v <= MAX_EXIT_SECONDS:
            raise ValueError("The blender exit time must be between 0 and 1439 minutes 59 seconds from birth.")
        return v

    @model_validator(mode="after")
    def _gestation(self):
        w, d = self.gestation_weeks, self.gestation_days
        if w is None and d is None:
            return self
        if w is None:
            raise ValueError("Enter the gestation weeks as well as the days.")
        if not GA_MIN_WEEKS <= w <= GA_MAX_WEEKS:
            raise ValueError(GA_RANGE_TEXT)
        if d is None:
            self.gestation_days = 0
        elif not 0 <= d <= 6:
            raise ValueError(GA_RANGE_TEXT)
        if w == GA_MAX_WEEKS and self.gestation_days:
            raise ValueError(GA_RANGE_TEXT)
        return self


def sees_all_sites(user: User) -> bool:
    role = (user.role or "").lower()
    return is_global(user) or (role in ALL_SITE_SITE_ROLES and user.site_name == COORDINATING_SITE)


def chooses_site(user: User) -> bool:
    """Global PI and Project Scientist add rows for any site; others get their own."""
    return is_superadmin(user) or is_oversight(user)


def uhid_error(site: str | None, uhid: str | None) -> str | None:
    err = cr_error(site, uhid)
    return err.replace("CR number", "UHID") + "." if err else None


def _require_uhid(site, uhid, stored=None) -> None:
    if stored is not None and (uhid or "").strip() == (stored or "").strip():
        return
    err = uhid_error(site, uhid)
    if err:
        raise HTTPException(status_code=422, detail=err)


def can_edit_site(user: User, site: str | None) -> bool:
    if not site:
        return False
    if chooses_site(user):
        return True
    if is_read_only(user):
        return False
    return bool(user.site_name) and user.site_name == site


def _visible_sites(user: User) -> list[str] | None:
    """None = every site; otherwise the list the user may read."""
    if sees_all_sites(user):
        return None
    if not user.site_name:
        raise HTTPException(status_code=403, detail="The dry run log is for site staff.")
    return [user.site_name]


def can_see_uhid(user: User, site: str | None) -> bool:
    role = (user.role or "").lower()
    if role in ALL_SITE_SITE_ROLES and user.site_name == COORDINATING_SITE:
        return True   # PGIMER PI / Site Scientist: every site's UHID (PI 2026-12-09)
    return can_view_pii_for_site(user, site)


def _out(r: DryRunLogEntry, user: User) -> dict:
    shown = can_see_uhid(user, r.site_name)
    return {
        "id": r.id, "site_name": r.site_name, "serial_no": r.serial_no,
        "uhid": r.uhid if shown else None,
        "uhid_hidden": not shown,
        "gestation_weeks": r.gestation_weeks, "gestation_days": r.gestation_days,
        "enrollment_date": r.enrollment_date.isoformat() if r.enrollment_date else None,
        "blender_used": r.blender_used, "pulse_oximeter_used": r.pulse_oximeter_used,
        "stopwatch_used": r.stopwatch_used, "outcome": r.outcome,
        "blender_exit_seconds": r.blender_exit_seconds, "remarks": r.remarks,
        "created_by": r.created_by, "created_at": r.created_at.isoformat() if r.created_at else None,
        "updated_by": r.updated_by, "updated_at": r.updated_at.isoformat() if r.updated_at else None,
        "can_edit": can_edit_site(user, r.site_name),
    }


def _live(db: Session, entry_id: int, user: User) -> DryRunLogEntry:
    r = db.query(DryRunLogEntry).filter(DryRunLogEntry.id == entry_id,
                                        DryRunLogEntry.is_deleted.is_(False)).first()
    sites = _visible_sites(user)
    if not r or (sites is not None and r.site_name not in sites):
        raise HTTPException(status_code=404, detail="Dry run entry not found.")
    if not can_edit_site(user, r.site_name):
        raise HTTPException(status_code=403, detail=f"Only {r.site_name} staff can change {r.site_name}'s dry run entries.")
    return r


FIELDS = ("uhid", "gestation_weeks", "gestation_days", "enrollment_date", "blender_used",
          "pulse_oximeter_used", "stopwatch_used", "outcome", "blender_exit_seconds", "remarks")


@router.get("/")
def list_dry_run(site: str | None = None, db: Session = Depends(get_db),
                 current_user: User = Depends(get_current_user)):
    sites = _visible_sites(current_user)
    q = db.query(DryRunLogEntry).filter(DryRunLogEntry.is_deleted.is_(False))
    if sites is not None:
        q = q.filter(DryRunLogEntry.site_name.in_(sites))
    elif site:
        q = q.filter(DryRunLogEntry.site_name == site)
    rows = q.order_by(DryRunLogEntry.site_name, DryRunLogEntry.serial_no).all()
    all_sites = sites is None
    return {
        "rows": [_out(r, current_user) for r in rows],
        "all_sites": all_sites,
        "sites": list(SITES) if all_sites else sites,
        "own_site": current_user.site_name,
        "chooses_site": chooses_site(current_user),
        "can_edit_sites": [s for s in SITES if can_edit_site(current_user, s)],
    }


@router.post("/")
def add_dry_run(data: DryRunLogIn, db: Session = Depends(get_db),
                current_user: User = Depends(get_current_user)):
    site = data.site_name if chooses_site(current_user) else current_user.site_name
    if chooses_site(current_user) and site not in SITES:
        raise HTTPException(status_code=422, detail="Choose the site for this dry run entry.")
    if not can_edit_site(current_user, site):
        raise HTTPException(status_code=403, detail="You cannot add dry run entries for this site.")
    _require_uhid(site, data.uhid)
    last = db.query(func.max(DryRunLogEntry.serial_no)).filter(DryRunLogEntry.site_name == site).scalar()
    r = DryRunLogEntry(site_name=site, serial_no=(last or 0) + 1, is_deleted=False,
                       **{k: getattr(data, k) for k in FIELDS})
    stamp_created(r, current_user)
    stamp_updated(r, current_user)
    db.add(r)
    db.commit()
    db.refresh(r)
    return _out(r, current_user)


@router.put("/{entry_id}")
def edit_dry_run(entry_id: int, data: DryRunLogIn, db: Session = Depends(get_db),
                 current_user: User = Depends(get_current_user)):
    r = _live(db, entry_id, current_user)
    _require_uhid(r.site_name, data.uhid, stored=r.uhid)
    for k in FIELDS:
        setattr(r, k, getattr(data, k))
    stamp_updated(r, current_user)
    db.commit()
    db.refresh(r)
    return _out(r, current_user)


@router.delete("/{entry_id}")
def delete_dry_run(entry_id: int, db: Session = Depends(get_db),
                   current_user: User = Depends(get_current_user)):
    r = _live(db, entry_id, current_user)
    soft_delete_record(r, current_user)
    db.commit()
    return {"deleted": entry_id}
