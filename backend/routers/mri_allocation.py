"""MRI subset allocation for one baby (PI 2026-12-22): what Form L item 1 shows.
Read only; the allocation itself is made by mri_allocation.allocate (data checks run)."""
from __future__ import annotations

from datetime import datetime, timedelta

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from db import get_db
from deps import get_current_user
from models import User

router = APIRouter(tags=["MRI allocation"])


@router.get("/mri-allocation/{enrollment_id}")
def get_mri_allocation(enrollment_id: str, db: Session = Depends(get_db),
                       current_user: User = Depends(get_current_user)):
    from babies import screening_for_enrollment
    from deps import ensure_same_site
    from followup_due import babies
    import mri_allocation as ma

    screening = screening_for_enrollment(db, enrollment_id)
    if not screening:
        raise HTTPException(status_code=404, detail="Enrollment not found")
    ensure_same_site(screening.site_name, current_user)
    kids = babies(db, None, eids=[enrollment_id])
    if not kids:
        raise HTTPException(status_code=404, detail="Not a randomised trial baby")
    today = (datetime.utcnow() + timedelta(hours=5, minutes=30)).date()
    return ma.status_for(kids[0], ma.allocation_for(db, enrollment_id), today)
