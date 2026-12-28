from fastapi import FastAPI, HTTPException, Depends, Request, BackgroundTasks, Query, Body
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, Response
from slowapi import Limiter
from slowapi.errors import RateLimitExceeded
from rate_limit import get_real_client_ip
from sqlalchemy.orm import Session
from datetime import datetime, date, time, timedelta, timezone
from birth_time_rules import birth_time_error
from discharge_rules import discharge_error
from study_outcome_rules import DEATHS, OTHER_DATES, study_outcome_errors
from fio2_auc_rules import fio2_log_errors, fio2_totals, oxygen_exposure, oxygen_exposure_parts
from external_visit_rules import DATES as VISIT_DATES, visit_errors, visit_week_error
import random, string
import json
import re
from models import RespiratoryLog
from auth import hash_password, verify_password
from core.security import create_access_token, create_refresh_token, verify_refresh_token
from config import ACCESS_TOKEN_EXPIRE_MINUTES
from db import Base, engine, SessionLocal, get_db
from models import SteroidData
import models
from babies import (
    MAX_BABIES, baby_label, baby_no, babies_of, enrollments_by_screening, nr_enrollment_id,
    screening_for_enrollment,
)
from list_merge import MergeConflict, merge_rows, with_row_ids
from models import AuditLog
from clinical_time import CLINICAL_TZ
from ae_reference import (
    detect_metab_renal_vasc_eye_candidates,
    detect_form_h_morbidity_candidates,
    detect_infection_candidates,
    detect_form_h_heme_candidates,
    detect_pending_cranial_usg_findings,
    detect_form_h_neuro_seizure_candidates,
    detect_form_h_cv_shock_candidates,
    detect_resp_misc_candidates,
)
from rop_form_g_linkage import (
    compute_rop_review_alerts,
    enrich_rop_screening_payload,
    sync_rop_screening_from_metab_log,
)
from rop_consistency import build_rop_consistency_report, derive_form_h_rop_from_form_g
from mml_resp_a_autofill import (
    autofill_from_mml_rows,
    autofill_list_field_from_mml_rows,
    autofill_resp_b_from_mml_rows,
    autofill_resp_c_from_mml_rows,
    calendar_date_for_nicu_day_from_birth,
    overlay_boolean_presence_from_mml,
    overlay_resp_cv_blood_gas_from_mml,
    overlay_resp_cv_day_from_autofill,
    overlay_resp_cv_episodes_from_mml,
    collect_pda_medical_from_mml_logs,
)
from mml_helper5_autofill import (
    compute_helper5_day_autofill,
    overlay_helper5_day_from_mml,
)
from clinical_time import clinical_now, clinical_today
from bpd_suggestion import suggest_bpd
from rop_suggestion import suggest_rop, stage_rank, exam as rop_exam, event as rop_event
from cr_duplicates import normalize_cr, find_duplicate
from identifier_duplicates import refuse_duplicate_identifiers
from identity_rules import require_valid_identity, stored_values
import form_completion as fc
from ae_terms import duplicate_of
import audit_trail
audit_trail.install()   # every form table audited when AUDIT_ALL_FORMS=1 (PI 2026-10-26)
import range_rules
range_rules.install()   # plausible ranges refused on every save (PI 2026-11-12)
import composite_suggestion as cs
import randomised_in_error
import exclusion_after_consent
import initial_steps_not_done
import ready_reports
from enrollment_path import ga_ge_32_excluded
from brain_injury_suggestion import suggest_brain_injury, grade_rank as bi_grade_rank, record as bi_record
from nec_suggestion import suggest_nec, stage_rank as nec_stage_rank, finding as nec_finding, highest_stage as nec_highest_stage
from concurrent_writes import (
    assert_fresh_write,
    merge_fio2_logs,
    merge_mml_entries_json,
)
from mml_fio2_auc_sync import sync_fio2_auc_from_minimal_monitoring
from mml_steroid_form_h import first_postnatal_steroid_dol_from_mml
from sheet_day import first_sheet_date, first_sheet_for  # flow-sheet days (PI 2026-11-30)
from helper_awaited_lock import (
    infect_gi_hema_awaited_labels,
    metab_renal_vasc_eye_awaited_labels,
    refuse_lock_if_awaited,
    resp_cv_neuro_awaited_labels,
)
from models import (
    Screening, BirthResuscitation, MaternalDetails, PostnatalDay1,
    NICUAdmission, NeonatalMorbidities, StudyOutcomes,
    CranialUltrasound, ROPScreening, CompositeOutcome, ExternalHospitalAssessment,
    FiO2AUC, RespCVNeuroLog, RespCVNeuroDayLog, InfectGIHemaLog,InfectGIHemaDayLog,
    MetabRenalVascEyeLog,MetabRenalVascEyeDayLog, MinimalMonitoringDayLog,
    CranialUSGRecord, SAEReport, AdverseEvents,
    SAEList, User, SiteStaff, MRIBrainAssessment, BlenderStudySummary, ParticipantPII, BirthLogEntry, GACheckEntry
)
from schemas import ScreeningCreate, ScreeningClinicalOut, ScreeningOut, PregnancyFollowUpUpdate, BirthResuscitationCreate,MetabRenalVascEyeDayCreate, MetabRenalVascEyeDaySubmit, MinimalMonitoringDayCreate, MinimalMonitoringDayOut, BirthResuscitationOut, MaternalDetailsCreate, MaternalDetailsOut, PostnatalDay1Create, PostnatalDay1Out,NICUAdmissionCreate,NICUAdmissionOut,NeonatalMorbiditiesCreate,NeonatalMorbiditiesOut,StudyOutcomesCreate, CranialUSGCreate, CranialUSGSubmit, StudyOutcomesOut,CranialUltrasoundCreate, CranialUltrasoundOut,ROPScreeningCreate, ROPScreeningOut,CompositeOutcomeCreate, CompositeOutcomeOut, ExternalHospitalAssessmentCreate, ExternalHospitalAssessmentOut, FiO2AUCLogCreate, FiO2AUCLogOut, RespCVNeuroLogCreate,RespCVNeuroDayCreate, RespCVNeuroDaySubmit, DischargeUpdate, EndOfStayRecord, RespCVNeuroLogOut,InfectGIHemaLogCreate, InfectGIHemaLogOut,MetabRenalVascEyeLogCreate,MetabRenalVascEyeLogOut,SAEReportCreate, SAEReportOut, AdverseEventsCreate, AdverseEventsOut ,SAEListCreate, SAEListOut, AdverseEventRow, SAEListRow, UserCreate, UserUpdate, UserOut, UserRosterOut, SitePiContactOut, LoginRequest, LoginResponse, RefreshTokenRequest, TokenRefreshResponse, RespiratoryLogCreate, RespiratoryLogBulkCreate, InfectGIHemaDayCreate, InfectGIHemaDaySubmit,  SteroidDataCreate, FirebaseScreeningImportCreate, MRIBrainCreate, MRIBrainSubmit, MRIBrainOut, BlenderSummaryCreate, BlenderSummarySubmit, BlenderSummaryOut, HelperFormRecordOut, HelperFormRecordsPage, BirthLogEntryCreate, BirthLogEntryOut, GACheckEntryCreate, GACheckEntryOut, GACheckLinkRequest
from pydantic import BaseModel
from typing import Optional, List
from row_version import StaleFormSave, base_row_version, merge_stale_save, prune_snapshots, row_version, stamp, versioned
from deps import (
    get_current_user, is_superadmin, is_global, is_global_pi_account, is_oversight, require_superadmin, ensure_same_site,
    ALL_ROLES, ROLE_SUPERADMIN, ROLE_SITE_PI, ROLE_SITE_SCIENTIST,
)
from routers import enrollment
from routers import pii as pii_router
from routers import staff as staff_router
from routers import audit as audit_router
from routers import data_queries as data_queries_router
from routers import dashboard as dashboard_router
from routers import reports as reports_router
from routers import site_summary as site_summary_router
from stay_end import entries_after_death, is_blank_helper_day, refuse_after_stay, stay_end
import dms_sheets
from routers import shift_report as shift_report_router
from routers import followup_bookings as followup_bookings_router
from routers import dry_run_log as dry_run_log_router
import features
from routers import followup_list as followup_list_router
from routers import inbox as inbox_router
from routers import mri_allocation as mri_allocation_router
from routers import auth as auth_router
from baby_uid_duplicate import (
    find_baby_uid_conflict,
    baby_uid_conflict_message,
    find_enrollment_id_conflict,
    enrollment_id_conflict_message,
    enrollment_sequence_check,
    next_enrollment_for_series,
    site_prefix_from_screening_id,
    ENROLLMENT_ID_PATTERN,
)
import secrets
import string


def generate_temp_password(length: int = 12) -> str:
    """Strong temp password: mixed case + digit + symbol guaranteed, rest random."""
    alphabet = string.ascii_letters + string.digits
    while True:
        pwd = "".join(secrets.choice(alphabet) for _ in range(length - 2))
        pwd += secrets.choice(string.digits) + secrets.choice("!@#$%&*")
        if any(c.islower() for c in pwd) and any(c.isupper() for c in pwd):
            return pwd
from audit_service import (
    record_audit,
    row_snapshot,
    snapshot_diff,
    stamp_created,
    stamp_updated,
    soft_delete_record,
)
from schema_patches import apply_schema_patches
import email_service
import data_checks_trigger
from staff_service import (
    seed_site_staff,
    deactivate_stale_site_staff,
    strip_dr_from_site_staff,
    sync_site_staff_from_users,
    sync_dropdowns_for_user,
    deactivate_dropdowns_for_user,
)
from user_service import (
    seed_login_users,
    backfill_pilot_designations,
    backfill_staff_emails,
    backfill_scientist_names,
    backfill_existing_staff_names,
)
from user_seed import (
    completed_by_sort_key,
    designation_for_account,
    display_name_for_role,
    name_without_dr,
)
import security_monitor
from crypto import decrypt_value
from screening_status import compute_screening_status
from pii_service import (
    SCREENING_PII_FIELDS,
    BIRTH_PII_FIELDS,
    MATERNAL_PII_FIELDS,
    POSTNATAL_PII_FIELDS,
    NICU_PII_FIELDS,
    LOG_PII_FIELDS,
    AE_PII_FIELDS,
    extract_screening_pii,
    clear_screening_pii_columns,
    split_and_store_pii,
    seed_sibling_pii as _seed_sibling_pii,
    migrate_legacy_pii,
    upsert_participant_pii,
    get_pii_for_participant,
    can_view_pii_for_site,
)

from sqlalchemy import text, func, or_
from sqlalchemy.exc import IntegrityError
import os
import logging

# ============================================================================
# LOGGING SETUP
# ============================================================================

logger = logging.getLogger(__name__)
logging.getLogger("portal.security").setLevel(logging.INFO)

# ============================================================================
# RATE LIMITER SETUP (Fix A6)
# ============================================================================

limiter = Limiter(
    key_func=get_real_client_ip,
    strategy="moving-window"
)

# ============================================================================
# DATABASE CONNECTION & INITIALIZATION
# ============================================================================

Base.metadata.create_all(bind=engine)

# ============================================================================
# FASTAPI APPLICATION SETUP
# ============================================================================

app = FastAPI(title="PORTAL Trial API")
app.include_router(auth_router.router)
app.include_router(enrollment.router)
app.include_router(pii_router.router)
app.include_router(staff_router.router)
app.include_router(audit_router.router)
app.include_router(dashboard_router.router)
app.include_router(data_queries_router.router)
app.include_router(reports_router.router)
app.include_router(site_summary_router.router)
app.include_router(shift_report_router.router)
app.include_router(followup_bookings_router.router)
app.include_router(followup_list_router.router)
app.include_router(inbox_router.router)
app.include_router(mri_allocation_router.router)
app.include_router(dry_run_log_router.router, dependencies=[Depends(features.require("dry_run_log"))])  # training only


def _backfill_row_ids() -> None:
    """Give every AE-form and SAE-list row a row_id once (list_merge.py).
    One worker does it (advisory lock); the other skips."""
    with SessionLocal() as db:
        if not db.execute(text("SELECT pg_try_advisory_xact_lock(726101)")).scalar():
            return
        n = 0
        for model, attr in ((AdverseEvents, "events"), (SAEList, "rows")):
            for rec in db.query(model).all():
                rows = getattr(rec, attr) or []
                if isinstance(rows, list) and any(isinstance(r, dict) and not r.get("row_id") for r in rows):
                    setattr(rec, attr, with_row_ids(rows))
                    n += 1
        db.commit()
        if n:
            logger.info("Assigned row ids on %s AE / SAE list record(s)", n)



def guard_form_save(db, model, enrollment_id, row_base, what, check_version=True, *,
                    data=None, user=None, none_is_skip=False, **match):
    """Before anything is written: the page saving must hold the saved copy of
    this form, else its save is merged field by field or refused with the
    clashing fields (row_version.py). The saved row is locked until the save
    commits, so two saves cannot both pass on the same copy. Called directly
    (not as a route), row_base is not a header string: no check, as before."""
    if not isinstance(row_base, str):
        return
    if row_base == "unknown":
        logger.warning("Save of %s for %s sent row version 'unknown': not checked", what, enrollment_id)
        return
    record = (db.query(model).filter(model.enrollment_id == enrollment_id).filter_by(**match)
              .order_by(model.id.desc()).with_for_update().first())
    if record is None:
        return
    if not check_version:
        # Rows of these forms are merged by row id; only a page that never loaded them is refused.
        if row_base == "none":
            raise StaleFormSave(
                f"{what} already has saved data that this page has not loaded (the page may not have "
                "loaded properly, or someone else saved it first). Nothing was saved.", [], True)
        return
    if row_base != "none" and row_base == row_version(record):
        return
    merge_stale_save(db, record, row_base, data, what, user=user, none_is_skip=none_is_skip)


@app.exception_handler(StaleFormSave)
async def stale_form_save_handler(request: Request, exc: StaleFormSave):
    return JSONResponse(status_code=409, content={
        "detail": exc.detail, "code": "stale_form",
        "no_saved_copy": exc.no_saved_copy, "conflicts": exc.conflicts,
    })


@app.on_event("startup")
def on_startup_migrations():
    #  -  DB connectivity check with retry (safe for AWS RDS cold start)  - 
    import time
    for attempt in range(1, 6):
        try:
            with engine.connect() as conn:
                db_name = conn.execute(text("SELECT current_database()")).scalar()
                logger.info(" -  CONNECTED DB: %s", db_name)
            break
        except Exception as exc:
            logger.warning("DB not ready (attempt %s/5): %s", attempt, exc)
            if attempt == 5:
                logger.error(" -  Could not connect to DB after 5 attempts  -  startup continuing anyway")
            else:
                time.sleep(3)

    try:
        apply_schema_patches(engine)
    except Exception as exc:
        logger.warning("Schema patches skipped: %s", exc)

    try:
        _backfill_row_ids()
    except Exception as exc:
        logger.warning("Row id backfill skipped: %s", exc)

    try:
        with SessionLocal() as db:
            n = prune_snapshots(db)
        if n:
            logger.info("Pruned %s old form version fingerprint(s)", n)
    except Exception as exc:
        logger.warning("Form version fingerprint prune skipped: %s", exc)

    try:
        from crypto import _get_fernet
        _get_fernet()
        logger.info("✅ PII encryption key (KMS-wrapped DEK) loaded successfully")
    except Exception as exc:
        logger.error(
            "❌ Could not load PII encryption key at startup — participant_pii "
            "reads/writes will fail until this is fixed: %s", exc
        )

    db = SessionLocal()
    try:
        migrated = migrate_legacy_pii(db)
        if migrated:
            logger.info(
                "Migrated PII for %s screening record(s) into participant_pii",
                migrated,
            )
        renamed = strip_dr_from_site_staff(db)
        if renamed:
            logger.info("Removed Dr. prefix from %s site staff name(s)", renamed)
        seeded = seed_site_staff(db)
        if seeded:
            logger.info("Seeded %s site staff record(s)", seeded)
        synced = sync_site_staff_from_users(db)
        if synced:
            logger.info("Added %s staff login(s) to their site's dropdowns", synced)
        cleaned = deactivate_stale_site_staff(db)
        if cleaned:
            logger.info("Deactivated %s stale/incorrect site staff record(s)", cleaned)
        new_accounts = seed_login_users(db)
        if new_accounts:
            logger.info(
                "Seeded %s login account(s) ? temp passwords written to "
                "backend/credentials/ on this server, NOT logged. Retrieve "
                "and delete that file after distributing passwords.",
                new_accounts,
            )
        stripped = backfill_scientist_names(db)
        if stripped:
            logger.info("Removed Dr. prefix from %s scientist name(s)", stripped)
        named = backfill_existing_staff_names(db)
        if named:
            logger.info("Filled display name on %s existing staff account(s)", named)
        designated = backfill_pilot_designations(db)
        if designated:
            logger.info("Backfilled designation on %s user account(s)", designated)
        emailed = backfill_staff_emails(db)
        if emailed:
            logger.info("Backfilled contact email on %s user account(s)", emailed)
    except Exception as exc:
        logger.warning("Startup migration skipped or failed: %s", exc)
    finally:
        db.close()


# Data queries: re-run the checks shortly after any successful data write
# (debounced to one run a minute per worker; see data_checks_trigger.py).
_DATA_CHECK_SKIP_PREFIXES = ("/auth/", "/data-queries", "/dashboard/", "/users", "/admin/")


@app.middleware("http")
async def mark_explicit_form_save(request: Request, call_next):
    """Form Save sends explicitly_saved=true. Audit History uses that as action SAVE."""
    flag = False
    if request.method in ("POST", "PUT", "PATCH"):
        try:
            body = await request.body()
            if body:
                parsed = json.loads(body)
                if isinstance(parsed, dict) and parsed.get("explicitly_saved") is True:
                    flag = True
        except Exception:
            flag = False
    request.state.explicit_save = flag
    return await call_next(request)


def _guard_completion_flags_on_partial_update(update_data: dict) -> None:
    """Draft/autosave PUTs must not clear the sidebar green tick."""
    if update_data.get("explicitly_saved") is True:
        return
    if update_data.get("is_complete") is False:
        update_data.pop("is_complete", None)


@app.middleware("http")
async def data_checks_after_write_middleware(request: Request, call_next):
    response = await call_next(request)
    try:
        if (request.method in ("POST", "PUT", "PATCH", "DELETE") and response.status_code < 400
                and not request.url.path.startswith(_DATA_CHECK_SKIP_PREFIXES)):
            data_checks_trigger.request_run()
    except Exception:
        logger.exception("could not schedule data checks")
    return response


@app.middleware("http")
async def security_monitoring_middleware(request: Request, call_next):
    client_ip = get_real_client_ip(request)
    security_monitor.increment_request_count(client_ip)
    path = request.url.path
    if path.startswith("/docs") or path.startswith("/openapi"):
        return await call_next(request)
    response = await call_next(request)
    if response.status_code == 401 and path not in ("/auth/login", "/auth/refresh"):
        security_monitor.record_suspicious_request(
            client_ip, path, "unauthorized_access"
        )
    return response

# Add rate limiter to app
app.state.limiter = limiter

def rate_limit_error_handler(request: Request, exc: RateLimitExceeded):
    security_monitor.record_rate_limit(
        get_real_client_ip(request), request.url.path
    )
    retry_after = getattr(exc, "retry_after", None)
    headers = {}
    if retry_after is not None:
        try:
            headers["Retry-After"] = str(int(float(retry_after)))
        except (TypeError, ValueError):
            headers["Retry-After"] = str(retry_after)
    return JSONResponse(
        status_code=429,
        content={
            "detail": "Too many attempts. Please wait a few minutes and try again.",
            "error": "Rate limit exceeded",
            "message": "Too many requests. Please try again later.",
        },
        headers=headers,
    )

app.add_exception_handler(RateLimitExceeded, rate_limit_error_handler)

# range_rules / value_ranges raise RangeError, an HTTPException(422).

# ============================================================================
# FIX A4: RESTRICT CORS TO SPECIFIC ORIGINS
# ============================================================================

ALLOWED_ORIGINS = os.getenv(
    "ALLOWED_ORIGINS",
    "http://localhost:3000,http://127.0.0.1:3000"
).split(",")

print(f" - - CORS Allowed Origins: {ALLOWED_ORIGINS}")

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_ORIGINS,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
    expose_headers=["Retry-After"],
)

# ============================================================================
# HELPER FUNCTIONS
# ============================================================================

# FIX: the backend used to trust whatever `site_id` the client sent in the
# create-screening payload with zero validation, generating the ID prefix
# straight from it (see generate_screening_id below). The frontend has its
# own SITE_ID_MAP (ScreeningForm.jsx) that's SUPPOSED to match this, and
# does today ? but nothing enforced that, so any drift between them (a
# frontend bug, a stale build, or a legacy user account with a wrong
# site_name already stored from before naming conventions were settled)
# could silently produce a screening_id with the WRONG site prefix ? e.g. a
# GMCH screening getting "01-" (PGIMER's prefix) instead of "02-". This is
# now the single source of truth: create_screening below computes site_id
# from site_name itself and ignores whatever the client sent for site_id,
# so a client-side bug can no longer produce a mismatched prefix.
CANONICAL_SITE_ID_MAP = {
    "PGIMER": "01",
    "GMCH":   "02",
    "IOG":    "03",
    "AFMC":   "04",
    "GMCH-A": "05",
    "AMC":    "06",
}


def generate_screening_id(site_id: str, db: Session):
    # Sequential per-site IDs: "<site_id>-0001", "<site_id>-0002", ...
    #
    # FIX: the previous version did `ORDER BY screening_id DESC LIMIT 1` to
    # find "the highest existing ID" ? but screening_id is a text column, so
    # that's a LEXICOGRAPHIC (string) sort, not a numeric one. Any row whose
    # suffix isn't purely digits (e.g. a legacy/test id like
    # "01-20260626-034005-3GUN") can still sort ahead of a plain numeric one
    # like "01-1000" simply because '2' > '1' as a character ? and since
    # that suffix fails the isdigit() check below, next_number silently fell
    # back to 1, handing out an ID ("01-0001", or whatever number) that
    # already exists ? unique constraint violation on insert.
    #
    # Fix: scan every existing id under this site's prefix, parse out only
    # the ones with a purely-numeric suffix, and take the true numeric max
    # of those + 1. Non-numeric legacy suffixes are simply ignored for
    # numbering purposes instead of corrupting the result.
    prefix = f"{site_id}-"
    rows = (
        db.query(Screening.screening_id)
        .filter(Screening.screening_id.like(f"{prefix}%"))
        .with_for_update()
        .all()
    )
    max_number = 0
    for (sid,) in rows:
        suffix = sid[len(prefix):]
        if suffix.isdigit():
            max_number = max(max_number, int(suffix))
    next_number = max_number + 1
    return f"{prefix}{next_number:04d}"

GA_MIN_TOTAL_DAYS = 25 * 7
GA_MAX_TOTAL_DAYS = 31 * 7 + 6
GA_WINDOW_REJECT = (
    "Gestational age is outside the study window (25 weeks 0 days to 31 weeks 6 days). "
    "A screening ID is not assigned and the record is not saved."
)


def _ga_total_days(weeks, days):
    if weeks is None:
        return None
    try:
        return int(weeks) * 7 + int(days or 0)
    except (TypeError, ValueError):
        return None


def ga_in_inclusion_window(weeks, days) -> bool:
    total = _ga_total_days(weeks, days)
    return total is not None and GA_MIN_TOTAL_DAYS <= total <= GA_MAX_TOTAL_DAYS


PLAUSIBLE_GA_MIN_TOTAL_DAYS = 20 * 7
PLAUSIBLE_GA_MAX_TOTAL_DAYS = 46 * 7 + 6
PLAUSIBLE_GA_REJECT = "Gestation must be between 20w0d and 46w6d."


def require_plausible_gestation(weeks, days) -> None:
    """Broad sanity bound for the Log of All Births and the Gestation
    (Inclusion Criteria) Screening Log -- these capture every birth / every
    GA check at the site regardless of trial eligibility, so the narrow
    25w0d-31w6d inclusion window (require_ga_in_inclusion_window, above)
    doesn't apply. PI-set bounds 2026-10-05, after a "3w 5d" entry (almost
    certainly a missing digit) saved cleanly with no validation at all on
    either log. Only checked when a value was actually entered -- both logs
    allow gestation to be left blank/unknown."""
    total = _ga_total_days(weeks, days)
    if total is None:
        return
    if not (PLAUSIBLE_GA_MIN_TOTAL_DAYS <= total <= PLAUSIBLE_GA_MAX_TOTAL_DAYS):
        raise HTTPException(status_code=422, detail=PLAUSIBLE_GA_REJECT)


def require_ga_in_inclusion_window(data):
    """Do not persist Form A or issue a screening ID unless GA is 25w0d–31w6d."""
    known = getattr(data, "gestation_known", None)
    source = getattr(data, "ga_source", None)
    if known == "No" and source == "Neither":
        raise HTTPException(status_code=422, detail=GA_WINDOW_REJECT)
    weeks = getattr(data, "gestation_weeks", None)
    days = getattr(data, "gestation_days", None)
    if weeks is None:
        raise HTTPException(
            status_code=422,
            detail="A screening ID is only assigned after gestational age is known and within 25w0d–31w6d.",
        )
    if not ga_in_inclusion_window(weeks, days):
        raise HTTPException(status_code=422, detail=GA_WINDOW_REJECT)


TRIAL_RUN_CONSENT = "Trial run"


def refuse_trial_run_consent(consent) -> None:
    """'Trial run' was a practice consent value; since the trial started it
    is not accepted (PI 2026-10-18) -- record the real consent instead."""
    if (consent or "").strip().lower() == TRIAL_RUN_CONSENT.lower():
        raise HTTPException(
            status_code=422,
            detail="'Trial run' is no longer a consent option. Record the real consent (Yes or No).",
        )


def mirror_consent_signature_fields(entry: Screening) -> None:
    """Mobile writes consent_obtained_by_signature; web uses consent_signature_image (TEXT)."""
    img = (entry.consent_signature_image or "").strip() if entry.consent_signature_image else ""
    leg = (entry.consent_obtained_by_signature or "").strip() if entry.consent_obtained_by_signature else ""

    if img and not leg:
        if img.startswith("data:") and "," in img:
            entry.consent_obtained_by_signature = img.split(",", 1)[1]
        else:
            entry.consent_obtained_by_signature = img
    elif leg and not img:
        entry.consent_signature_image = (
            leg if leg.startswith("data:") else f"data:image/png;base64,{leg}"
        )

    if entry.consent_signature_image and not entry.consent_signature_captured_at and entry.consent_datetime:
        entry.consent_signature_captured_at = entry.consent_datetime


def heal_screening_status(entry, db: Session | None = None) -> bool:
    """Recompute and optionally persist screening_status. Returns True if changed."""
    new_status = compute_screening_status(entry)
    if entry.screening_status == new_status:
        return False
    entry.screening_status = new_status
    if db is not None:
        try:
            db.commit()
            db.refresh(entry)
        except Exception:
            db.rollback()
    return True

def get_accessible_screening_query(db: Session, user: User):
    query = db.query(Screening).filter(Screening.is_deleted.isnot(True))
    if not is_global(user):
        query = query.filter(Screening.site_name == user.site_name)
    return query

def require_enrollment_access(enrollment_id: str, db: Session, user: User):
    if not enrollment_id or not enrollment_id.strip():
        raise HTTPException(
            status_code=422,
            detail="enrollment_id is required — this form can't be saved until randomization assigns one.",
        )
    # Any baby (twin 2 too, NR- placeholders included) -> the mother's Form A
    screening = screening_for_enrollment(db, enrollment_id)
    if screening:
        ensure_same_site(screening.site_name, user)


def site_for_enrollment(db: Session, enrollment_id: str | None) -> str | None:
    if not enrollment_id:
        return None
    screening = screening_for_enrollment(db, enrollment_id)
    return screening.site_name if screening else None


def resolve_birth_enrollment_id(data) -> str | None:
    """Return enrollment_id, auto-assigning NR-{screening_id} (baby 1) or
    NR-{screening_id}-{n} (baby n of a twin/triplet) for non-randomised / no-PPV."""
    eid = (data.enrollment_id or "").strip() if data.enrollment_id else ""
    if eid:
        return eid
    if data.screening_id and (
        data.randomised is False or data.required_resuscitation is False
    ):
        return nr_enrollment_id(data.screening_id, getattr(data, "baby_number", None))
    return None


def _apply_in_error_rules(data, prior, enrollment_id, user):
    """Randomised in error (randomised_in_error.py): check the save and
    store randomised = False + the blender letter for such a baby."""
    try:
        return randomised_in_error.apply_to_model(data, prior, enrollment_id, getattr(user, "role", None))
    except randomised_in_error.RuleError as e:
        raise HTTPException(status_code=422, detail=str(e))


def _check_baby_number(baby_number, number_of_babies) -> None:
    """Twins / triplets (babies.py): baby n of N, 1 <= n <= N <= MAX_BABIES."""
    total = number_of_babies if number_of_babies is not None else None
    if total is not None and not 1 <= total <= MAX_BABIES:
        raise HTTPException(status_code=422, detail=f"Number of babies must be 1 to {MAX_BABIES}.")
    if baby_number is None:
        return
    if not 1 <= baby_number <= MAX_BABIES:
        raise HTTPException(status_code=422, detail=f"Baby number must be 1 to {MAX_BABIES}.")
    if baby_number > (total or 1):
        raise HTTPException(
            status_code=422,
            detail=f"This is baby {baby_number}, but the number of babies is {total or 1}. Correct the number of babies first.",
        )


def _screening_site(db: Session, screening_id: str | None) -> str | None:
    if not screening_id:
        return None
    return db.query(Screening.site_name).filter(Screening.screening_id == screening_id).scalar()


def _has_later_forms(db: Session, enrollment_id: str | None) -> bool:
    """Any form after Form B saved under this id (renaming it would orphan it)."""
    if not enrollment_id:
        return False
    for model in (MaternalDetails, PostnatalDay1, NICUAdmission, NeonatalMorbidities, StudyOutcomes,
                  MinimalMonitoringDayLog, RespCVNeuroDayLog, InfectGIHemaDayLog, MetabRenalVascEyeDayLog):
        if db.query(model.id).filter(model.enrollment_id == enrollment_id).first():
            return True
    return False


def _sync_number_of_babies(db: Session, screening_id: str | None, total) -> None:
    """The same "number of babies" on every Form B of one mother."""
    if not screening_id or total is None:
        return
    changed = False
    for b in babies_of(db, screening_id):
        if b.number_of_babies != total:
            b.number_of_babies = total
            changed = True
    if changed:
        db.commit()


ENROLLMENT_ID_FORMAT_HINT = "e.g. 01-A-001 (site-blender-number)"


def require_valid_enrollment_id_format(enrollment_id: str | None) -> None:
    """Form B is the only place an enrollment id is typed by hand (no
    generator, unlike screening_id) — reject anything that is not a
    complete <site>-<A-D>-<number> id or an NR- placeholder, rather than
    silently saving a half-typed id as its own row (found live 2026-09-30:
    "01-" and "01-B-" each became a permanent, separate patient record
    because nothing on the server checked the format on save)."""
    eid = (enrollment_id or "").strip()
    if not eid or eid.upper().startswith("NR-") or ENROLLMENT_ID_PATTERN.match(eid):
        return
    raise HTTPException(
        status_code=422,
        detail=f"'{enrollment_id}' is not a complete Enrollment ID ({ENROLLMENT_ID_FORMAT_HINT}). "
               "Finish typing the full ID before saving Form B.",
    )


def _sync_stillbirth_outcome(db: Session, screening_id, user) -> None:
    """Form B 22 Not done, Declared stillbirth for every baby of hers: Form A's
    pregnancy outcome becomes Stillbirth (PI 2026-12-27), with an audit row."""
    if not screening_id:
        return
    screening = db.query(Screening).filter(Screening.screening_id == screening_id).first()
    if not screening:
        return
    upd = initial_steps_not_done.stillbirth_outcome_update(
        screening, initial_steps_not_done.form_b_rows(db, screening_id))
    if not upd:
        return
    old_snapshot = row_snapshot(screening)
    screening.pregnancy_outcome = upd["pregnancy_outcome"]
    screening.pregnancy_outcome_date = upd["pregnancy_outcome_date"] or screening.pregnancy_outcome_date
    record_audit(db, user_id=getattr(user, "id", None),
                 username=(getattr(user, "full_name", None) or getattr(user, "username", None) or "system"),
                 action="UPDATE", table_name="screenings", record_id=screening.id,
                 enrollment_id=screening.enrollment_id, screening_id=screening_id,
                 old_values=old_snapshot, new_values=row_snapshot(screening))
    db.commit()


def require_eligible_screening_for_form_b(db: Session, screening_id: str | None,
                                          stillbirth_form_b: bool = False) -> None:
    """Form B (birth/resuscitation, incl. the NR- "no PPV needed" path) may
    only be created/updated for a screening that is actually Eligible —
    GA in the 25w0d-31w6d window, no A4 exclusion, and consent Yes
    ("Trial run" no longer counts, 2026-10-18). Found live 2026-09-30: a baby whose Form A consent was "No" (Not
    Eligible) still had two Form B rows and helper-form data saved under
    it — the browser's own sidebar greys out Form B for a non-Eligible
    screening, but nothing enforced that on the server, so a route that
    doesn't run that page logic (the mobile app's Form B buttons, an old
    browser tab, a direct API call) could still create the record. No
    screening_id at all is allowed through unchecked (nothing to check
    against) rather than blocking a save this function can't evaluate."""
    sid = (screening_id or "").strip()
    if not sid:
        return
    screening = db.query(Screening).filter(Screening.screening_id == sid).first()
    if not screening:
        return
    if exclusion_after_consent.found_after_consent(screening):
        # A baby already randomised stays in the trial (PI 2026-12-27): Form B
        # stays open for her babies; otherwise Form B is closed.
        if exclusion_after_consent.randomised_screenings(db, [sid]):
            return
        raise HTTPException(
            status_code=422,
            detail=(f"Screening {sid}: " + exclusion_after_consent.explanation(screening)
                    + " Form B is not filled for an excluded baby."),
        )
    if compute_screening_status(screening) != "Eligible":
        raise HTTPException(
            status_code=422,
            detail=(
                f"Screening {sid} is not Eligible (status: {screening.screening_status}). "
                "Form B can only be filled for a baby whose Form A screening is Eligible "
                "— check the gestational age, exclusion criteria and consent on Form A."
            ),
        )
    if screening.consent_withdrawn:
        raise HTTPException(
            status_code=422,
            detail=f"Screening {sid}: the woman withdrew consent (Form A pregnancy follow-up), so Form B is not filled.",
        )
    # A stillbirth recognised at birth is recorded on Form B as 22 Not done,
    # Declared stillbirth (PI 2026-12-27): that Form B is accepted.
    if getattr(screening, "pregnancy_outcome", None) == "Stillbirth" and not stillbirth_form_b \
            and not initial_steps_not_done.all_babies_stillborn(db, sid):
        raise HTTPException(
            status_code=422,
            detail=(f"Screening {sid}: Form A records a stillbirth (pregnancy follow-up), so there is no Form B. "
                    "If that is a mistake, correct the pregnancy outcome on Form A first."),
        )


def link_screening_enrollment(
    db: Session, screening_id: str | None, enrollment_id: str | None, baby_number=None
) -> None:
    """Write enrollment_id (incl. NR- placeholders) onto the screening row.

    Web Form B loads birth data via screenings.enrollment_id → GET
    /birth-resuscitation/{eid}. Mobile no-PPV / not-randomised saves use
    NR-{screening_id}; without this link the web form opens blank.

    Also keep participant_pii.enrollment_id / screening_id in sync so Form B
    identity fields (maternal UID, mother name, phones) resolve after enroll.

    Twins (babies.py): only baby 1 is written onto Form A and merged with the
    mother's identity row; baby 2+ keeps its own identity row (its baby name
    must not overwrite baby 1's), seeded with the mother's details.
    """
    if not screening_id or not enrollment_id:
        return
    sid = str(screening_id).strip()
    eid = str(enrollment_id).strip()
    if not sid or not eid:
        return
    if baby_no(baby_number) > 1:
        _seed_sibling_pii(db, sid, eid)
        db.commit()
        return
    db.query(Screening).filter(Screening.screening_id == sid).update(
        {"enrollment_id": eid}
    )
    try:
        # Merge Form A (screening_id) and Form B (enrollment_id) PII rows if
        # they split; never stamp screening_id onto a second row.
        upsert_participant_pii(db, enrollment_id=eid, screening_id=sid)
    except Exception:
        pass
    db.commit()

# ============================================================================
# UTILITY ENDPOINTS
# ============================================================================

@app.get("/")
def root():
    return {"message": "PORTAL Trial API is running!"}

# Phone draft reset (PI 2026-10-14). When a site's pre-trial records are
# deleted, phones still hold drafts for those women/babies, and saving one
# would quietly recreate deleted rows. The Android app asks this endpoint
# after sign-in and clears its saved drafts once for each newer date.
# Dates per site; override with LOCAL_DATA_RESET_JSON='{"GMCH": "2026-11-01"}'.
SITE_LOCAL_DATA_RESET = {"PGIMER": "2026-10-14"}


def _site_local_data_reset() -> dict:
    dates = dict(SITE_LOCAL_DATA_RESET)
    try:
        dates.update(json.loads(os.getenv("LOCAL_DATA_RESET_JSON") or "{}"))
    except ValueError:
        logger.warning("LOCAL_DATA_RESET_JSON is not valid JSON; ignored")
    return dates


@app.get("/app/local-data-reset")
def get_local_data_reset(current_user: User = Depends(get_current_user)):
    """{"site_name", "reset_date"}: the latest phone-draft reset date for the
    user's site (all sites for a global user), or null when there is none."""
    dates = _site_local_data_reset()
    if is_global(current_user):
        reset_date = max(dates.values(), default=None)
    else:
        reset_date = dates.get(current_user.site_name)
    return {"site_name": current_user.site_name, "reset_date": reset_date}


# Health check endpoint  -  required by AWS ALB, ECS, and Elastic Beanstalk
@app.get("/health")
def health_check():
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
        return {"status": "ok", "db": "connected"}
    except Exception as exc:
        from fastapi.responses import JSONResponse
        return JSONResponse(status_code=503, content={"status": "error", "db": str(exc)})

# Version endpoint  -  reports which git commit is actually running, so
# deployment status can be checked with `curl https://api.<host>/version`
# instead of guessing from GitHub history. deploy.sh writes VERSION at
# deploy time; if it's missing (e.g. local dev, or an older deploy that
# predates this file) this returns "unknown" rather than failing.
@app.get("/version")
def version_check():
    version_file = os.path.join(os.path.dirname(__file__), "VERSION")
    try:
        with open(version_file) as f:
            info = f.read().strip()
        return {"deployed_commit": info or "unknown"}
    except FileNotFoundError:
        return {"deployed_commit": "unknown", "note": "VERSION file not found  -  deploy.sh may predate this endpoint, or this is a local/dev run"}

# ============================================================================
# USER MANAGEMENT ENDPOINTS
# ============================================================================

@app.get("/users/roster", response_model=list[UserRosterOut])
def list_site_roster(
    enrollment_id: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Site-scoped "Completed by" names + designations.

    Any authenticated user (not superadmin-only). Returns active accounts
    with a full_name at the caller's site. Callers with no site_name
    (nodal scientist / some admins) see every site's named staff.
    Superadmin accounts are never listed as completers. The nodal
    scientist (site_name NULL) appears on PGIMER's list only.
    """
    query = (
        db.query(User)
        .filter(
            User.is_active.is_(True),
            User.full_name.isnot(None),
            User.full_name != "",
            User.role != ROLE_SUPERADMIN,
        )
    )
    # Whose site's staff: the baby's site when the form passes its
    # enrollment_id (so a superadmin/global user filling Form F/G/H sees that
    # site's staff, not all 37 names — found in live testing 2026-09-26),
    # otherwise the caller's own site as before.
    roster_site = current_user.site_name
    if enrollment_id:
        require_enrollment_access(enrollment_id, db, current_user)
        scr = screening_for_enrollment(db, enrollment_id)
        if scr and scr.site_name:
            roster_site = scr.site_name
    if roster_site:
        # Own site only. Mannat Guliani (nodal, site_name NULL) is listed
        # at PGIMER only — not at GMCH-A / GMCH / AMC / IOG / AFMC.
        if roster_site == "PGIMER":
            query = query.filter(
                or_(
                    User.site_name == "PGIMER",
                    User.site_name.is_(None),
                )
            )
        else:
            query = query.filter(User.site_name == roster_site)
    # One entry per name: two accounts can share a full_name (e.g. a nodal
    # and a site account), which showed "Mannat Guliani" twice. Match with
    # or without a leftover Dr. prefix. Alphabetical, Mannat last.
    seen, out = set(), []
    for u in query.all():
        key = name_without_dr(u.full_name).strip().lower()
        if not key or key in seen:
            continue
        seen.add(key)
        out.append({
            "full_name": name_without_dr(u.full_name),
            "designation": u.designation,
            "role": u.role,  # lets the PDF sign-off name the site scientist
        })
    # Site-staff names (screened-by) also belong on Completed-by, so a
    # nurse already in Manage Staff but missing users.full_name still
    # appears after seed_site_staff. Deduped by name against logins.
    if roster_site:
        staff_rows = (
            db.query(SiteStaff)
            .filter(
                SiteStaff.site_name == roster_site,
                SiteStaff.is_active.is_(True),
            )
            .all()
        )
        for row in staff_rows:
            key = name_without_dr(row.name).strip().lower()
            if not key or key in seen:
                continue
            seen.add(key)
            out.append({
                "full_name": name_without_dr(row.name),
                "designation": designation_for_account(
                    row.name, row.role if row.role in ("nurse", "site_scientist") else "nurse", roster_site
                ),
            })
    out.sort(key=lambda r: completed_by_sort_key(r["full_name"]))
    return out


@app.get("/users/", response_model=list[UserOut])
def list_users(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Superadmin-only directory of every login account, so accounts can be
    found (and their id looked up) before deactivating/removing one."""
    require_superadmin(current_user)
    return db.query(User).order_by(User.site_name, User.role, User.username).all()


@app.get("/sae-config/investigator/{enrollment_id}")
def site_investigator(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The site PI's name for Form Y section X (sae_config)."""
    require_enrollment_access(enrollment_id, db, current_user)
    import sae_config
    scr = screening_for_enrollment(db, enrollment_id)
    return {"name": sae_config.site_for(scr.site_name if scr else "").get("pi_name")}


@app.get("/sae-config/pi-contacts", response_model=list[SitePiContactOut])
def list_pi_contacts(
    current_user: User = Depends(get_current_user),
):
    """Superadmin-only. Site PI emails used for SAE alerts. These are
    configured in sae_config — site PI logins are not created, so they
    do not appear in the staff directory."""
    require_superadmin(current_user)
    import sae_config
    rows = []
    for code, cfg in sae_config.SITES.items():
        email = cfg.get("pi_email") or ""
        if str(email).startswith("[TO BE PROVIDED"):
            email = None
        rows.append({
            "site_name": code,
            "display": cfg.get("display", code),
            "pi_name": cfg.get("pi_name") or "",
            "pi_email": email,
        })
    return rows


@app.delete("/users/{user_id}")
def remove_user(
    user_id: int,
    hard_delete: bool = False,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Superadmin-only. By default this DEACTIVATES the account (is_active=
    False) rather than deleting the row ? the account can no longer log in,
    but historical screenings/forms created under their username still show
    who did what. Pass ?hard_delete=true only if you're certain the account
    never created any records (irreversible, and will break any records
    that do reference it)."""
    require_superadmin(current_user)

    if user_id == current_user.id:
        raise HTTPException(status_code=400, detail="Cannot remove your own account")

    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    if (target.role or "").lower() == ROLE_SUPERADMIN and not is_global_pi_account(current_user):
        raise HTTPException(status_code=403, detail="Only the Global PI can change the Global PI account.")

    deactivate_dropdowns_for_user(db, target)
    if hard_delete:
        db.delete(target)
        db.commit()
        return {"message": f"User '{target.username}' permanently deleted"}

    target.is_active = False
    db.commit()
    return {"message": f"User '{target.username}' deactivated (can no longer log in)"}


@app.post("/users/", response_model=UserOut)
def create_user(
    user: UserCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_superadmin(current_user)
    role = (user.role or "").lower()
    if role not in ALL_ROLES:
        raise HTTPException(status_code=400, detail=f"Unknown role '{user.role}'")
    if role == ROLE_SUPERADMIN and not is_global_pi_account(current_user):
        raise HTTPException(status_code=403, detail="Cannot create a superadmin user")

    existing = db.query(User).filter(User.username == user.username).first()
    if not existing and user.email:
        existing = db.query(User).filter(User.email == user.email).first()
    if existing:
        raise HTTPException(status_code=400, detail="Username or email already exists")

    hashed_pwd = hash_password(user.password)
    full_name = display_name_for_role(user.full_name or user.username, role)
    designation = user.designation or designation_for_account(full_name, role, user.site_name)

    db_user = User(
        username=user.username,
        email=user.email,
        hashed_password=hashed_pwd,
        role=role,
        site_name=user.site_name,
        full_name=full_name,
        mobile=user.mobile,
        designation=designation,
        must_change_password=bool(user.must_change_password),
        is_active=True,
    )

    db.add(db_user)
    db.flush()
    sync_dropdowns_for_user(db, db_user)
    db.commit()
    db.refresh(db_user)

    return db_user


@app.put("/users/{user_id}", response_model=UserOut)
def update_user(
    user_id: int,
    data: UserUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Superadmin-only. Partial update — only fields the caller sends
    are changed. Exists so contact details (email, mobile, designation)
    can be corrected without touching the database directly."""
    require_superadmin(current_user)
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    if (target.role or "").lower() == ROLE_SUPERADMIN and not is_global_pi_account(current_user):
        raise HTTPException(status_code=403, detail="Only the Global PI can change the Global PI account.")

    payload = data.model_dump(exclude_unset=True)
    if "email" in payload and payload["email"]:
        dupe = (
            db.query(User)
            .filter(User.email == payload["email"], User.id != user_id)
            .first()
        )
        if dupe:
            raise HTTPException(status_code=400, detail="Email already in use by another account")

    previous_name = target.full_name
    previous_site = target.site_name
    for key, value in payload.items():
        if hasattr(target, key):
            setattr(target, key, value)

    target.full_name = display_name_for_role(target.full_name, target.role)
    if not (target.designation or "").strip():
        target.designation = designation_for_account(
            target.full_name, target.role, target.site_name
        )
    sync_dropdowns_for_user(
        db, target, previous_name=previous_name, previous_site=previous_site
    )

    db.commit()
    db.refresh(target)
    return target


@app.post("/users/{user_id}/reset-password")
def admin_reset_password(
    user_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Superadmin-triggered reset: generates a new temp password and forces
    a change on next login. Exists because staff accounts are username-only
    (no real email), so there's no self-serve forgot-password/OTP flow."""
    require_superadmin(current_user)
    target = db.query(User).filter(User.id == user_id).first()
    if not target:
        raise HTTPException(status_code=404, detail="User not found")
    if (target.role or "").lower() == ROLE_SUPERADMIN and not is_global_pi_account(current_user):
        raise HTTPException(status_code=403, detail="Only the Global PI can change the Global PI account.")

    temp_password = generate_temp_password()
    target.hashed_password = hash_password(temp_password)
    target.must_change_password = True
    db.commit()

    return {"username": target.username, "temp_password": temp_password}


# NOTE: /auth/login, /auth/refresh, /auth/me, /auth/logout, /auth/change-password
# now live in routers/auth.py (shared by the web portal and the Flutter app).

# ============================================================================
# FORM A  -  SCREENING ENDPOINTS
# ============================================================================

@app.get("/screenings/", response_model=list[ScreeningClinicalOut])
def get_screenings(
    request: Request,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    skip: int = 0,
    limit: int = 200,
):
    # Mobile + webforms share this list. Default was 50 which hid older
    # patients on both clients; cap at 500 to keep bulk exports bounded.
    limit = min(max(limit, 1), 500)
    skip = max(skip, 0)
    rows = (
        get_accessible_screening_query(db, current_user)
        .order_by(Screening.created_at.desc())
        .offset(skip)
        .limit(limit)
        .all()
    )
    # Heal stale screening_status so web ViewEntries and mobile chips stay aligned.
    dirty = False
    for row in rows:
        if heal_screening_status(row):
            dirty = True
    if dirty:
        try:
            db.commit()
        except Exception:
            db.rollback()
    if len(rows) >= 50:
        security_monitor.record_bulk_access(
            current_user.username,
            "/screenings/",
            len(rows),
            get_real_client_ip(request),
        )
    return rows

@app.get("/screening/stats")
def get_screening_stats(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Mobile app dashboards (nurse/PI/scientist/DEO/monitor home screens)
    # call this for their stat cards ? it previously didn't exist at all,
    # so every call silently failed and cards always showed 0/"--".
    # Deliberately a simple {total, enrolled, excluded, pending} shape,
    # not the full CONSORT box breakdown ? same site-scoping as GET
    # /screenings/ so these numbers always agree with the patient list.
    rows = get_accessible_screening_query(db, current_user).all()
    dirty = False
    for row in rows:
        if heal_screening_status(row):
            dirty = True
    if dirty:
        try:
            db.commit()
        except Exception:
            db.rollback()
    enrolled = sum(1 for r in rows if r.screening_status == "Eligible")
    excluded = sum(1 for r in rows
                   if r.screening_status in ("Not Eligible", "Screen Failure"))
    from participant_counts import is_form_a_draft
    # Unfinished screenings only (PI 2026-11-04): no Form B yet.
    with_form_b = {sid for (sid,) in db.query(BirthResuscitation.screening_id)
                   .filter(BirthResuscitation.screening_id.in_([r.screening_id for r in rows]))} if rows else set()
    drafts = sum(1 for r in rows if is_form_a_draft(r) and r.screening_id not in with_form_b)
    return {
        "total": len(rows),
        "enrolled": enrolled,
        "excluded": excluded,
        "pending": len(rows) - enrolled - excluded,
        "drafts": drafts,
    }

@app.get("/screenings/stages")
def get_screening_stages(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """{screening_id: {stage, label, tone}} for every accessible Form A --
    the Stage column on the dashboard Screened Participants list and on View
    Entries (patient_stage.py). Declared before /screenings/{screening_id}
    so "stages" is not read as an ID."""
    from participant_counts import stage_items
    from patient_stage import stage_payload
    rows = get_accessible_screening_query(db, current_user).all()
    out, babies = {}, {}
    for r, _, key, b in stage_items(db, rows):
        if b is None or b.first:   # a twin mother's stage = her first baby's
            out[r.screening_id] = stage_payload(key)
        if b is not None:
            babies.setdefault(r.screening_id, []).append(
                {"enrollment_id": b.enrollment_id, "baby_number": b.baby_number,
                 "randomised_in_error": randomised_in_error.is_in_error(b)})
    for sid, mine in babies.items():
        if len(mine) > 1:   # twins / triplets: every baby, for the list and its search
            out[sid] = {**out.get(sid, {}), "babies": mine}
    # Outcome per baby for the Randomised list (PI 2026-12-01): Form H outcome
    # (Died / Discharged / Back referred ...), else "Died" from a Helper 5
    # "did not survive" day, else "In NICU".
    eids = {b["enrollment_id"]: sid for sid, mine in babies.items() for b in mine
            if b.get("enrollment_id") and not str(b["enrollment_id"]).startswith("NR-")}
    if eids:
        fh = {}
        for eid, outcome in (db.query(NeonatalMorbidities.enrollment_id, NeonatalMorbidities.outcome)
                             .filter(NeonatalMorbidities.enrollment_id.in_(list(eids)))
                             .order_by(NeonatalMorbidities.id)):
            if outcome:
                fh[eid] = outcome
        died = {eid for (eid,) in db.query(MetabRenalVascEyeDayLog.enrollment_id).filter(
            MetabRenalVascEyeDayLog.enrollment_id.in_(list(eids)),
            MetabRenalVascEyeDayLog.survived_the_day.is_(False))}
        # Still in hospital: where the baby is now (baby_location.py), from
        # Helper 4 4.6 Location, else Form E area of admission (PI 2026-12-07).
        from baby_location import current_area, location_label
        loc_days = {}
        for eid, day, loc in (db.query(MetabRenalVascEyeDayLog.enrollment_id,
                                       MetabRenalVascEyeDayLog.nicu_day,
                                       MetabRenalVascEyeDayLog.location)
                              .filter(MetabRenalVascEyeDayLog.enrollment_id.in_(list(eids)))):
            loc_days.setdefault(eid, []).append((day, loc))
        admit = dict(db.query(NICUAdmission.enrollment_id, NICUAdmission.area_of_admission)
                     .filter(NICUAdmission.enrollment_id.in_(list(eids))))
        for eid, sid in eids.items():
            label = fh.get(eid) or ("Died" if eid in died else location_label(
                eid, current_area(loc_days.get(eid), admit.get(eid))))
            out.setdefault(sid, {}).setdefault("outcomes", {})[eid] = label
    return out


@app.get("/screenings/summary")
def get_screening_summary(
    site: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Participant tiles for View Entries; the Dashboard's ops-summary uses
    the same counts (participant_counts.py), so the two pages always agree.
    Global roles may narrow to one site with ?site=."""
    from participant_counts import baby_members, counts_by_site, members, scoped_screenings, stage_items
    items = stage_items(db, scoped_screenings(db, dashboard_router._dashboard_sites(current_user, site)))
    ids = members(items)
    return {"counts": {k: len(v) for k, v in ids.items()}, "ids": ids, "babies": baby_members(items),
            "by_site": counts_by_site(items)}

@app.patch("/screenings/{screening_id}/pregnancy-follow-up", response_model=ScreeningClinicalOut)
def update_pregnancy_follow_up(
    screening_id: str,
    data: PregnancyFollowUpUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Discharges undelivered / readmissions, pregnancy outcome and consent
    withdrawn for a consented woman (pregnancy_followup.py). Saved on its own,
    so Form A does not need to be unlocked for it."""
    entry = get_accessible_screening_query(db, current_user).filter(
        Screening.screening_id == screening_id
    ).first()
    if not entry:
        raise HTTPException(status_code=404, detail="Screening not found")
    ensure_same_site(entry.site_name, current_user)
    payload = data.model_dump()
    has_form_b = db.query(BirthResuscitation.id).filter(
        BirthResuscitation.screening_id == screening_id).first() is not None
    screened_on = entry.screening_datetime or entry.created_at
    errs = followup_errors(payload, entry.consent_given, screened_on.date() if screened_on else None,
                           has_form_b, date.today(),
                           formb_all_stillborn=initial_steps_not_done.all_babies_stillborn(db, screening_id))
    if errs:
        raise HTTPException(status_code=422, detail=" ".join(errs))
    old_snapshot = row_snapshot(entry)
    entry.pregnancy_episodes = [
        {"discharged": e["discharged"].isoformat(),
         "readmitted": e["readmitted"].isoformat() if e.get("readmitted") else None}
        for e in payload["pregnancy_episodes"]
    ] or None
    entry.pregnancy_outcome = payload["pregnancy_outcome"] or None
    entry.pregnancy_outcome_date = payload["pregnancy_outcome_date"] if entry.pregnancy_outcome else None
    entry.consent_withdrawn = bool(payload["consent_withdrawn"]) or None
    entry.consent_withdrawn_date = payload["consent_withdrawn_date"] if entry.consent_withdrawn else None
    entry.updated_by = current_user.username
    entry.updated_at = datetime.now()
    record_audit(
        db,
        user_id=current_user.id,
        username=current_user.full_name or current_user.username,
        action="UPDATE",
        table_name="screenings",
        record_id=entry.id,
        enrollment_id=entry.enrollment_id,
        screening_id=screening_id,
        old_values=old_snapshot,
        new_values=row_snapshot(entry),
    )
    db.commit()
    db.refresh(entry)
    return entry

def _annotate_screening(db: Session, entry):
    """Computed, display-only facts for Form A and the sidebar: consent made
    invalid by a decision to forego resuscitation on Form B, whether a Form B
    exists, and whether a baby of hers was randomised (PI 2026-12-27)."""
    from initial_steps_not_done import consent_invalid_note
    entry.consent_invalid_note = consent_invalid_note(db, entry.screening_id)
    entry.has_form_b = exclusion_after_consent.has_form_b(db, entry.screening_id)
    entry.randomised_any = bool(exclusion_after_consent.randomised_screenings(db, [entry.screening_id]))
    return entry


@app.get("/screenings/{screening_id}", response_model=ScreeningClinicalOut)
def get_screening(
    screening_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    entry = get_accessible_screening_query(db, current_user).filter(
        Screening.screening_id == screening_id
    ).first()

    if not entry:
        raise HTTPException(status_code=404, detail="Screening not found")

    heal_screening_status(entry, db)
    mirror_consent_signature_fields(entry)
    return _annotate_screening(db, entry)

@app.post("/screenings/", response_model=ScreeningOut)
def create_screening(
    screening: ScreeningCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ensure_same_site(screening.site_name, current_user)
    require_ga_in_inclusion_window(screening)

    # FIX: derive site_id from site_name server-side rather than trusting
    # the client's own site_id field ? see CANONICAL_SITE_ID_MAP above for
    # why. If site_name isn't in the canonical map at all (a genuinely
    # unrecognized site, e.g. a typo an admin made in ManageStaff), reject
    # clearly instead of silently falling back to some default that would
    # itself produce a wrong prefix.
    canonical_site_id = CANONICAL_SITE_ID_MAP.get((screening.site_name or "").strip())
    if not canonical_site_id:
        raise HTTPException(
            status_code=422,
            detail=f"Unrecognized site_name '{screening.site_name}' ? cannot determine "
                   f"the correct screening ID prefix. Known sites: "
                   f"{', '.join(CANONICAL_SITE_ID_MAP.keys())}.",
        )
    screening.site_id = canonical_site_id

    # Only auto-generated IDs are safe to silently retry with a new number ?
    # if the CLIENT explicitly supplied its own screening_id (e.g. it thinks
    # it already has a server-confirmed one) and that collides, retrying
    # with a different ID would desync the client's own state, so that case
    # still raises immediately below.
    client_supplied_id = bool(screening.screening_id)

    # Defense in depth: generate_screening_id() now computes the numeric max
    # correctly (see its docstring for the lexicographic-sort bug this used
    # to have), but a bounded retry here means a transient race or any other
    # id-generation edge case still surfaces as a successful save instead of
    # a raw 500/psycopg2 error on the nurse's screen.
    max_attempts = 1 if client_supplied_id else 3
    last_error = None

    for attempt in range(max_attempts):
        try:
            screening_id = screening.screening_id or generate_screening_id(screening.site_id, db)
            enrollment_id = screening.enrollment_id
            status = compute_screening_status(screening)
            refuse_trial_run_consent(screening.consent_given)
            pii_payload = extract_screening_pii(screening.model_dump())
            require_valid_identity(screening.site_name, pii_payload)
            refuse_duplicate_identifiers(
                db,
                screening.site_name,
                pii_payload.get("maternal_uid"),
                pii_payload.get("hospital_admission_number"),
            )

            db_screening = Screening(
                screening_id=screening_id,
                enrollment_id=enrollment_id,
                screening_datetime=screening.screening_datetime,
                created_at=datetime.now(),
                screening_status=status,
                site_name=screening.site_name,
                site_id=screening.site_id,
                screened_by=screening.screened_by,
                gestation_known=screening.gestation_known,
                number_of_fetuses=screening.number_of_fetuses,
                gestation_weeks=screening.gestation_weeks,
                gestation_days=screening.gestation_days,
                gestation_method=screening.gestation_method,
                expected_delivery_date=screening.expected_delivery_date,
                lmp_date=screening.lmp_date,
                ga_source=screening.ga_source,
                exclusion_present=screening.exclusion_present,
                exclusion_reasons=screening.exclusion_reasons,
                reason_for_insufficient_time=screening.reason_for_insufficient_time,
                decision_forego_resuscitation_reason=screening.decision_forego_resuscitation_reason,
                decision_forego_resuscitation_reason_other=screening.decision_forego_resuscitation_reason_other,
                major_structural_anomalies_if_yes=screening.major_structural_anomalies_if_yes,
                fetal_hydrops=screening.fetal_hydrops,
                consent_given=screening.consent_given,
                consent_taken_by=screening.consent_taken_by,
                consent_datetime=screening.consent_datetime,
                consent_form_version=screening.consent_form_version,
                consent_language=screening.consent_language,
                consent_obtained_by_signature=screening.consent_obtained_by_signature,
                consent_signature_image=screening.consent_signature_image,
                consent_signature_captured_at=screening.consent_signature_captured_at,
                pi_signature_image=screening.pi_signature_image,
                pi_signature_captured_at=screening.pi_signature_captured_at,
                reconsent_obtained=screening.reconsent_obtained or False,
                reconsent_datetime=screening.reconsent_datetime,
                reconsent_form_version=screening.reconsent_form_version,
                relationship_to_participant=screening.relationship_to_participant,
                relationship_other=screening.relationship_other,
                reason_not_approached=screening.reason_not_approached,
                reason_not_approached_other=screening.reason_not_approached_other,
                reason_for_consent_refusal=screening.reason_for_consent_refusal,
                reason_for_consent_refusal_other=screening.reason_for_consent_refusal_other,
                video_pis_shown=screening.video_pis_shown,
                explicitly_saved=bool(screening.explicitly_saved),
                is_complete=screening.is_complete,
            )
            stamp_created(db_screening, current_user)
            mirror_consent_signature_fields(db_screening)

            upsert_participant_pii(
                db,
                enrollment_id=enrollment_id,
                screening_id=screening_id,
                site_name=screening.site_name,
                **pii_payload,
            )

            db.add(db_screening)
            db.flush()
            record_audit(
                db,
                user_id=current_user.id,
                username=current_user.username,
                action="INSERT",
                table_name="screenings",
                record_id=db_screening.id,
                enrollment_id=enrollment_id,
                screening_id=screening_id,
                new_values=row_snapshot(db_screening),
            )
            if getattr(screening, "explicitly_saved", None) is True:
                record_audit(
                    db,
                    user_id=current_user.id,
                    username=current_user.full_name or current_user.username,
                    action="SAVE",
                    table_name="screenings",
                    record_id=db_screening.id,
                    enrollment_id=enrollment_id,
                    screening_id=screening_id,
                )
            # Link a same-CR Gestation Log entry (Form A opened directly; ga_log_link.py)
            link_screening_to_log(db, db_screening.screening_id, db_screening.site_name)
            db.commit()
            db.refresh(db_screening)
            return db_screening

        except HTTPException:
            db.rollback()
            raise
        except IntegrityError as e:
            db.rollback()
            is_screening_id_collision = "ix_screenings_screening_id" in str(e) or "screening_id" in str(e)

            if is_screening_id_collision:
                # This almost always means the record was already created by
                # an earlier, successful save (e.g. autosave and the manual
                # Save button both firing, or the client retrying after a
                # dropped response) ? not a genuine conflict. Rather than
                # failing the nurse's save outright, fall back to updating
                # the record that already exists with this screening_id.
                existing = get_accessible_screening_query(db, current_user).filter(
                    Screening.screening_id == screening_id
                ).first()
                if existing is not None:
                    return update_screening(
                        screening_id=screening_id,
                        updated_data=screening,
                        db=db,
                        current_user=current_user,
                    )
                # Existing row isn't visible to this user (different site) ?
                # a real, unrecoverable conflict.
                logger.error(f"SCREENING ERROR: {e}")
                raise HTTPException(
                    status_code=409,
                    detail=(
                        f"Screening ID {screening_id} is already in use and "
                        "isn't accessible from your site. Please refresh the "
                        "page and try saving again."
                    ),
                )

            if client_supplied_id or attempt == max_attempts - 1:
                logger.error(f"SCREENING ERROR: {e}")
                raise HTTPException(
                    status_code=400,
                    detail="Couldn't save this screening due to a conflicting record. Please refresh the page and try again.",
                )
            last_error = e
            continue  # retry with a freshly generated id
        except Exception as e:
            db.rollback()
            logger.error(f"SCREENING ERROR: {e}")
            raise HTTPException(
                status_code=400,
                detail="Something went wrong while saving this screening. Please try again, and contact support if the problem continues.",
            )

    # Should be unreachable (loop always returns or raises), but just in case:
    raise HTTPException(
        status_code=400,
        detail="Something went wrong while saving this screening. Please try again, and contact support if the problem continues.",
    )

@app.put("/screenings/{screening_id}", response_model=ScreeningClinicalOut)
def update_screening(
    screening_id: str,
    updated_data: ScreeningCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ensure_same_site(updated_data.site_name, current_user)
    entry = get_accessible_screening_query(db, current_user).filter(
        Screening.screening_id == screening_id
    ).first()

    if not entry:
        raise HTTPException(status_code=404, detail="Screening not found")

    try:
        old_snapshot = row_snapshot(entry)
        update_data = updated_data.model_dump(exclude_unset=True)
        update_data.pop("screening_id", None)
        _guard_completion_flags_on_partial_update(update_data)
        refuse_trial_run_consent(update_data.get("consent_given"))
        # Consent rules once Form A is saved (pregnancy_followup.py, PI 2026-10-20)
        if "consent_given" in update_data:
            _screened_on = entry.screening_datetime or entry.created_at
            _consent_err = consent_change_error(
                entry.consent_given, update_data.get("consent_given"),
                bool(entry.explicitly_saved),
                is_superadmin(current_user) or (current_user.role or "").lower() == ROLE_SITE_PI,
                ga_today_days(entry.gestation_weeks, entry.gestation_days,
                              _screened_on.date() if _screened_on else None, date.today()),
            )
            if _consent_err:
                raise HTTPException(status_code=422, detail=_consent_err)

        # Exclusion Yes after consent: the consent is locked (exclusion_after_consent.py)
        _locked = exclusion_after_consent.consent_lock_error(entry, update_data)
        if _locked:
            raise HTTPException(status_code=422, detail=_locked)
        # Which exclusions may be recorded after consent, anomaly known before birth (PI 2026-12-27)
        _after = exclusion_after_consent.after_consent_error(
            entry, update_data, exclusion_after_consent.has_form_b(db, entry.screening_id))
        if _after:
            raise HTTPException(status_code=422, detail=_after)

        # FIX: same reasoning as create_screening above ? don't trust the
        # client's site_id, derive it from site_name server-side so an
        # update can't silently corrupt an existing record's site_id to
        # something inconsistent with its own already-assigned prefix.
        if "site_name" in update_data:
            canonical_site_id = CANONICAL_SITE_ID_MAP.get((update_data["site_name"] or "").strip())
            if canonical_site_id:
                update_data["site_id"] = canonical_site_id

        pii_payload = extract_screening_pii(update_data)
        for field in SCREENING_PII_FIELDS:
            update_data.pop(field, None)

        if pii_payload:
            _stored_pii = db.query(ParticipantPII).filter(ParticipantPII.screening_id == screening_id).first()
            require_valid_identity(entry.site_name or updated_data.site_name, pii_payload,
                                   stored_values(_stored_pii, SCREENING_PII_FIELDS))
            refuse_duplicate_identifiers(
                db,
                entry.site_name or updated_data.site_name,
                pii_payload.get("maternal_uid"),
                pii_payload.get("hospital_admission_number"),
                exclude_screening_id=screening_id,
            )
            upsert_participant_pii(
                db,
                enrollment_id=entry.enrollment_id or updated_data.enrollment_id,
                screening_id=screening_id,
                site_name=entry.site_name or updated_data.site_name,
                **pii_payload,
            )

        for key, value in update_data.items():
            setattr(entry, key, value)

        mirror_consent_signature_fields(entry)

        # FIX: screening_status was only ever computed once, at creation
        # (compute_screening_status() call in create_screening). Every
        # subsequent update ? including the nurse finishing the form after
        # an early/incomplete autosave ? applied field changes but left
        # the ORIGINAL status frozen. A screening whose first autosave fired
        # before gestation_weeks/consent were filled in would get stuck
        # showing "Screen Failure"/"Not Eligible" forever, even once fully
        # and correctly completed as eligible. Recompute on every save.
        entry.screening_status = compute_screening_status(entry)
        require_ga_in_inclusion_window(entry)

        clear_screening_pii_columns(entry)
        stamp_updated(entry, current_user)

        changer = current_user.full_name or current_user.username
        old_d, new_d = snapshot_diff(old_snapshot, row_snapshot(entry))
        if update_data.get("explicitly_saved") is True:
            record_audit(
                db,
                user_id=current_user.id,
                username=changer,
                action="SAVE",
                table_name="screenings",
                record_id=entry.id,
                enrollment_id=entry.enrollment_id,
                screening_id=screening_id,
                old_values=old_d,
                new_values=new_d,
            )
        else:
            record_audit(
                db,
                user_id=current_user.id,
                username=changer,
                action="UPDATE",
                table_name="screenings",
                record_id=entry.id,
                enrollment_id=entry.enrollment_id,
                screening_id=screening_id,
                old_values=old_d,
                new_values=new_d,
            )
        if not entry.screening_id:
            raise HTTPException(status_code=400, detail="Screening ID lost")

        # Link a same-CR Gestation Log entry (ga_log_link.py)
        link_screening_to_log(db, entry.screening_id, entry.site_name)
        db.commit()
        db.refresh(entry)

        return entry

    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        logger.error(f"SCREENING UPDATE ERROR: {e}")
        raise HTTPException(
            status_code=400,
            detail="Something went wrong while saving this screening. Please try again, and contact support if the problem continues.",
        )

@app.delete("/screenings/{id}")
def delete_screening(
    id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    # Deleting is for the Global PI, Site PIs and Site Scientists only
    # (access hierarchy SOP change 4); nurses enter data but cannot delete.
    if not (is_superadmin(current_user) or (current_user.role or "").lower() in {ROLE_SITE_PI, ROLE_SITE_SCIENTIST}):
        raise HTTPException(status_code=403, detail=("Only the Site PI, Site Scientist, Project Scientist or "
                                                     "Global PI can delete a record."))
    entry = get_accessible_screening_query(db, current_user).filter(Screening.id == id).first()
    if not entry:
        raise HTTPException(status_code=404, detail="Screening entry not found")

    try:
        old_snapshot = row_snapshot(entry)
        soft_delete_record(entry, current_user)
        record_audit(
            db,
            user_id=current_user.id,
            username=current_user.username,
            action="SOFT_DELETE",
            table_name="screenings",
            record_id=entry.id,
            enrollment_id=entry.enrollment_id,
            screening_id=entry.screening_id,
            old_values=old_snapshot,
            new_values=row_snapshot(entry),
        )
        db.commit()
        return {"message": f"Entry with ID {id} soft-deleted (audit trail preserved)"}

    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=f"Error: {str(e)}")

@app.post("/import-from-firebase/")
def import_from_firebase(
    data: FirebaseScreeningImportCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    ensure_same_site(data.site_name, current_user)
    form_a = data.model_dump()
    screening_id = form_a.get("screening_id")

    existing = db.query(Screening).filter(
        Screening.screening_id == screening_id
    ).first()

    if existing:
        return {"message": "Already exists"}

    pii_payload = extract_screening_pii(form_a)
    new_entry = Screening(
        screening_id=screening_id,
        site_name=form_a.get("site_name"),
        site_id=form_a.get("site_id"),
        screened_by=form_a.get("screened_by"),
        gestation_weeks=form_a.get("gestation_weeks"),
        gestation_days=form_a.get("gestation_days"),
        expected_delivery_date=form_a.get("expected_delivery_date"),
        exclusion_present=form_a.get("exclusion_present"),
        exclusion_reasons=form_a.get("exclusion_reasons"),
        consent_given=form_a.get("consent_given"),
        consent_taken_by=form_a.get("consent_taken_by"),
        relationship_to_participant=form_a.get("relationship_to_participant"),
        relationship_other=form_a.get("relationship_other"),
        reason_not_approached=form_a.get("reason_not_approached"),
        screening_datetime=datetime.now(),
        created_at=datetime.now(),
        screening_status="Pending"
    )

    if pii_payload:
        upsert_participant_pii(
            db,
            screening_id=screening_id,
            site_name=form_a.get("site_name"),
            **pii_payload,
        )

    db.add(new_entry)
    db.commit()

    return {"message": "Imported successfully"}

@app.get("/screenings/by-screening-id/{screening_id}", response_model=ScreeningClinicalOut)
def get_screening_by_screening_id(
    screening_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    entry = get_accessible_screening_query(db, current_user).filter(
        Screening.screening_id == screening_id
    ).first()

    if not entry:
        raise HTTPException(status_code=404, detail="Screening not found")

    heal_screening_status(entry, db)
    mirror_consent_signature_fields(entry)
    return _annotate_screening(db, entry)

@app.get("/screenings/{screening_id}/babies")
def list_babies_of_screening(
    screening_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Every baby (Form B) of one mother, baby 1 first (twins: babies.py)."""
    entry = get_accessible_screening_query(db, current_user).filter(
        Screening.screening_id == screening_id
    ).first()
    if not entry:
        raise HTTPException(status_code=404, detail="Screening not found")
    rows = babies_of(db, screening_id)
    total = max([b.number_of_babies or 1 for b in rows] + [1])
    # What the logs say (Form B prefills from them; Log of All Births first)
    logged = [n for (n,) in db.query(BirthLogEntry.multiple_birth_count)
              .filter(BirthLogEntry.matched_screening_id == screening_id).all() if n]
    # Pregnancy as entered in the Gestation Log itself (Form C 14 locks
    # "Multiple pregnancy" on a singleton entry, PI 2026-12-08).
    ga_row = (db.query(GACheckEntry.number_of_fetuses)
              .filter(GACheckEntry.screening_id == screening_id)
              .order_by(GACheckEntry.id.desc()).first())
    return {
        "screening_id": screening_id,
        "number_of_babies": total,
        "log_of_births_babies": max(logged) if logged else None,
        "pregnancy_babies": entry.number_of_fetuses,   # Gestation Log -> Form A
        "gestation_log_babies": ga_row[0] if ga_row else None,
        "babies": [{
            "enrollment_id": b.enrollment_id,
            "baby_number": baby_no(b),
            "number_of_babies": b.number_of_babies or total,
            "label": baby_label(baby_no(b), total),
            "randomised": b.randomised,
            "required_resuscitation": b.required_resuscitation,
            "randomised_in_error": randomised_in_error.is_in_error(b),
            "date_of_birth": b.date_of_birth,
            "is_complete": b.is_complete,
        } for b in rows],
    }


@app.get("/screenings/by-enrollment/{enrollment_id}", response_model=ScreeningClinicalOut)
def get_screening_by_enrollment(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    mother = screening_for_enrollment(db, enrollment_id)   # twin 2 too (babies.py)
    entry = get_accessible_screening_query(db, current_user).filter(
        Screening.screening_id == mother.screening_id
    ).first() if mother else None

    if not entry:
        raise HTTPException(status_code=404, detail="Screening not found")

    heal_screening_status(entry, db)
    mirror_consent_signature_fields(entry)
    return _annotate_screening(db, entry)

# ============================================================================
# FORM B  -  BIRTH RESUSCITATION ENDPOINTS
# ============================================================================

def _assert_baby_uid_unique(
    db: Session,
    baby_uid: str | None,
    screening_id: str | None,
    enrollment_id: str | None,
) -> None:
    conflict = find_baby_uid_conflict(db, baby_uid, screening_id, enrollment_id)
    if conflict:
        uid = (baby_uid or "").strip()
        raise HTTPException(
            status_code=409,
            detail=baby_uid_conflict_message(uid, conflict),
        )


def _ensure_screening_id_site_access(
    screening_id: str,
    db: Session,
    current_user: User,
) -> None:
    prefix = (screening_id or "").strip().split("-", 1)[0] if "-" in (screening_id or "") else None
    if not prefix:
        raise HTTPException(
            status_code=422,
            detail="screening_id must include a site prefix (e.g. 01-0001)",
        )
    screening = db.query(Screening).filter(Screening.screening_id == screening_id).first()
    if screening:
        ensure_same_site(screening.site_name, current_user)
    elif not is_global(current_user):
        expected = CANONICAL_SITE_ID_MAP.get((current_user.site_name or "").strip())
        if expected and prefix != expected:
            raise HTTPException(status_code=403, detail="Screening ID does not belong to your site")


@app.get("/birth-resuscitation/check-enrollment-id")
def check_enrollment_id_duplicate(
    enrollment_id: str,
    screening_id: str,
    baby_number: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Live duplicate check when nurse types Enrollment ID on Form B.

    Also says when the number is not next for its blender series (PI
    2026-12-08: out_of_sequence, expected, sequence_message), for the nurse
    to check; it does not block saving.
    """
    eid = (enrollment_id or "").strip().upper()
    if not eid or eid.startswith("NR-"):
        return {"duplicate": False}
    _ensure_screening_id_site_access(screening_id, db, current_user)
    conflict = find_enrollment_id_conflict(db, eid, screening_id)
    if not conflict:
        return {
            "duplicate": False,
            **enrollment_sequence_check(db, eid, screening_id, baby_number),
        }
    return {
        "duplicate": True,
        "screening_id": conflict.screening_id,
        "message": enrollment_id_conflict_message(eid, conflict),
    }


@app.get("/birth-resuscitation/next-enrollment-id")
def next_enrollment_id_for_series(
    series: str,
    screening_id: str,
    baby_number: Optional[int] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Next Enrollment ID for a blender series ("01-D"), shown on Form B as
    soon as the nurse has typed the letter (PI 2026-12-08). Only for the
    screening's own site."""
    _ensure_screening_id_site_access(screening_id, db, current_user)
    ser = (series or "").strip().upper()
    if ser[:2] != (site_prefix_from_screening_id(screening_id) or ""):
        return {}
    return next_enrollment_for_series(db, ser, screening_id, baby_number)


@app.get("/birth-resuscitation/check-baby-uid")
def check_baby_uid_duplicate(
    baby_uid: str,
    screening_id: str,
    enrollment_id: Optional[str] = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Live duplicate check for Form B — same site prefix, different enrollment/screening."""
    uid = (baby_uid or "").strip()
    if not uid:
        return {"duplicate": False}
    _ensure_screening_id_site_access(screening_id, db, current_user)
    conflict = find_baby_uid_conflict(db, uid, screening_id, enrollment_id)
    if not conflict:
        return {"duplicate": False}
    return {
        "duplicate": True,
        "screening_id": conflict.screening_id,
        "enrollment_id": conflict.enrollment_id,
        "message": baby_uid_conflict_message(uid, conflict),
    }


# Never cleared through cleared_fields: ids, twin numbering, completion flags,
# the randomised-in-error answer (its own rules), and identity (PII) fields.
FORM_B_NEVER_CLEAR = {
    "screening_id", "enrollment_id", "baby_number", "number_of_babies",
    "explicitly_saved", "is_complete", "blender_activated", "blender_letter",
    "cleared_fields",
}


def check_birth_time_change(db: Session, screening_id, new_dob, new_tob, old=None) -> None:
    """422 when a CHANGED date / time of birth is in the future or before the
    Form A screening (birth_time_rules.py). old: the stored Form B row."""
    old_dob = getattr(old, "date_of_birth", None)
    old_tob = getattr(old, "time_of_birth", None)
    dob = new_dob if new_dob is not None else old_dob
    tob = new_tob if new_tob is not None else old_tob
    if (dob, tob) == (old_dob, old_tob):
        return
    scr = (db.query(Screening).filter(Screening.screening_id == screening_id).first()
           if screening_id else None)
    err = birth_time_error(dob, tob, getattr(scr, "screening_datetime", None), clinical_now())   # IST even on a UTC server
    if err:
        raise HTTPException(status_code=422, detail=err)


def clear_form_b_fields(entry, names) -> None:
    """Empty the Form B answers the web form says it cleared (schemas.py
    cleared_fields). Saves skip None so a tablet half-save cannot wipe the
    other half; this list is how a nurse removes a wrong answer, e.g. SpO2
    at 5 min, or the transfusion method after Placental transfusion -> No."""
    for name in names or []:
        if (name in BirthResuscitationCreate.model_fields and name not in FORM_B_NEVER_CLEAR
                and name not in BIRTH_PII_FIELDS and hasattr(entry, name)):
            setattr(entry, name, None)


@app.post("/birth-resuscitation/", response_model=BirthResuscitationOut)
@versioned
def create_birth_resuscitation(
    data: BirthResuscitationCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    # FIX: this endpoint had NO response_model, unlike its own GET/PUT
    # siblings (both use response_model=BirthResuscitationOut). Without one,
    # FastAPI falls back to serializing the raw SQLAlchemy object directly
    # instead of going through the Pydantic schema ? unreliable, and the
    # likely cause of the frontend's "Enrollment ID not saved" error: the
    # record really was saved, but res.data.enrollment_id came back
    # missing/malformed from this endpoint's response, so the browser never
    # got the ID to store for the next screen.
    _check_baby_number(data.baby_number, data.number_of_babies)
    enrollment_id = resolve_birth_enrollment_id(data)
    require_enrollment_access(enrollment_id, db, current_user)
    guard_form_save(db, BirthResuscitation, enrollment_id, row_base, "Form B", data=data, user=current_user, none_is_skip=True)
    require_valid_enrollment_id_format(enrollment_id)
    require_eligible_screening_for_form_b(db, data.screening_id,
                                          stillbirth_form_b=initial_steps_not_done.is_stillbirth_form_b(data))
    # Re-bind so payload / DB row use the resolved id (incl. NR- placeholders).
    data = data.model_copy(update={"enrollment_id": enrollment_id})
    this_baby = baby_no(data.baby_number)
    eid_conflict = find_enrollment_id_conflict(db, enrollment_id, data.screening_id)
    if eid_conflict:
        raise HTTPException(
            status_code=409,
            detail=enrollment_id_conflict_message(enrollment_id, eid_conflict),
        )
    _assert_baby_uid_unique(db, data.baby_uid, data.screening_id, enrollment_id)
    prior = (db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == enrollment_id).first()
             or next((b for b in babies_of(db, data.screening_id) if baby_no(b) == this_baby), None))
    data = _apply_in_error_rules(data, prior, enrollment_id, current_user)
    check_birth_time_change(db, data.screening_id or getattr(prior, "screening_id", None),
                            data.date_of_birth, data.time_of_birth, prior)
    # FIX: this had no try/except at all. enrollment_id is typed in by hand
    # on Form B (there's no backend generator for it, unlike screening_id),
    # and birth_resuscitation.enrollment_id IS unique at the DB level ? so a
    # nurse typing an enrollment_id that's already in use used to crash with
    # an unhandled 500 / raw psycopg2 traceback, the exact same failure mode
    # the screening_id bug had. Now it's caught and returned as a clear 409.
    try:
        cleared = data.cleared_fields
        payload = split_and_store_pii(
            db,
            data.model_dump(exclude_unset=True, exclude={"cleared_fields"}),
            BIRTH_PII_FIELDS,
            enrollment_id=enrollment_id,
            # twin 2+ keeps its own identity row (babies.py)
            screening_id=data.screening_id if this_baby == 1 else None,
            site_name=site_for_enrollment(db, enrollment_id) or _screening_site(db, data.screening_id),
        )
        existing = (
            db.query(BirthResuscitation)
            .filter(BirthResuscitation.enrollment_id == enrollment_id)
            .first()
        )
        if (existing and existing.screening_id == data.screening_id
                and data.baby_number is not None and baby_no(existing) != this_baby):
            raise HTTPException(
                status_code=409,
                detail=(f"Enrollment ID '{enrollment_id}' is already baby {baby_no(existing)} of this mother "
                        f"(screening {data.screening_id}). Each baby needs its own enrollment ID."),
            )
        if not existing and data.screening_id:
            # Same mother + same baby number = the same baby (twins: babies.py)
            same_baby = [b for b in babies_of(db, data.screening_id) if baby_no(b) == this_baby]
            if same_baby:
                prior = same_baby[0]
                if data.randomised is False or data.required_resuscitation is False:
                    # Non-randomised / no-PPV re-save: keep the placeholder aligned.
                    existing = prior
                elif (prior.enrollment_id or "").upper().startswith("NR-") and not _has_later_forms(db, prior.enrollment_id):
                    # Saved as not randomised first, now randomised with its own id.
                    existing = prior
                else:
                    raise HTTPException(
                        status_code=409,
                        detail=(f"Baby {this_baby} of mother {data.screening_id} is already saved as "
                                f"{prior.enrollment_id}. For a twin or triplet, choose the next baby number "
                                "(\"Add baby\" on Form B); to correct this baby, open its own Form B."),
                    )
        if existing:
            # CRITICAL FIX: previously, ANY existing record with this
            # enrollment_id got overwritten with the incoming data ?
            # including its screening_id and baby_uid. That's correct
            # ONLY if this is the same save retrying (same screening_id).
            # If a DIFFERENT patient's screening_id shows up here, this is
            # a genuine typo colliding with someone else's enrollment_id,
            # and blindly overwriting silently destroyed the first
            # patient's entire clinical record with no error to anyone ?
            # confirmed by direct reproduction: Patient A's record
            # (screening_id, baby_uid, all fields) was completely replaced
            # by Patient B's data, with a 200 OK response giving no
            # indication anything was wrong.
            if existing.screening_id and data.screening_id and existing.screening_id != data.screening_id:
                raise HTTPException(
                    status_code=409,
                    detail=(
                        f"Enrollment ID '{data.enrollment_id}' is already used by a "
                        f"different patient (screening {existing.screening_id}). "
                        "Please double-check the enrollment ID and try again."
                    ),
                )
            payload.pop("enrollment_id", None)
            # Keep placeholder NR- ids aligned when matched by screening_id.
            if existing.enrollment_id != enrollment_id:
                existing.enrollment_id = enrollment_id
            for key, value in payload.items():
                # Skip None so partial mobile Form B / Form C saves do not
                # wipe the other half of the birth_resuscitation record.
                if value is None:
                    continue
                setattr(existing, key, value)
            clear_form_b_fields(existing, cleared)

            db.commit()
            db.refresh(existing)

            # Always link screening ↔ birth row (randomised OR NR- placeholder)
            # so web Form B can reload mobile-synced data.
            link_screening_enrollment(
                db, existing.screening_id, existing.enrollment_id, existing.baby_number
            )
            _sync_number_of_babies(db, existing.screening_id, data.number_of_babies)
            _sync_day1_date(db, existing.enrollment_id, dob=existing.date_of_birth, tob=existing.time_of_birth)
            _sync_stillbirth_outcome(db, existing.screening_id, current_user)

            return existing

        entry = BirthResuscitation(**payload)
        db.add(entry)
        db.commit()
        db.refresh(entry)

        # Always write enrollment_id back to screenings (incl. NR- ids from
        # mobile / not-randomised / no-PPV saves) so Form B reopen works.
        link_screening_enrollment(db, entry.screening_id, entry.enrollment_id, entry.baby_number)
        _sync_number_of_babies(db, entry.screening_id, data.number_of_babies)
        _sync_day1_date(db, entry.enrollment_id, dob=entry.date_of_birth, tob=entry.time_of_birth)
        _sync_stillbirth_outcome(db, entry.screening_id, current_user)

        return entry

    except IntegrityError as e:
        db.rollback()
        if "enrollment_id" in str(e).lower():
            raise HTTPException(
                status_code=409,
                detail=f"Enrollment ID '{data.enrollment_id}' is already in use by "
                       f"another patient. Please double-check and use a different ID.",
            )
        logger.error(f"BIRTH RESUSCITATION ERROR: {e}")
        raise HTTPException(status_code=400, detail=f"Error: {str(e)}")

@app.get("/birth-resuscitation/{enrollment_id}", response_model=BirthResuscitationOut)
def get_birth_resuscitation(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    entry = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )

    if not entry:
        raise HTTPException(status_code=404, detail="Birth Resuscitation not found")

    record_dict = {col.name: getattr(entry, col.name) for col in entry.__table__.columns}
    record_dict["row_version"] = row_version(entry)
    # original_gestation_* is always Form B GA (the stored BirthResuscitation values).
    # Form B UI must bind to original_* -- never to gestation_weeks/days after overlay.
    record_dict["original_gestation_weeks"] = entry.gestation_weeks
    record_dict["original_gestation_days"] = entry.gestation_days

    form_d = (
        db.query(PostnatalDay1)
        .filter(PostnatalDay1.enrollment_id == enrollment_id)
        .first()
    )
    from gestation_at_birth import ga_at_birth

    eff_w, eff_d, eff_src = ga_at_birth(entry, form_d)
    if eff_w is not None:
        record_dict["gestation_weeks"] = eff_w
        record_dict["gestation_days"] = eff_d
        record_dict["gestation_source"] = eff_src
    else:
        record_dict["gestation_source"] = "Form B screening"

    # Reattach Form A identity for B1 fields 2/3/5 (stored only in participant_pii).
    try:
        site = site_for_enrollment(db, enrollment_id) or (
            db.query(Screening.site_name)
            .filter(Screening.screening_id == entry.screening_id)
            .scalar()
            if entry.screening_id else None
        )
        if can_view_pii_for_site(current_user, site):
            pii = get_pii_for_participant(
                db,
                enrollment_id=enrollment_id,
                screening_id=entry.screening_id,
            )
            if pii:
                if pii.maternal_uid:
                    record_dict["maternal_uid"] = pii.maternal_uid
                if pii.mother_first_name:
                    record_dict["mother_name_first"] = pii.mother_first_name
                if pii.mother_surname:
                    record_dict["mother_name_surname"] = pii.mother_surname
                contact_m = pii.mother_contact or pii.contact_mother
                contact_h = pii.husband_contact or pii.contact_husband
                if contact_m:
                    record_dict["contact_mother"] = contact_m
                if contact_h:
                    record_dict["contact_husband"] = contact_h
    except Exception:
        # Never fail the clinical GET if PII decrypt/auth fails — Form B
        # still loads; identity fields stay blank and the UI can retry PII.
        pass

    # The helper pages read b.discharge_date from this response to stop
    # requiring days after discharge, but it was never included - the date
    # lives on Form H (PATCH /enrollment/{id}/discharge writes it there).
    # A death counts too, with or without a Form H date (stay_end.py).
    end = stay_end(db, enrollment_id)
    record_dict["discharge_date"] = end["date"] if end else None
    record_dict["died"] = bool(end and end["died"])
    record_dict["death_time"] = end["time"] if end else None

    return record_dict

@app.put("/birth-resuscitation/{enrollment_id}", response_model=BirthResuscitationOut)
@versioned
def update_birth_resuscitation(
    enrollment_id: str,
    updated_data: BirthResuscitationCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(enrollment_id, db, current_user)
    guard_form_save(db, BirthResuscitation, enrollment_id, row_base, "Form B", data=updated_data, user=current_user, none_is_skip=True)
    require_valid_enrollment_id_format(enrollment_id)
    entry = db.query(BirthResuscitation).filter(
        BirthResuscitation.enrollment_id == enrollment_id
    ).first()

    if not entry:
        raise HTTPException(status_code=404, detail="Not found")
    require_eligible_screening_for_form_b(db, entry.screening_id or updated_data.screening_id,
                                          stillbirth_form_b=initial_steps_not_done.is_stillbirth_form_b(updated_data))

    # FIX: same class of bug as create_birth_resuscitation (see its comments) —
    # this PUT is looked up by enrollment_id ALONE, with no check that the
    # screening_id in the incoming save actually belongs to the same patient
    # as the row already stored under that enrollment_id. If a nurse working
    # on a DIFFERENT patient's Form B ends up saving under an enrollment_id
    # that's already in use (e.g. a typo, or a stale "already have a birth
    # record" flag in the browser causing a PUT instead of a POST), this used
    # to silently overwrite the first patient's screening_id and merge their
    # records — which is exactly what produced two screenings sharing one
    # enrollment_id, with the second patient's later forms appearing
    # pre-filled with the first patient's data. Block it with a clear 409
    # instead, matching the POST endpoint's guard.
    if (
        entry.screening_id
        and updated_data.screening_id
        and entry.screening_id != updated_data.screening_id
    ):
        raise HTTPException(
            status_code=409,
            detail=(
                f"Enrollment ID '{enrollment_id}' is already used by a "
                f"different patient (screening {entry.screening_id}). "
                "Please double-check the enrollment ID and try again."
            ),
        )

    new_baby = updated_data.baby_number if updated_data.baby_number is not None else entry.baby_number
    _check_baby_number(
        new_baby,
        updated_data.number_of_babies if updated_data.number_of_babies is not None else entry.number_of_babies,
    )
    if baby_no(new_baby) != baby_no(entry):
        taken = [b.enrollment_id for b in babies_of(db, entry.screening_id)
                 if b.id != entry.id and baby_no(b) == baby_no(new_baby)]
        if taken:
            raise HTTPException(
                status_code=409,
                detail=f"Baby {baby_no(new_baby)} of this mother is already saved as {taken[0]}.",
            )

    updated_data = _apply_in_error_rules(updated_data, entry, enrollment_id, current_user)
    check_birth_time_change(db, entry.screening_id or updated_data.screening_id,
                            updated_data.date_of_birth, updated_data.time_of_birth, entry)
    try:
        update_data = updated_data.model_dump(exclude_unset=True, exclude={"cleared_fields"})
        update_data.pop("enrollment_id", None)
        _guard_completion_flags_on_partial_update(update_data)
        update_data = split_and_store_pii(
            db,
            update_data,
            BIRTH_PII_FIELDS,
            enrollment_id=enrollment_id,
            # twin 2+ keeps its own identity row (babies.py)
            screening_id=updated_data.screening_id if baby_no(new_baby) == 1 else None,
            site_name=site_for_enrollment(db, enrollment_id),
        )

        uid_check = update_data.get("baby_uid", entry.baby_uid)
        _assert_baby_uid_unique(
            db, uid_check, updated_data.screening_id or entry.screening_id, enrollment_id
        )

        for key, value in update_data.items():
            # Skip None so partial mobile Form B / Form C updates do not wipe
            # the other half of the birth_resuscitation record.
            if value is None:
                continue
            setattr(entry, key, value)
        clear_form_b_fields(entry, updated_data.cleared_fields)

        db.commit()
        db.refresh(entry)

        # Keep screenings.enrollment_id in sync for randomised and NR- rows.
        link_screening_enrollment(db, entry.screening_id, entry.enrollment_id, entry.baby_number)
        _sync_number_of_babies(db, entry.screening_id, updated_data.number_of_babies)
        _sync_day1_date(db, entry.enrollment_id, dob=entry.date_of_birth, tob=entry.time_of_birth)
        _sync_stillbirth_outcome(db, entry.screening_id, current_user)

        return entry

    except HTTPException:
        db.rollback()
        raise
    except Exception as e:
        db.rollback()
        raise HTTPException(status_code=400, detail=str(e))

# ============================================================================
# FORM C  -  MATERNAL DETAILS ENDPOINTS
# ============================================================================

def _refuse_form_c_without_ppv(db: Session, enrollment_id: str) -> None:
    """Legacy hook — consented babies fill maternal Form C even when not
    randomised (no PPV / NR- enrollment). Forms D+ stay locked client-side."""
    return


@app.post("/maternal-details/", response_model=MaternalDetailsOut)
@versioned
def create_maternal_details(
    data: MaternalDetailsCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    guard_form_save(db, MaternalDetails, data.enrollment_id, row_base, "Form C", data=data, user=current_user)
    _refuse_form_c_without_ppv(db, data.enrollment_id)
    payload = split_and_store_pii(
        db,
        data.model_dump(exclude_unset=True),
        MATERNAL_PII_FIELDS,
        enrollment_id=data.enrollment_id,
        site_name=site_for_enrollment(db, data.enrollment_id),
    )

    # FIX: this endpoint used to always `db.add(...)` a brand new row, with
    # no check for an existing one ? unlike Form D/E's create endpoints,
    # which both check first. Since maternal_details.enrollment_id also has
    # no unique constraint at the DB level, calling this twice for the same
    # patient (e.g. a network retry, or the frontend's "does this already
    # exist" GET failing so it wrongly falls back to POST) silently created
    # a second, duplicate row instead of erroring OR updating ? the worst
    # kind of bug, because nothing alerts anyone that the data now has two
    # answers. Now it upserts, matching the Form D/E pattern.
    existing = (
        db.query(MaternalDetails)
        .filter(MaternalDetails.enrollment_id == data.enrollment_id)
        .order_by(MaternalDetails.id.desc())
        .first()
    )
    if existing:
        payload.pop("enrollment_id", None)
        for key, value in payload.items():
            if hasattr(existing, key):
                setattr(existing, key, value)
        db.commit()
        db.refresh(existing)
        return existing

    record = MaternalDetails(**payload)
    db.add(record)
    db.commit()
    db.refresh(record)
    return record

@app.put("/maternal-details/{enrollment_id}", response_model=MaternalDetailsOut)
@versioned
def update_maternal_details(
    enrollment_id: str,
    data: MaternalDetailsCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(enrollment_id, db, current_user)
    guard_form_save(db, MaternalDetails, enrollment_id, row_base, "Form C", data=data, user=current_user)
    _refuse_form_c_without_ppv(db, enrollment_id)
    record = (
        db.query(MaternalDetails)
        .filter(MaternalDetails.enrollment_id == enrollment_id)
        .order_by(MaternalDetails.id.desc())
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Maternal details not found")
    update_data = data.model_dump(exclude_unset=True)
    _guard_completion_flags_on_partial_update(update_data)
    payload = split_and_store_pii(
        db,
        update_data,
        MATERNAL_PII_FIELDS,
        enrollment_id=enrollment_id,
        site_name=site_for_enrollment(db, enrollment_id),
    )
    for key, value in payload.items():
        setattr(record, key, value)
    db.commit()
    db.refresh(record)
    return record

@app.get("/maternal-details/{enrollment_id}")
def get_maternal_details(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(MaternalDetails)
        .filter(MaternalDetails.enrollment_id == enrollment_id)
        .order_by(MaternalDetails.id.desc())
        .first()
    )
    if not record:
        return None

    record_dict = {col.name: getattr(record, col.name) for col in record.__table__.columns}
    record_dict["row_version"] = row_version(record)

    # Rejoin all PII fields (address, email, and individual address components)
    PII_REJOIN_FIELDS = ("address", "email_address", "house", "city", "district", "state", "pincode", "landmark")
    if not can_view_pii_for_site(current_user, site_for_enrollment(db, enrollment_id)):
        return record_dict  # identity hidden from roles without PII access (e.g. PTS3)
    try:
        pii_row = db.execute(
            text(f"""
                SELECT {", ".join(PII_REJOIN_FIELDS)}
                FROM participant_pii
                WHERE enrollment_id = :enrollment_id
            """),
            {"enrollment_id": enrollment_id}
        ).mappings().fetchone()

        if pii_row:
            # Raw SQL bypasses the ORM's EncryptedString type, so these need
            # an explicit decrypt (see crypto.py — falls back to the value
            # unchanged if it's still a legacy plaintext row). Named access
            # via .mappings() rather than positional pii_row[N] indices, so
            # a future edit to the SELECT column order can't silently
            # assign one PII field's value to a different field's name.
            for field in PII_REJOIN_FIELDS:
                if pii_row[field]:
                    record_dict[field] = decrypt_value(pii_row[field])
    except Exception as e:
        logger.warning("Could not rejoin PII fields from participant_pii: %s", e)

    return record_dict

# ============================================================================
# FORM D  -  POSTNATAL DAY 1 ENDPOINTS
# ============================================================================

@app.post("/postnatal-day1/", response_model=PostnatalDay1Out)
@versioned
def create_postnatal_day1(
    data: PostnatalDay1Create,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    guard_form_save(db, PostnatalDay1, data.enrollment_id, row_base, "Form D", data=data, user=current_user)
    payload = split_and_store_pii(
        db,
        data.model_dump(exclude_unset=True),
        POSTNATAL_PII_FIELDS,
        enrollment_id=data.enrollment_id,
        site_name=site_for_enrollment(db, data.enrollment_id),
    )

    # Upsert: a retry / stale isRecordSaved can POST again for the same
    # enrollment. postnatal_day1.enrollment_id has no unique constraint, so
    # a blind insert used to create a second row; GET then .first() with no
    # ORDER BY could return the older one and look like data vanished.
    existing = (
        db.query(PostnatalDay1)
        .filter(PostnatalDay1.enrollment_id == data.enrollment_id)
        .order_by(PostnatalDay1.id.desc())
        .first()
    )
    if existing:
        payload.pop("enrollment_id", None)
        for key, value in payload.items():
            if hasattr(existing, key):
                setattr(existing, key, value)
        db.commit()
        db.refresh(existing)
        return existing

    record = PostnatalDay1(**payload)
    db.add(record)
    db.commit()
    db.refresh(record)
    return record

@app.get("/postnatal-day1/{enrollment_id}")
@versioned
def get_postnatal_day1(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = db.query(PostnatalDay1).filter(
        PostnatalDay1.enrollment_id == enrollment_id
    ).order_by(PostnatalDay1.id.desc()).first()

    if not record:
        return None

    return record


@app.put("/postnatal-day1/{enrollment_id}")
@versioned
def update_postnatal_day1(
    enrollment_id: str,
    data: PostnatalDay1Create,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(enrollment_id, db, current_user)
    guard_form_save(db, PostnatalDay1, enrollment_id, row_base, "Form D", data=data, user=current_user)
    record = db.query(PostnatalDay1).filter(
        PostnatalDay1.enrollment_id == enrollment_id
    ).order_by(PostnatalDay1.id.desc()).first()

    if not record:
        # No existing record  -  create new one (upsert)
        payload = split_and_store_pii(
            db,
            data.model_dump(),
            POSTNATAL_PII_FIELDS,
            enrollment_id=enrollment_id,
            site_name=site_for_enrollment(db, enrollment_id),
        )
        record = PostnatalDay1(**payload)
        db.add(record)
    else:
        # Update existing record. Only the fields the client sent: the tablet
        # does not send fields it has no screen for (e.g. transferred_out_*,
        # PI 2026-11-04), and a full dump would blank them. The web form sends
        # every field, so clearing one still saves null.
        update_data = data.model_dump(exclude_unset=True)
        _guard_completion_flags_on_partial_update(update_data)
        payload = split_and_store_pii(
            db,
            update_data,
            POSTNATAL_PII_FIELDS,
            enrollment_id=enrollment_id,
            site_name=site_for_enrollment(db, enrollment_id),
        )
        for key, value in payload.items():
            if hasattr(record, key):
                setattr(record, key, value)

    db.commit()
    db.refresh(record)
    return record

# ============================================================================
# FORM E  -  NICU ADMISSION ENDPOINTS
# ============================================================================

def _validate_admission_after_birth(db: Session, enrollment_id: str, admission_datetime):
    """Reject NICU admission date/time earlier than the baby's recorded date/time of birth (Form B)."""
    if admission_datetime is None:
        return
    # Not in the future (audit 2026-12-07: only the web checked it). Only when
    # the time CHANGES, so a record saved before this rule still saves.
    _adm = admission_datetime.replace(tzinfo=None) if admission_datetime.tzinfo else admission_datetime
    _stored = db.query(NICUAdmission.admission_datetime).filter(
        NICUAdmission.enrollment_id == enrollment_id).scalar()
    if _adm != _stored and _adm > clinical_now() + timedelta(minutes=5):
        raise HTTPException(status_code=422, detail="Admission date/time cannot be in the future.")
    birth = db.query(BirthResuscitation).filter(
        BirthResuscitation.enrollment_id == enrollment_id
    ).first()
    if not birth or not birth.date_of_birth:
        return
    birth_dt = datetime.combine(
        birth.date_of_birth,
        birth.time_of_birth if birth.time_of_birth else time(0, 0, 0),
    )
    admission_dt = admission_datetime
    if admission_dt.tzinfo is not None:
        admission_dt = admission_dt.replace(tzinfo=None)
    if admission_dt < birth_dt:
        raise HTTPException(
            status_code=422,
            detail="Admission date/time cannot be before Date & Time of Birth (Form B).",
        )


def _sheet_age_shift(db: Session, enrollment_id: str) -> int:
    """Age in days from a Helper day N = N - 1 + shift. The shift is -1 when
    the first flow sheet is the night before birth (born before 08:00,
    PI 2026-11-30), else 0."""
    br = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == enrollment_id).first()
    if not br or not br.date_of_birth:
        return 0
    return (first_sheet_for(br) - br.date_of_birth).days


def _sync_day1_date(db: Session, enrollment_id: str, *, nicu_record=None, dob=None, tob=None) -> None:
    """day1_date (used throughout main.py for every PMA-checkpoint and
    AE/SAE onset-date calculation) has no nurse-facing field anywhere --
    the DOB/Day1 sync UI built for this (useHelperDobSyncDay1 /
    HelperDobDay1Panel) was never actually wired into any Helper form, web
    or mobile (confirmed 2026-10-02: every live baby had day1_date NULL
    despite daily logs already existing for some of them). Auto-derive it
    from Form B's date_of_birth instead, the moment both the NICU
    admission row and the DOB are known, so nobody has to remember a
    separate step. Never overwrites an already-set value -- a superadmin
    correction via PUT .../day1-date still sticks."""
    nicu_record = nicu_record or (
        db.query(NICUAdmission)
        .filter(NICUAdmission.enrollment_id == enrollment_id)
        .first()
    )
    # PI 2026-11-30: Day 1 date = the FIRST FLOW SHEET (sheet_day.py): the
    # date of birth, or the night sheet before it for a birth before 08:00.
    # A system-set value follows Form B when the time of birth changes; a
    # value set by a person still sticks.
    if not nicu_record:
        return
    system_set = (nicu_record.day1_date_set_by or "").startswith("system")
    if nicu_record.day1_date is not None and not system_set:
        return
    if dob is None or tob is None:
        birth = (
            db.query(BirthResuscitation)
            .filter(BirthResuscitation.enrollment_id == enrollment_id)
            .first()
        )
        dob = dob if dob is not None else (birth.date_of_birth if birth else None)
        tob = tob if tob is not None else (birth.time_of_birth if birth else None)
    if not dob:
        return
    first = first_sheet_date(dob, tob)
    if nicu_record.day1_date == first:
        return
    nicu_record.day1_date = first
    nicu_record.day1_date_set_by = "system (Form B date and time of birth)"
    nicu_record.day1_date_set_at = datetime.utcnow()
    db.commit()


@app.post("/nicu-admission/", response_model=NICUAdmissionOut)
@versioned
def create_nicu_admission(
    data: NICUAdmissionCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    guard_form_save(db, NICUAdmission, data.enrollment_id, row_base, "Form E", data=data, user=current_user)
    _validate_admission_after_birth(db, data.enrollment_id, data.admission_datetime)
    payload = split_and_store_pii(
        db,
        data.model_dump(exclude_unset=True),
        NICU_PII_FIELDS,
        enrollment_id=data.enrollment_id,
        site_name=site_for_enrollment(db, data.enrollment_id),
    )
    
    # Check if record already exists (upsert pattern)
    existing_record = db.query(NICUAdmission).filter(
        NICUAdmission.enrollment_id == data.enrollment_id
    ).first()
    
    if existing_record:
        # Update existing record
        for key, value in payload.items():
            if hasattr(existing_record, key):
                setattr(existing_record, key, value)
        db.commit()
        db.refresh(existing_record)
        _sync_day1_date(db, data.enrollment_id, nicu_record=existing_record)
        return existing_record
    else:
        # Create new record
        record = NICUAdmission(**payload)
        db.add(record)
        db.commit()
        db.refresh(record)
        _sync_day1_date(db, data.enrollment_id, nicu_record=record)
        return record

@app.get("/nicu-admission/{enrollment_id}")
@versioned
def get_nicu_admission(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(NICUAdmission)
        .filter(NICUAdmission.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        return None
    return record


@app.put("/nicu-admission/{enrollment_id}")
@versioned
def update_nicu_admission(
    enrollment_id: str,
    data: NICUAdmissionCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(enrollment_id, db, current_user)
    guard_form_save(db, NICUAdmission, enrollment_id, row_base, "Form E", data=data, user=current_user)
    _validate_admission_after_birth(db, enrollment_id, data.admission_datetime)
    update_data = data.model_dump(exclude_unset=True)
    _guard_completion_flags_on_partial_update(update_data)
    payload = split_and_store_pii(
        db,
        update_data,
        NICU_PII_FIELDS,
        enrollment_id=enrollment_id,
        site_name=site_for_enrollment(db, enrollment_id),
    )
    payload["enrollment_id"] = enrollment_id

    record = db.query(NICUAdmission).filter(
        NICUAdmission.enrollment_id == enrollment_id
    ).first()
    if not record:
        record = NICUAdmission(**payload)
        db.add(record)
        db.commit()
        db.refresh(record)
        _sync_day1_date(db, enrollment_id, nicu_record=record)
        return record

    for key, value in payload.items():
        if hasattr(record, key):
            setattr(record, key, value)
    db.commit()
    db.refresh(record)
    _sync_day1_date(db, enrollment_id, nicu_record=record)
    return record


#  -  Day 1 Date (shared across RespCVNeuro / InfectGIHema / MetabRenalVascEye logs)  -
class Day1DateUpdate(BaseModel):
    day1_date: date


# Nurses may only record Day 1 Date as "today", or as "yesterday" up until
# this local hour. Must match frontend `NICU_DAY_GRACE_HOUR` and the
# helper-form RCN/IGH/MRVE grace constants so "today" never splits.
NICU_DAY_GRACE_HOUR = 8
DAY1_DATE_ENTRY_GRACE_HOUR = NICU_DAY_GRACE_HOUR


def _day1_date_within_allowed_range(value: date) -> bool:
    now = clinical_now()
    today = now.date()
    if value == today:
        return True
    if value == today - timedelta(days=1) and now.hour < DAY1_DATE_ENTRY_GRACE_HOUR:
        return True
    return False


def _day1_date_is_locked(db: Session, enrollment_id: str) -> bool:
    """Day 1 Date locks once any daily log has been entered for this baby,
    since changing it afterwards would reshuffle which days are past/future."""
    if db.query(RespCVNeuroDayLog).filter(
        RespCVNeuroDayLog.enrollment_id == enrollment_id
    ).first():
        return True
    if db.query(InfectGIHemaDayLog).filter(
        InfectGIHemaDayLog.enrollment_id == enrollment_id
    ).first():
        return True
    if db.query(MetabRenalVascEyeDayLog).filter(
        MetabRenalVascEyeDayLog.enrollment_id == enrollment_id
    ).first():
        return True
    return False


@app.get("/nicu-admission/{enrollment_id}/day1-date")
def get_day1_date(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = db.query(NICUAdmission).filter(
        NICUAdmission.enrollment_id == enrollment_id
    ).first()
    day1_date_value = record.day1_date if record else None
    return {
        "day1_date": day1_date_value,
        "day1_date_set_by": record.day1_date_set_by if record else None,
        # Only lock once a date has actually been set — a record with daily
        # data but no Day 1 Date yet (e.g. it was skipped when the day was
        # first saved) must stay editable so a nurse can go back and fill
        # it in, rather than being permanently stuck without one.
        "locked": bool(day1_date_value) and _day1_date_is_locked(db, enrollment_id),
    }


@app.put("/nicu-admission/{enrollment_id}/day1-date")
def update_day1_date(
    enrollment_id: str,
    data: Day1DateUpdate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)

    record = db.query(NICUAdmission).filter(
        NICUAdmission.enrollment_id == enrollment_id
    ).first()
    already_set = bool(record and record.day1_date)

    if already_set and _day1_date_is_locked(db, enrollment_id) and not is_superadmin(current_user):
        raise HTTPException(
            status_code=409,
            detail="Day 1 Date is locked because daily data already exists for this baby.",
        )

    # Superadmin corrections (explicit unlock) are allowed to set any date;
    # everyday entry by nurses is restricted to today / yesterday-before-8am
    # so the date can't be fat-fingered to some unrelated day.
    if not is_superadmin(current_user) and not _day1_date_within_allowed_range(data.day1_date):
        raise HTTPException(
            status_code=400,
            detail=(
                "Day 1 Date can only be set to today's date, or yesterday's "
                f"date before {DAY1_DATE_ENTRY_GRACE_HOUR}:00 AM."
            ),
        )

    if not record:
        record = NICUAdmission(enrollment_id=enrollment_id)
        db.add(record)

    record.day1_date = data.day1_date
    record.day1_date_set_by = getattr(current_user, "username", None)
    record.day1_date_set_at = datetime.utcnow()

    db.commit()
    db.refresh(record)
    return {
        "day1_date": record.day1_date,
        "day1_date_set_by": record.day1_date_set_by,
        "locked": _day1_date_is_locked(db, enrollment_id),
    }


# ============================================================================
# FORM F  -  NEONATAL MORBIDITIES ENDPOINTS
# ============================================================================

def apply_form_h_changes(db: Session, record, changes: dict) -> None:
    """Form H save rules (audit 2026-12-07). Refuses a discharge / death date
    before birth or in the future, and a time of death in the future or
    before birth, when one of them changes. A time of death is kept only
    under outcome Died: changing the outcome away from Died clears it."""
    old = {k: getattr(record, k, None) for k in ("outcome", "discharge_date", "death_time")}
    new = {k: (changes[k] if k in changes else old[k]) for k in old}
    if "outcome" in changes and new["outcome"] != "Died" and new["death_time"]:
        changes["death_time"] = new["death_time"] = None
    if new != old:
        br = db.query(BirthResuscitation).filter(
            BirthResuscitation.enrollment_id == (record.enrollment_id or changes.get("enrollment_id"))).first()
        err = discharge_error(new["outcome"], new["discharge_date"], new["death_time"],
                              br.date_of_birth if br else None,
                              br.time_of_birth if br else None, clinical_now())
        if err:
            raise HTTPException(status_code=422, detail=err)
    for key, value in changes.items():
        if hasattr(record, key) and key not in ("enrollment_id", "oxygen_exposure", "oxygen_exposure_hours",
                                                 "oxygen_exposure_above_air"):
            setattr(record, key, value)
    # Q49 Integrated Oxygen Exposure comes from the Form J sheets, never from
    # the page (2026-12-17). A record whose baby has no FiO2 hours logged keeps
    # what it had (an old hand-typed value stays readable).
    parts = form_h_oxygen_exposure(db, record.enrollment_id or changes.get("enrollment_id"))
    if parts is not None:
        record.oxygen_exposure = parts["total"]
        record.oxygen_exposure_hours = parts["hours"]
        record.oxygen_exposure_above_air = parts["above_air"]


def form_h_oxygen_exposure(db: Session, enrollment_id):
    fio2 = (db.query(FiO2AUC).filter(FiO2AUC.enrollment_id == enrollment_id)
            .order_by(FiO2AUC.created_at.desc()).first()) if enrollment_id else None
    return oxygen_exposure_parts(fio2.fio2_logs) if fio2 else None


@app.get("/neonatal-morbidities/oxygen-exposure/{enrollment_id}")
def get_form_h_oxygen_exposure(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Q49 as the server works it out, for the read-only Form H field."""
    require_enrollment_access(enrollment_id, db, current_user)
    fio2 = (db.query(FiO2AUC).filter(FiO2AUC.enrollment_id == enrollment_id)
            .order_by(FiO2AUC.created_at.desc()).first())
    logs = fio2.fio2_logs if fio2 else []
    days = sorted({int(n) for l in (logs or []) if isinstance(l, dict)
                   for n in [_fio2_day_num(l)] if n is not None
                   and oxygen_exposure([l]) is not None})
    parts = oxygen_exposure_parts(logs) or {}
    return {"oxygen_exposure": parts.get("total"), "hours": parts.get("hours"),
            "above_air": parts.get("above_air"), "days": days}


def _fio2_day_num(log):
    try:
        return int(float(str(log.get("day"))))
    except (TypeError, ValueError):
        return None


@app.post("/neonatal-morbidities/", response_model=NeonatalMorbiditiesOut)
@versioned
def create_neonatal_morbidities(
    data: NeonatalMorbiditiesCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    guard_form_save(db, NeonatalMorbidities, data.enrollment_id, row_base, "Form H", data=data, user=current_user)
    # Upsert against the newest row for this enrollment so revisit+save never
    # writes an older duplicate while the UI loads the latest.
    existing = (
        db.query(NeonatalMorbidities)
        .filter(NeonatalMorbidities.enrollment_id == data.enrollment_id)
        .order_by(NeonatalMorbidities.id.desc())
        .first()
    )
    if existing:
        apply_form_h_changes(db, existing, data.model_dump(exclude_unset=True))
        db.commit()
        db.refresh(existing)
        return existing

    record = NeonatalMorbidities(enrollment_id=data.enrollment_id)
    apply_form_h_changes(db, record, data.model_dump())
    db.add(record)
    db.commit()
    db.refresh(record)
    return record

@app.put("/neonatal-morbidities/{enrollment_id}", response_model=NeonatalMorbiditiesOut)
@versioned
def update_neonatal_morbidities(
    enrollment_id: str,
    data: NeonatalMorbiditiesCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(enrollment_id, db, current_user)
    guard_form_save(db, NeonatalMorbidities, enrollment_id, row_base, "Form H", data=data, user=current_user)
    record = (
        db.query(NeonatalMorbidities)
        .filter(NeonatalMorbidities.enrollment_id == enrollment_id)
        .order_by(NeonatalMorbidities.id.desc())
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Record not found ? use POST to create")

    apply_form_h_changes(db, record, data.model_dump(exclude_unset=True))

    db.commit()
    db.refresh(record)
    return record

@app.get("/neonatal-morbidities/{enrollment_id}", response_model=list[NeonatalMorbiditiesOut])
@versioned
def get_neonatal_morbidities(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    return (
        db.query(NeonatalMorbidities)
        .filter(NeonatalMorbidities.enrollment_id == enrollment_id)
        .order_by(NeonatalMorbidities.id.asc())
        .all()
    )


def _evidence_yes(logs, helper, checks):
    """First helper day that makes a Form H answer Yes.

    checks is a list of (field, predicate). Used by the live Form H note
    so a nurse can see which helper and which day disagree with her answer.
    """
    out = {}
    for field, pred in checks:
        days = []
        for row in logs or []:
            day = getattr(row, "nicu_day", None)
            try:
                hit = bool(pred(row))
            except Exception:
                hit = False
            if hit and day is not None:
                try:
                    n = int(day)
                except (TypeError, ValueError):
                    continue
                if n >= 1:
                    days.append(n)
        if days:
            out[field] = {"helper": helper, "day": min(days), "value": "Yes"}
    return out


@app.get("/neonatal-morbidities/vascular-access-prefill/{enrollment_id}")
def get_vascular_access_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates the Metab/Renal/Vasc/Eye helper daily logs into Form H's
    Vascular Access section (H10.1/H10.2, CRF #206-216). Unlike most Form H
    domains, every field here is a deterministic day-count or any-day
    boolean — no clinical judgment call needed, which is why this domain
    was picked as the first to auto-fill. The frontend only uses this to
    fill fields the clinician hasn't touched yet; it never overwrites an
    existing value (see the loadExistingFormH/fetchResp ordering bug fixed
    2026-08-22 for why that discipline matters)."""
    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(MetabRenalVascEyeDayLog)
        .filter(MetabRenalVascEyeDayLog.enrollment_id == enrollment_id)
        .all()
    )
    if not logs:
        return {"has_data": False}

    def any_day(attr):
        return any(getattr(l, attr) is True for l in logs)

    def count_days(attr):
        return sum(1 for l in logs if getattr(l, attr) is True)

    return {
        "has_data": True,
        "log_days_count": len(logs),
        "picc": "Yes" if any_day("picc_in_situ") else "No",
        "picc_days": count_days("picc_in_situ"),
        "uvc": "Yes" if any_day("uvc_in_situ") else "No",
        "uvc_days": count_days("uvc_in_situ"),
        "uac": "Yes" if any_day("uac_in_situ") else "No",
        "uac_days": count_days("uac_in_situ"),
        "peripheral_venous": "Yes" if any_day("peripheral_iv") else "No",
        "peripheral_arterial": "Yes" if any_day("peripheral_arterial") else "No",
        "extravasation": "Yes" if any_day("extravasation_injury") else "No",
        # Day logs record only whether a complication happened, not which
        # type (phlebitis/infection) — that detail genuinely needs a
        # clinician's judgment, so this is surfaced as an advisory note in
        # the UI rather than auto-checking a specific complication type.
        "line_complication_any": any_day("line_complication"),
        # Q211 "None" (PI 2026-12-05): True when no day logged a line
        # complication, False when one did (Form H then shows "Answers
        # differ" if None is ticked; the type is still the clinician's call).
        "line_comp_none": not any_day("line_complication"),
        "evidence": _evidence_yes(logs, "Helper 4", [
            ("picc", lambda l: l.picc_in_situ is True),
            ("uvc", lambda l: l.uvc_in_situ is True),
            ("uac", lambda l: l.uac_in_situ is True),
            ("peripheral_venous", lambda l: l.peripheral_iv is True),
            ("peripheral_arterial", lambda l: l.peripheral_arterial is True),
            ("extravasation", lambda l: l.extravasation_injury is True),
        ]),
    }


@app.get("/neonatal-morbidities/metabolic-prefill/{enrollment_id}")
def get_metabolic_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates the Metab/Renal/Vasc/Eye helper daily logs into Form H's
    Metabolic Disturbances section (H4.1, CRF #95-112). The day-log's
    glucose/electrolyte fields are only populated on a day when a reading
    is actually out of range (see MetabRenalVascEyeDayLog's column
    comments), so a non-blank value on any day already means "this
    happened at least once" — sodium/potassium/ionized-calcium values are
    also numerically thresholded here (same cutoffs as the day-log
    comments) to split into the hypo-/hyper- checkboxes Form H uses.

    Glucose (#1/#4) additionally pulls from Minimal Monitoring's 5.3.A
    block (`met_a` in `entries_json`, added 2026-09) — unlike Helper 5's
    own lowest_glucose/highest_glucose columns, which only ever get
    populated when a reading is already abnormal, Minimal Monitoring logs
    every spot glucose reading regardless of value, so each reading is
    numerically thresholded here before being folded into the same
    hypoglycemia_lowest/hyperglycemia_highest pool Helper 5 feeds — same
    "which of these repeated readings is the worst" problem already
    solved for CV's SBP/DBP/MAP, VM/Doppler, and max-direct-bilirubin
    (see get_cv_prefill/get_vm_doppler_prefill/get_bilirubin_prefill).
    Thresholds are the CRF's own hypoglycemia cutoff (<45 mg/dL, matching
    Helper 5's storage convention exactly) and a corrected hyperglycemia
    cutoff of >125 mg/dL — NOT the CRF document's currently-written >180,
    which the PI has confirmed is a documentation error being corrected
    separately. Helper 5 uses the same >125 cutoff so a day log and Form H
    flag the same reading.

    ALP peak / lowest total Ca / lowest phosphorus (#113-115, osteopenia
    lab values) are new here — Helper 5 has never had a source for these
    (its old docstring here said so explicitly), but Minimal Monitoring's
    5.3.B block (`met_b`) records exactly this, multiple times per day.
    Simple running max (ALP) / running min (Ca, phosphorus) across every
    entry from every day, same max/min-ratchet pattern as the other
    Minimal-Monitoring-sourced Form H fields. Osteopenia itself (#112)
    stays sourced from Helper 5's own osteopenia_suspected flag, unchanged
    — a lab value crossing some range doesn't itself diagnose osteopenia,
    that's still a clinical judgment call the day log already captures
    directly.

    Symptom/status detail (#106-111) still has no matching source and is
    never touched here; only fields with a genuine source are returned.
    Same never-overwrite discipline as vascular-access-prefill: the
    frontend only fills fields the clinician hasn't touched yet."""
    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(MetabRenalVascEyeDayLog)
        .filter(MetabRenalVascEyeDayLog.enrollment_id == enrollment_id)
        .all()
    )
    mml_logs = (
        db.query(MinimalMonitoringDayLog)
        .filter(MinimalMonitoringDayLog.enrollment_id == enrollment_id)
        .all()
    )
    if not logs and not mml_logs:
        return {"has_data": False}

    def to_float(v):
        try:
            return float(v)
        except (TypeError, ValueError):
            return None

    def any_day(attr):
        return any(getattr(l, attr) is True for l in logs)

    def count_days(attr):
        return sum(1 for l in logs if getattr(l, attr) is True)

    def numeric_values(attr):
        return [v for v in (to_float(getattr(l, attr)) for l in logs) if v is not None]

    def sum_int(attr):
        total = 0
        for l in logs:
            try:
                total += int(getattr(l, attr) or 0)
            except (TypeError, ValueError):
                pass
        return total

    def mml_numeric_values(block_key, entry_key, legacy_attr):
        """All numeric values ever logged in a Minimal Monitoring
        multi-entry block/field across every day row for this enrollment.
        Rows saved before the multi-entry redesign have no entries_json
        (or an empty block) — those fall back to the row's own legacy
        flat column, the same row_had_entries pattern used everywhere
        else Minimal Monitoring is aggregated."""
        values = []
        seen_entries = set()
        for row in _mml_rows_earliest_first(mml_logs):
            entries = _mml_load_entries(row.entries_json).get(block_key)
            row_had_entries = False
            if isinstance(entries, list) and entries:
                for entry in entries:
                    if not _mml_keep_first_entry(entry, seen_entries):
                        continue
                    raw = (entry or {}).get(entry_key)
                    if raw is None or raw == "":
                        continue
                    val = to_float(raw)
                    if val is not None:
                        values.append(val)
                        row_had_entries = True
            if not row_had_entries:
                legacy_val = to_float(getattr(row, legacy_attr, None))
                if legacy_val is not None:
                    values.append(legacy_val)
        return values

    # Helper 5's boxes are meant to hold only abnormal values, but a nurse
    # can type the day's actual lowest / highest reading (e.g. 82 / 106):
    # apply the same < 45 / > 125 cut-off to them as to DMS readings
    # (PI 2026-11-28; 06-A-010 on training showed hypo 82, hyper 106).
    glucose_low = [v for v in numeric_values("lowest_glucose") if v < 45]
    glucose_high = [v for v in numeric_values("highest_glucose") if v > 125]
    sodium_vals = numeric_values("sodium_value")
    potassium_vals = numeric_values("potassium_value")
    calcium_vals = numeric_values("ionized_calcium_value")

    mm_glucose_all = mml_numeric_values("met_a", "glucose", "glucose")
    glucose_low = glucose_low + [v for v in mm_glucose_all if v < 45]
    glucose_high = glucose_high + [v for v in mm_glucose_all if v > 125]

    def hypo_episodes():
        """Helper 4's count for each day it saved; for a sheet with no saved
        Helper 4 count, the DMS readings < 45 on it. Before, a DMS low with
        Helper 4 not yet saved sent "Yes" with 0 episodes to Form H (PI 2026-12-07)."""
        counted = {l.nicu_day for l in logs if getattr(l, "hypoglycemia_episodes", None) is not None}
        total = sum_int("hypoglycemia_episodes")
        birth = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == enrollment_id).first()
        first = first_sheet_for(birth)
        seen = set()
        for row in _mml_rows_earliest_first(mml_logs):
            try:
                day = (datetime.strptime(str(row.record_date)[:10], "%Y-%m-%d").date() - first).days + 1
            except (TypeError, ValueError):
                day = None
            if day is not None and day in counted:
                continue
            for entry in _mml_load_entries(row.entries_json).get("met_a") or []:
                if not _mml_keep_first_entry(entry, seen):
                    continue
                val = to_float((entry or {}).get("glucose"))
                if val is not None and val < 45:
                    total += 1
        return total

    alp_values = mml_numeric_values("met_b", "alp", "alp")
    calcium_lab_values = mml_numeric_values("met_b", "total_calcium", "total_calcium")
    phosphorus_values = mml_numeric_values("met_b", "phosphorus", "phosphorus")

    return {
        "has_data": True,
        "log_days_count": len(logs),
        "mml_days_count": len(mml_logs),
        "hypoglycemia": "Yes" if glucose_low else "No",
        "hypoglycemia_episodes": hypo_episodes(),
        "hypoglycemia_lowest": min(glucose_low) if glucose_low else None,
        "hypoglycemia_rx": "Yes" if any_day("hypoglycemia_rx") else "No",
        "hypoglycemia_rx_duration": count_days("hypoglycemia_rx"),
        "hyperglycemia": "Yes" if glucose_high else "No",
        "hyperglycemia_highest": max(glucose_high) if glucose_high else None,
        "hyperglycemia_rx": "Yes" if any_day("insulin") else "No",
        "metabolic_acidosis": (
            "Yes" if any(l.metabolic_acidosis is True for l in logs)
            else "No" if any(l.metabolic_acidosis is False for l in logs)
            else None  # unanswered or "Not Recorded / Not Done" — don't treat as No
        ),
        "dyselectrolytemia": "Yes" if (sodium_vals or potassium_vals or calcium_vals) else "No",
        "dyselectro_na": bool(sodium_vals),
        "dyselectro_k": bool(potassium_vals),
        "dyselectro_ca": bool(calcium_vals),
        "hyponatremia": any(v < 135 for v in sodium_vals),
        "hypernatremia": any(v > 142 for v in sodium_vals),
        "hypokalemia": any(v < 3.5 for v in potassium_vals),
        "hyperkalemia": any(v > 6 for v in potassium_vals),
        "hypocalcemia": any(v < 0.9 for v in calcium_vals),
        "hypercalcemia": any(v > 1.2 for v in calcium_vals),
        "osteopenia": "Yes" if any_day("osteopenia_suspected") else "No",
        "alp_peak": max(alp_values) if alp_values else None,
        "lowest_calcium": min(calcium_lab_values) if calcium_lab_values else None,
        "lowest_phosphorus": min(phosphorus_values) if phosphorus_values else None,
        "evidence": _evidence_yes(logs, "Helper 4", [
            ("hypoglycemia_rx", lambda l: l.hypoglycemia_rx is True),
            ("hyperglycemia_rx", lambda l: l.insulin is True),
            ("metabolic_acidosis", lambda l: l.metabolic_acidosis is True),
            ("osteopenia", lambda l: l.osteopenia_suspected is True),
        ]),
    }


@app.get("/neonatal-morbidities/renal-prefill/{enrollment_id}")
def get_renal_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates the Metab/Renal/Vasc/Eye helper daily logs into Form H's
    Renal / AKI section (H7.1, CRF #173-178).

    - aki / aki_dialysis: direct any-day booleans (aki_suspected,
      dialysis_crrt).
    - aki_stage1/2/3: derived from the day log's KDIGO stage string,
      checked against both the current aki_stage column and the legacy
      aki_kdigo_stage column (older records may only have the latter).
    - aki_peak_creatinine: highest creatinine recorded across the
      admission, preferring the current creatinine_value column per row
      and falling back to the legacy numeric creatinine column when that
      row's creatinine_value isn't a parseable number (e.g. "Not Tested").
    - aki_date: earliest NICU day AKI was suspected, converted to a
      calendar date via NICUAdmission.day1_date — only returned when
      day1_date has actually been set for this baby.
    - aki_oliguria: intentionally NEVER auto-filled. The only related
      day-log column (urine_output_low) is explicitly legacy/superseded,
      and computing true oliguria needs a rate threshold against body
      weight that isn't available from this table — always left for
      manual clinical entry."""
    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(MetabRenalVascEyeDayLog)
        .filter(MetabRenalVascEyeDayLog.enrollment_id == enrollment_id)
        .all()
    )
    if not logs:
        return {"has_data": False}

    def to_float(v):
        try:
            return float(v)
        except (TypeError, ValueError):
            return None

    def any_day(attr):
        return any(getattr(l, attr) is True for l in logs)

    def stage_match(stage_num):
        target = f"stage {stage_num}"
        return any(
            (l.aki_stage or "").strip().lower() == target
            or (l.aki_kdigo_stage or "").strip().lower() == target
            for l in logs
        )

    creatinine_values = []
    for l in logs:
        v = to_float(l.creatinine_value)
        if v is None:
            v = l.creatinine
        if v is not None:
            creatinine_values.append(v)

    aki_date = None
    aki_days = [l.nicu_day for l in logs if l.aki_suspected is True]
    if aki_days:
        nicu = (
            db.query(NICUAdmission)
            .filter(NICUAdmission.enrollment_id == enrollment_id)
            .first()
        )
        if nicu and nicu.day1_date:
            aki_date = (nicu.day1_date + timedelta(days=min(aki_days) - 1)).isoformat()

    return {
        "has_data": True,
        "log_days_count": len(logs),
        "aki": "Yes" if any_day("aki_suspected") else "No",
        "evidence": _evidence_yes(logs, "Helper 4", [
            ("aki", lambda l: l.aki_suspected is True),
        ]),
        "aki_date": aki_date,
        "aki_stage1": stage_match(1),
        "aki_stage2": stage_match(2),
        "aki_stage3": stage_match(3),
        "aki_peak_creatinine": max(creatinine_values) if creatinine_values else None,
        "aki_dialysis": "Yes" if any_day("dialysis_crrt") else "No",
    }


# Product label as stored in Minimal Monitoring 5.6.A `heme_a.transfusion_products`
# → Form H *_number key prefix / Helper 4 boolean column.
_MML_HEME_PRODUCTS = (
    ("PRBC", "prbc", "prbc_transfusion"),
    ("Platelets", "platelet", "platelet_transfusion"),
    ("FFP/Cryo", "ffp", "ffp_cryo"),
)


def _mml_parse_leading_number(raw):
    """Same leading-number parse as Fluid Bolus 5.1.B: "2" → 2.0,
    "2 units" → 2.0, blank/non-numeric → None."""
    if raw is None:
        return None
    m = re.match(r"^\s*(\d+(?:\.\d+)?)", str(raw))
    return float(m.group(1)) if m else None


def _mml_rows_earliest_first(rows):
    """Sheet date before the next calendar day, so a corrected reading wins
    over the leftover copy of the same id."""
    return sorted(rows or [], key=lambda r: str(getattr(r, "record_date", "") or ""))


def _mml_keep_first_entry(entry, seen):
    if not isinstance(entry, dict):
        return True
    eid = str(entry.get("id") or "").strip()
    if not eid:
        return True
    if eid in seen:
        return False
    seen.add(eid)
    return True


def _mml_load_entries(entries_json):
    if not entries_json:
        return {}
    try:
        parsed = (
            json.loads(entries_json)
            if isinstance(entries_json, str)
            else entries_json
        )
        return parsed or {}
    except (TypeError, ValueError):
        return {}


def _mml_product_list(raw):
    if raw is None:
        return []
    if isinstance(raw, list):
        return [str(p).strip() for p in raw if p is not None and str(p).strip()]
    if isinstance(raw, str):
        s = raw.strip()
        if not s:
            return []
        return [p.strip() for p in s.split(",") if p.strip()]
    return []


def _mml_heme_a_entries(entries_json):
    heme_a = _mml_load_entries(entries_json).get("heme_a") or []
    return heme_a if isinstance(heme_a, list) else []


def _format_mml_count(total, found):
    if not found:
        return None
    return int(total) if total == int(total) else total


def _sum_minimal_monitoring_transfusions(db, enrollment_id):
    """Sums 5.6.A `heme_a.transfusion_count` across every Minimal
    Monitoring day row for this enrollment, per product.

    A single entry's count is split evenly across the selected products
    (PRBC / Platelets / FFP/Cryo). One product with count 2 contributes 2
    to that product; PRBC + platelets with count 2 contributes 1 each.
    Rows with no entries_json contribute nothing:
    MinimalMonitoringDayLog has only combined `transfusion_products` /
    `transfusion_count` columns, not per-product legacy fields to fall
    back to (unlike fluid_bolus_given)."""
    totals = {"prbc": 0.0, "platelet": 0.0, "ffp": 0.0}
    found = {"prbc": False, "platelet": False, "ffp": False}
    rows = (
        db.query(MinimalMonitoringDayLog)
        .filter(MinimalMonitoringDayLog.enrollment_id == enrollment_id)
        .all()
    )
    seen_entries = set()
    for row in _mml_rows_earliest_first(rows):
        if not row.entries_json:
            continue
        for entry in _mml_heme_a_entries(row.entries_json):
            if not isinstance(entry, dict):
                continue
            if not _mml_keep_first_entry(entry, seen_entries):
                continue
            count = _mml_parse_leading_number(entry.get("transfusion_count"))
            if count is None:
                continue
            products = _mml_product_list(entry.get("transfusion_products"))
            selected = [
                key for label, key, _field in _MML_HEME_PRODUCTS if label in products
            ]
            if not selected:
                continue
            share = count / len(selected)
            for key in selected:
                totals[key] += share
                found[key] = True
    return (
        _format_mml_count(totals["prbc"], found["prbc"]),
        _format_mml_count(totals["platelet"], found["platelet"]),
        _format_mml_count(totals["ffp"], found["ffp"]),
    )


def _sum_prbc_volume_mlkg(rows):
    """Sum DMS 5.6.A `heme_a.prbc_volume` (ml/kg) wherever PRBC was given.

    entries_json wins. A row with no heme_a volumes falls back to the legacy
    `prbc_volume` column when that row's products include PRBC (or are blank).
    """
    total = 0.0
    found = False
    seen_entries = set()
    for row in _mml_rows_earliest_first(rows):
        entries = _mml_heme_a_entries(getattr(row, "entries_json", None))
        row_found = False
        for entry in entries:
            if not isinstance(entry, dict):
                continue
            if not _mml_keep_first_entry(entry, seen_entries):
                continue
            products = _mml_product_list(entry.get("transfusion_products"))
            if products and "PRBC" not in products:
                continue
            vol = _mml_parse_leading_number(entry.get("prbc_volume"))
            if vol is None:
                continue
            total += vol
            found = True
            row_found = True
        if row_found:
            continue
        legacy = _mml_parse_leading_number(getattr(row, "prbc_volume", None))
        if legacy is None:
            continue
        products = _mml_product_list(getattr(row, "transfusion_products", None))
        if products and "PRBC" not in products:
            continue
        total += legacy
        found = True
    return _format_mml_count(total, found)


def _sum_mml_prbc_volume(db, enrollment_id):
    rows = (
        db.query(MinimalMonitoringDayLog)
        .filter(MinimalMonitoringDayLog.enrollment_id == enrollment_id)
        .all()
    )
    return _sum_prbc_volume_mlkg(rows)


def _sync_helper3_transfusions_from_minimal_monitoring(
    db, enrollment_id, record_date, entries_json
):
    """After a Daily Monitoring Sheet save, set Helper 4's same-calendar-day
    transfusion Yes/No fields to True when 5.6.A selected those products.

    Only ever sets True (or creates a sparse day row). Never writes
    False/None. If Helper 4 already has an explicit False, leave it —
    that disagreement is intentionally not auto-resolved here (same class
    of conflict as the CV/Metabolic/ROP stale flags); a future
    InfectGIHemaLog.jsx task can surface it as a stale-style warning.
    Submitted/locked Helper 4 days are skipped unless a superadmin
    override is currently active."""
    present = set()
    for entry in _mml_heme_a_entries(entries_json):
        if not isinstance(entry, dict):
            continue
        products = _mml_product_list(entry.get("transfusion_products"))
        for label, _key, field in _MML_HEME_PRODUCTS:
            if label in products:
                present.add(field)
    if not present:
        return

    nicu = (
        db.query(NICUAdmission)
        .filter(NICUAdmission.enrollment_id == enrollment_id)
        .first()
    )
    if not nicu or not nicu.day1_date:
        return

    try:
        rec_date = date.fromisoformat(str(record_date))
    except (TypeError, ValueError):
        return

    nicu_day = (rec_date - nicu.day1_date).days + 1
    if nicu_day < 1:
        return

    row = (
        db.query(InfectGIHemaDayLog)
        .filter(
            InfectGIHemaDayLog.enrollment_id == enrollment_id,
            InfectGIHemaDayLog.nicu_day == nicu_day,
        )
        .first()
    )
    if row is None:
        create_kwargs = {
            "enrollment_id": enrollment_id,
            "nicu_day": nicu_day,
        }
        for field in present:
            create_kwargs[field] = True
        db.add(InfectGIHemaDayLog(**create_kwargs))
        return

    override_active = (
        row.override_unlocked_until
        and row.override_unlocked_until > datetime.utcnow()
    )
    if row.submission_status == "submitted" and not override_active:
        return

    for field in present:
        current = getattr(row, field)
        if current is True:
            continue
        if current is False:
            # Explicit Helper 4 "No" vs Daily Monitoring Sheet product on the
            # same day — do not silently flip to True. Intentionally not
            # auto-resolved; a future InfectGIHemaLog.jsx task can surface
            # this as a stale-style warning on fields 28-30.
            continue
        setattr(row, field, True)


@app.get("/neonatal-morbidities/heme-prefill/{enrollment_id}")
def get_heme_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates the Infect/GI/Hema helper daily logs into Form H's
    Hematology section (H6, CRF #147-172).

    - jaundice_intervention / phototherapy / dvet ("Exchange transfusion")
      / prbc / platelets / ffp_cryo: direct any-day booleans from the day
      log's own identically-scoped fields (jaundice, phototherapy,
      exchange_transfusion, prbc_transfusion, platelet_transfusion,
      ffp_cryo).
    - peak_tsb: highest value recorded across the admission.
    - lowest_hb: lowest value recorded across the admission — filled even
      though the parent "Anemia" Yes/No is never auto-derived (see below),
      so it's ready the moment a clinician marks Anemia Yes.
    - dvet_number: day-count of days exchange_transfusion was true, as a
      proxy for "number of exchanges" — the day log can't tell multiple
      same-day events apart from one, so this can undercount, same caveat
      as Metabolic's hypoglycemia_rx_duration.
    - prbc_number / platelet_number / ffp_number: summed
      transfusion_count values from Minimal Monitoring 5.6.A (`heme_a`
      in entries_json) across every MM day row. An entry's count is split
      evenly across the selected products. None when no matching numeric
      entries exist (not a day-count of Helper 4 booleans).
    - prbc_volume: sum of DMS 5.6.A `heme_a.prbc_volume` (ml/kg) on rows
      that include PRBC, across every sheet. Legacy flat `prbc_volume`
      is used only when that sheet has no heme_a volumes.
    - jaundice_onset: earliest NICU day jaundice was true, converted to a
      calendar date via NICUAdmission.day1_date — same pattern as Renal's
      aki_date, only returned when day1_date has been set.
    - jaundice_type (Conjugated/Unconjugated), bind, ivig, jaundice_etiology,
      anemia (the Yes/No itself — no fixed Hb cutoff works across every
      gestation/postnatal age, this needs real clinical judgement),
      anemia_onset/etiology/symptoms, cmv_screened,
      leukoreduced, irradiated: all intentionally never auto-filled — no
      day-log source, or (for anemia) a diagnosis call the day log's raw
      Hb number can't substitute for."""
    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(InfectGIHemaDayLog)
        .filter(InfectGIHemaDayLog.enrollment_id == enrollment_id)
        .all()
    )
    prbc_number, platelet_number, ffp_number = (
        _sum_minimal_monitoring_transfusions(db, enrollment_id)
    )
    prbc_volume = _sum_mml_prbc_volume(db, enrollment_id)
    if not logs:
        if (
            prbc_number is None
            and platelet_number is None
            and ffp_number is None
            and prbc_volume is None
        ):
            return {"has_data": False}
        return {
            "has_data": True,
            "log_days_count": 0,
            "prbc": "Yes" if (prbc_number is not None or prbc_volume is not None) else "No",
            "prbc_number": prbc_number,
            "prbc_volume": prbc_volume,
            "platelets": "Yes" if platelet_number is not None else "No",
            "platelet_number": platelet_number,
            "ffp_cryo": "Yes" if ffp_number is not None else "No",
            "ffp_number": ffp_number,
        }

    def any_day(attr):
        return any(getattr(l, attr) is True for l in logs)

    def count_days(attr):
        return sum(1 for l in logs if getattr(l, attr) is True)

    tsb_values = [l.peak_tsb for l in logs if l.peak_tsb is not None]
    hb_values = [l.hb_value for l in logs if l.hb_value is not None]

    jaundice_onset = None
    jaundice_days = [l.nicu_day for l in logs if l.jaundice is True]
    if jaundice_days:
        nicu = (
            db.query(NICUAdmission)
            .filter(NICUAdmission.enrollment_id == enrollment_id)
            .first()
        )
        if nicu and nicu.day1_date:
            jaundice_onset = (nicu.day1_date + timedelta(days=min(jaundice_days) - 1)).isoformat()

    return {
        "has_data": True,
        "log_days_count": len(logs),
        "jaundice_intervention": "Yes" if any_day("jaundice") else "No",
        "jaundice_onset": jaundice_onset,
        "peak_tsb": max(tsb_values) if tsb_values else None,
        "phototherapy": "Yes" if any_day("phototherapy") else "No",
        "dvet": "Yes" if any_day("exchange_transfusion") else "No",
        "dvet_number": count_days("exchange_transfusion") or None,
        "lowest_hb": min(hb_values) if hb_values else None,
        "prbc": "Yes" if (
            any_day("prbc_transfusion")
            or prbc_number is not None
            or prbc_volume is not None
        ) else "No",
        "prbc_number": prbc_number,
        "prbc_volume": prbc_volume,
        "platelets": "Yes" if any_day("platelet_transfusion") else "No",
        "platelet_number": platelet_number,
        "ffp_cryo": "Yes" if any_day("ffp_cryo") else "No",
        "ffp_number": ffp_number,
        "evidence": _evidence_yes(logs, "Helper 3", [
            ("jaundice_intervention", lambda l: l.jaundice is True),
            ("phototherapy", lambda l: l.phototherapy is True),
            ("dvet", lambda l: l.exchange_transfusion is True),
            ("prbc", lambda l: l.prbc_transfusion is True),
            ("platelets", lambda l: l.platelet_transfusion is True),
            ("ffp_cryo", lambda l: l.ffp_cryo is True),
        ]),
    }


@app.get("/neonatal-morbidities/neuro-prefill/{enrollment_id}")
def get_neuro_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates the Resp/CV/Neuro helper daily logs into Form H's
    Neurological section (H1, CRF #1-34).

    The day log only records "did cranial USG/EEG show X on this day" as a
    flat boolean, with no side and no grade — so only the top-level "was X
    ever present" Yes/No for each of Ventriculomegaly / Seizures can be
    safely derived. Everything that requires reading an actual scan or EEG
    trace (IVH/PVL side, grade, per-side date/age; ventriculomegaly
    severity, VI/AHW/TOD/ACA-RI/MCA-RI; seizure type, EEG result, status
    epilepticus, AEDs, etiology) stays manual — the day log has no
    equivalent field, and guessing a grade or laterality from a single
    "yes/no" flag would be actively wrong, not just incomplete.

    ivh_present / pvl_present are deliberately NOT derived here even though
    the day log's `ivh` / `cpvl_confirmed` flags exist — Form F's cranial-USG
    prefill (get_cranial_usg_prefill) is the sole source for those two
    fields now that IVH/PVL grading lives only in Form F. Having two
    independent auto-fill sources for the same field with no precedence
    rule let a clinician's Force Refill clicks flip the answer depending on
    which was clicked last; retired 2026-09 in favour of a single source.

    - ventriculomegaly_present / seizures: any-day booleans from
      ventriculomegaly / clinical_seizures respectively.
    - seizure_date: the one Neuro onset date Form H stores as a single
      (non-side-specific) field, so — unlike IVH/PVL's per-side dates —
      it can use the same cross-table day1_date + earliest-true-day pattern
      as Renal's aki_date / Heme's jaundice_onset.
    - eeg_seizures and aeds_given (both booleans on the day log) are
      deliberately not mapped to anything: Form H's `eeg` field is a
      Not done/Normal/Abnormal select, a different question than "did the
      EEG show a seizure", and aed_number/aed_type need the actual drugs
      given, which the day log doesn't capture.
    - non_ivh_ich on the day log has no corresponding Form H field at all
      (Form H tracks non_ivh_ich but it isn't rendered/used in the current
      H1 JSX), so it's left out entirely rather than filling a field
      nothing displays.
    """
    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(RespCVNeuroDayLog)
        .filter(RespCVNeuroDayLog.enrollment_id == enrollment_id)
        .all()
    )
    if not logs:
        return {"has_data": False}

    def any_day(attr):
        return any(getattr(l, attr) is True for l in logs)

    seizure_date = None
    seizure_days = [l.nicu_day for l in logs if l.clinical_seizures is True]
    if seizure_days:
        nicu = (
            db.query(NICUAdmission)
            .filter(NICUAdmission.enrollment_id == enrollment_id)
            .first()
        )
        if nicu and nicu.day1_date:
            seizure_date = (nicu.day1_date + timedelta(days=min(seizure_days) - 1)).isoformat()

    return {
        "has_data": True,
        "log_days_count": len(logs),
        "ventriculomegaly_present": "Yes" if any_day("ventriculomegaly") else "No",
        "seizures": "Yes" if any_day("clinical_seizures") else "No",
        "seizure_date": seizure_date,
        "evidence": _evidence_yes(logs, "Helper 2", [
            ("ventriculomegaly_present", lambda l: l.ventriculomegaly is True),
            ("seizures", lambda l: l.clinical_seizures is True),
        ]),
    }


def _max_direct_bilirubin_from_mml(logs):
    """Highest 5.4.B direct bilirubin across DMS days, or None."""
    def to_float(v):
        try:
            return float(v)
        except (TypeError, ValueError):
            return None

    def parse_entries_json(row):
        if not row.entries_json:
            return None
        try:
            parsed = (
                json.loads(row.entries_json)
                if isinstance(row.entries_json, str)
                else row.entries_json
            )
            return parsed if isinstance(parsed, dict) else None
        except (TypeError, ValueError):
            return None

    def block_entries(parsed, key):
        if parsed is None:
            return None
        entries = parsed.get(key) or []
        if not isinstance(entries, list) or not entries:
            return None
        return entries

    max_bili = None
    for row in logs or []:
        parsed = parse_entries_json(row)
        gi_b = block_entries(parsed, "gi_b")
        if gi_b is None:
            gi_b = [{"direct_bilirubin": row.direct_bilirubin}]
        for entry in gi_b:
            entry = entry or {}
            val = to_float(entry.get("direct_bilirubin"))
            if val is not None and (max_bili is None or val > max_bili):
                max_bili = val
    return max_bili


@app.get("/neonatal-morbidities/gi-prefill/{enrollment_id}")
def get_gi_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates the Infect/GI/Hema helper daily logs into Form H's
    Gastrointestinal section (H3, CRF #68-94).

    - feed_intolerance / pn / probiotic: direct any-day booleans from the
      day log. cholestasis is Yes when any helper day says Yes, or when
      DMS 5.4.B has a direct bilirubin (so Form H can show that maximum).
    - nec: any-day `nec_suspected` — same "suspected flag drives the
      top-level Yes/No, clinician reviews/can uncheck" convention already
      used for Renal's AKI (`aki_suspected`).
    - nec_date / nec_age_days: derived from the earliest day
      `nec_suspected` was true. nec_date uses the usual
      NICUAdmission.day1_date cross-table pattern; nec_age_days is just
      that same earliest day minus 1 (nicu_day 1 == age 0), no join
      needed — a NICU day number *is* an age in days once day1 is fixed.
    - nec_stage is deliberately NOT filled: Form H's nec_stage is the
      same 6-way Bell staging (IA/IB/IIA/IIB/IIIA/IIIB) as the day log's
      `nec_confirmed_stage` field, but this route doesn't backfill it —
      Form H's nec_stage is the clinician's own confirmed assessment for
      the CRF, not something to silently overwrite from nursing day-log
      entries. (Historically this field was coarser than Form H's; both
      are now the same 6-way scale, see NEC_STAGE_ORDER below.)
      nec_surgery/nec_surgery_type/nec_resection(_length)/nec_stoma have no
      day-log equivalent at all (the log only flags NEC was suspected, not
      what was done about it).
    - age_first_feed: earliest day `enteral_feeds_received` was true or any
      feed volume was recorded (DMS 5.4.A / Helper 4), same
      earliest-day-minus-1 pattern as nec_age_days.
    - pdhm_days / ebm_days / bm_days / fm_days: day log's `feed_type` is a
      comma-separated string per day (e.g. "PDHM,EBM,BM") — same format as
      `support_modes` elsewhere in this file — so each is a day-count of
      how many rows list that feed type, not a simple any-day boolean.
    - pn_days: day-count of `parenteral_nutrition` being true, same
      day-count-as-proxy convention as Heme's dvet_number/prbc_number
      (can undercount multiple same-day events, but there's only ever one
      PN status per day here so it's exact, not just a proxy).
    - age_full_feeds: first NICU day with feed volume ≥ 150 ml/kg/day (PI,
      same rule as H12 age_full_feeds_summary), from Helper 4 saved
      feed_volume when present else DMS 5.4.A gi_a sums + effective weight.
      Form H re-syncs this on every load like fluid_bolus_number from DMS.
    - pn_adverse (+ its Cholestasis/Electrolyte/Acidosis/Hypercapnia/Other
      breakdown), probiotic strain type, Lactobacillus/Bifidobacterium,
      tpn_associated, and the feed-intolerance symptom checkboxes (#69)
      all have no day-log source — the log only has flat top-level
      booleans, never this level of detail. max_direct_bilirubin is
      filled separately from Minimal Monitoring 5.4.B (`gi_b`) — see
      get_bilirubin_prefill.
    """
    import dms_gi_feed

    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(InfectGIHemaDayLog)
        .filter(InfectGIHemaDayLog.enrollment_id == enrollment_id)
        .all()
    )
    mml_logs = (
        db.query(MinimalMonitoringDayLog)
        .filter(MinimalMonitoringDayLog.enrollment_id == enrollment_id)
        .all()
    )
    if not logs and not mml_logs:
        return {"has_data": False}

    def any_day(attr):
        return any(getattr(l, attr) is True for l in logs)

    def count_days(attr):
        return sum(1 for l in logs if getattr(l, attr) is True)

    def count_days_with_feed_type(token):
        count = 0
        for l in logs:
            types = [t.strip() for t in (l.feed_type or "").split(",") if t.strip()]
            if token in types:
                count += 1
        return count

    nicu = (
        db.query(NICUAdmission)
        .filter(NICUAdmission.enrollment_id == enrollment_id)
        .first()
    )
    birth = db.query(BirthResuscitation).filter(
        BirthResuscitation.enrollment_id == enrollment_id
    ).first()
    birth_g = getattr(birth, "birth_weight", None) if birth else None
    day1 = nicu.day1_date if nicu else None
    merged_feed = dms_gi_feed.merge_feed_ml_kg_by_nicu_day(
        day1, birth_g, logs, mml_logs,
    )
    max_bili = _max_direct_bilirubin_from_mml(mml_logs)
    age_full_feeds_val = dms_gi_feed.age_at_full_feeds_ml_kg(merged_feed)
    age_shift = _sheet_age_shift(db, enrollment_id)   # Helper day -> age (PI 2026-11-30)
    if age_full_feeds_val is not None:
        age_full_feeds_val = max(0, age_full_feeds_val + age_shift)

    nec_date = None
    nec_age_days = None
    nec_days = [l.nicu_day for l in logs if l.nec_suspected is True]
    if nec_days:
        nec_age_days = max(0, min(nec_days) - 1 + age_shift)   # never below 0 (PI 2026-12-05)
        if nicu and nicu.day1_date:   # Day 1 date = first sheet
            nec_date = (nicu.day1_date + timedelta(days=min(nec_days) - 1)).isoformat()

    # First enteral feed: the earliest Helper 3 day ticked "Enteral feeds
    # received", or the earliest day with any feed volume in DMS 5.4.A / Helper 4
    # (PI 2026-12-04: autofill even when the Helper 3 tick was missed).
    age_first_feed = None
    feed_days = [l.nicu_day for l in logs if l.enteral_feeds_received is True and l.nicu_day]
    feed_days += [d for d, v in merged_feed if d and v is not None and v > 0]
    if feed_days:
        age_first_feed = max(0, min(feed_days) - 1 + age_shift)

    def _yn_or_none(attr):
        if not logs:
            return None
        return "Yes" if any_day(attr) else "No"

    return {
        "has_data": True,
        "log_days_count": len(logs),
        "mml_days_count": len(mml_logs),
        "feed_intolerance": _yn_or_none("feed_intolerance"),
        "nec": _yn_or_none("nec_suspected"),
        "nec_date": nec_date,
        "nec_age_days": nec_age_days,
        "age_first_feed": age_first_feed,
        "age_full_feeds": age_full_feeds_val,
        "pdhm_days": (count_days_with_feed_type("PDHM") or None) if logs else None,
        "ebm_days": (count_days_with_feed_type("EBM") or None) if logs else None,
        "bm_days": (count_days_with_feed_type("BM") or None) if logs else None,
        "fm_days": (count_days_with_feed_type("FM") or None) if logs else None,
        "pn": _yn_or_none("parenteral_nutrition"),
        "pn_days": (count_days("parenteral_nutrition") or None) if logs else None,
        "probiotic": _yn_or_none("probiotic"),
        "cholestasis": (
            "Yes" if any_day("cholestasis") or max_bili is not None
            else _yn_or_none("cholestasis")
        ),
        "evidence": _evidence_yes(logs, "Helper 3", [
            ("feed_intolerance", lambda l: l.feed_intolerance is True),
            ("nec", lambda l: l.nec_suspected is True),
            ("pn", lambda l: l.parenteral_nutrition is True),
            ("probiotic", lambda l: l.probiotic is True),
            ("cholestasis", lambda l: l.cholestasis is True),
        ]) | (
            {} if any_day("cholestasis") or max_bili is None
            else {"cholestasis": {"helper": "Helper 1", "day": None, "value": "Yes"}}
        ),
    }


@app.get("/neonatal-morbidities/rop-thermoreg-prefill/{enrollment_id}")
def get_rop_thermoreg_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates the Metab/Renal/Vasc/Eye helper daily logs into Form H's
    Ophthalmology (H8, CRF #179-196) and Thermoregulation (H9, CRF
    #197-205) sections.

    Thermoregulation:
    - hypothermia / hyperthermia: derived from the axillary_temperature
      *value* itself (<36.5 / >37.5, the same thresholds already shown
      in both the day log's own field label and Form H's own field
      labels), NOT from the day log's dedicated `hypothermia`/
      `hyperthermia` boolean columns. Those columns exist in the schema
      but are never populated by the current MetabRenalVascEyeLog.jsx
      UI — it only ever sends `axillary_temperature`, confirmed via a
      live DB check showing 100% of rows have both columns NULL
      regardless of the recorded temperature (bug found 2026-08-24 via
      beta-tester feedback: a 38.7°C reading still showed Form H's
      Hyperthermia as "No", because `any_day("hyperthermia")` was
      reading a column nothing ever writes to). Falls back to the
      boolean columns only when no day has a parseable temperature at
      all, in case a future data-entry path populates them directly.
    - hypothermia_lowest_temp / hyperthermia_temp: admission-wide MIN/MAX
      of `axillary_temperature` (stored as a string but a genuine numeric
      °C reading per day, per MetabRenalVascEyeLog.jsx's NumRow usage) —
      same admission-wide-extremum convention as Renal's peak creatinine
      / Heme's lowest Hb, not conditioned on which day the boolean was
      also true. (This half of the endpoint was already correct — only
      the Yes/No flags above were reading a dead column.)
    - Severity (mild/moderate/severe), location (DR/Transport/NICU), and
      etiology (sepsis/environment/immaturity/IVH/other) checkboxes have
      no day-log source. The day log does have its own `location` field
      (DR/NICU/Step-down/Nursery/KMC-N/Other), but that tracks where the
      baby was *that day* in general — using it to infer where a specific
      thermal event happened would be an inference the data doesn't
      actually support, not a derivation.

    Ophthalmology / ROP:
    - rop_screened / rop: direct any-day booleans from the day log's
      `rop_screened` / `rop_detected`.
    - rop_first_screen_date / rop_diagnosis_date: earliest day
      `rop_screened` / `rop_detected` was true, via the usual
      NICUAdmission.day1_date cross-table pattern.
    - The day log can't fill rop_method, rop_side, or any per-eye field
      (stage/plus/zone/A-ROP/treatment): its `rop_stage`/`plus_disease`/
      `rop_treatment` are single flat fields with no left/right split.

    Form G (ROP Screening) is the PRIMARY source for every ROP field
    (2026-09-25): it's the ophthalmologist's own per-eye record. See
    rop_consistency.derive_form_h_rop_from_form_g() for the mapping. Any
    ROP key Form G has a value for overrides the day-log value; the day
    log remains the fallback (e.g. before Form G is filled). `sources`
    tells the frontend which one each ROP field came from.
    """
    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(MetabRenalVascEyeDayLog)
        .filter(MetabRenalVascEyeDayLog.enrollment_id == enrollment_id)
        .all()
    )
    rop_record = (
        db.query(ROPScreening)
        .filter(ROPScreening.enrollment_id == enrollment_id)
        .order_by(ROPScreening.id.desc())
        .first()
    )
    form_g = derive_form_h_rop_from_form_g(rop_record)
    if not logs:
        if not form_g:
            return {"has_data": False}
        return {
            "has_data": True,
            "log_days_count": 0,
            **form_g,
            "sources": {k: "form_g" for k in form_g},
        }

    def to_float(v):
        try:
            return float(v)
        except (TypeError, ValueError):
            return None

    def any_day(attr):
        return any(getattr(l, attr) is True for l in logs)

    def numeric_values(attr):
        return [v for v in (to_float(getattr(l, attr)) for l in logs) if v is not None]

    nicu = (
        db.query(NICUAdmission)
        .filter(NICUAdmission.enrollment_id == enrollment_id)
        .first()
    )

    def earliest_date(attr):
        days = [l.nicu_day for l in logs if getattr(l, attr) is True]
        if not days or not nicu or not nicu.day1_date:
            return None
        return (nicu.day1_date + timedelta(days=min(days) - 1)).isoformat()

    temps = numeric_values("axillary_temperature")
    hypothermia_from_temp = any(t < 36.5 for t in temps)
    hyperthermia_from_temp = any(t > 37.5 for t in temps)

    day_log_rop = {
        "rop_screened": "Yes" if any_day("rop_screened") else "No",
        "rop_first_screen_date": earliest_date("rop_screened"),
        "rop": "Yes" if any_day("rop_detected") else "No",
        "rop_diagnosis_date": earliest_date("rop_detected"),
    }
    sources = {k: "daily_log" for k, v in day_log_rop.items() if v is not None}
    sources.update({k: "form_g" for k in form_g})
    return {
        "has_data": True,
        "log_days_count": len(logs),
        "hypothermia": "Yes" if (hypothermia_from_temp or (not temps and any_day("hypothermia"))) else "No",
        "hypothermia_lowest_temp": min(temps) if temps else None,
        "hyperthermia": "Yes" if (hyperthermia_from_temp or (not temps and any_day("hyperthermia"))) else "No",
        "hyperthermia_temp": max(temps) if temps else None,
        **day_log_rop,
        **form_g,
        "sources": sources,
        "evidence": _evidence_yes(logs, "Helper 4", [
            ("rop_screened", lambda l: l.rop_screened is True),
            ("rop", lambda l: l.rop_detected is True),
            ("hypothermia", lambda l: l.hypothermia is True),
            ("hyperthermia", lambda l: l.hyperthermia is True),
        ]),
    }


@app.get("/neonatal-morbidities/cv-prefill/{enrollment_id}")
def get_cv_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates the Resp/CV/Neuro helper daily logs into Form H's
    Cardiovascular section (H5, CRF #117-146; H5.1 Structural Heart
    Disease has no day-log source at all and is skipped entirely).

    - hs_pda / shock / inotropes: direct any-day booleans from the day
      log's hs_pda / shock / vasoactive_support. `hs_pda` is also Yes when
      any DMS 5.1.E PDA medical Rx entry exists (agent or dose logged).
    - pda_medical_rx: Yes when any Helper 2 day has `pda_medical_rx` True
      or any DMS 5.1.E (`cv_d`) agent/dose entry exists. Agent chips
      (Indo/Ibu/PCM), course count (capped 1–4), and cumulative dose (mg/kg
      sum) come from DMS across all day sheets.
    - fluid_bolus / fluid_bolus_number: fluid_bolus (Yes/No) is Yes when
      any RespCVNeuro day has `fluid_bolus_given` is True OR any Minimal
      Monitoring 5.1.B dose is logged (same signal as fluid_bolus_number).
      fluid_bolus_number is NOT a day-count — it's the sum of
      every numeric value entered in the Minimal Monitoring form's 5.1.B
      "Fluid Bolus" multi-entry block (`cv_b` in entries_json) across
      every day logged for this enrollment. Each "Log another reading"
      entry in 5.1.B contributes its own value (e.g. a day with entries
      3, 4, 5 contributes 12; the next day's 3, 12, 2 adds another 17,
      for a running total of 29). Rows saved before the multi-entry
      redesign have no entries_json — those fall back to the row's
      legacy flat `fluid_bolus_given` column instead.
    - inotropes (Yes/No): Yes when any day log has vasoactive_support
      or any DMS 5.1.C vasoactive drug entry exists.
    - inotrope_duration: day-count of vasoactive_support being true.
    - inotrope_dopa/dobu/adr/nadr/milri/vaso: whether each drug name
      ever appears in Helper 2 `vasoactive_drugs` and/or DMS 5.1.C
      (DMS "Epinephrine"/"Norepinephrine" mapped to Adrenaline/Noradrenaline).
      Same CSV-token technique as GI's
      pdhm/ebm/fm_days, applied here to a boolean-per-token instead of a
      day-count.
    - SBP/DBP/MAP: the lowest value ever recorded for each vital across
      every Minimal Monitoring day sheet logged for this enrollment (a
      4th table, separate from RespCVNeuroDayLog — Minimal Monitoring's
      "today" sheet wipes at 8 AM, but every day's save is still a
      permanent row keyed by record_date, so scanning all of them gives
      the full-stay history even though only "today" is ever visible in
      that helper form's own UI). Each of the three vitals is its own
      independent running minimum — the reading that produced the lowest
      SBP does not have to be the same reading, or even the same day, as
      the one that produced the lowest DBP or MAP. See
      `_lowest_minimal_monitoring_vital` below for how a day's multiple
      "Log another reading" entries (and older legacy single-value rows)
      are scanned.
    - Everything else has no day-log source: PDA diagnosis method
      (clinical/echo/both) and all clinical-exam/echo-measurement detail
      (murmur, TDD, peak velocity, pattern, shunt, LA:Ao, systemic steal,
      LPA velocity — `echo_done` only confirms an echo happened, not what
      it showed), PDA agent/courses/dose/intervention/ligation-or-device
      age, hypotension (the day log has no hypotension field at all, only
      shock), VIS score (needs dose-weighted values the day log doesn't
      capture), and hydrocortisone-for-BP + its timing (the day log's
      `postnatal_steroids` is a BPD/lung indication, a different clinical
      purpose — reusing it here would misrepresent why the drug was
      given).
    """
    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(RespCVNeuroDayLog)
        .filter(RespCVNeuroDayLog.enrollment_id == enrollment_id)
        .all()
    )
    mml_logs = (
        db.query(MinimalMonitoringDayLog)
        .filter(MinimalMonitoringDayLog.enrollment_id == enrollment_id)
        .all()
    )
    if not logs and not mml_logs:
        return {"has_data": False}

    def any_day(attr):
        return any(getattr(l, attr) is True for l in logs)

    def count_days(attr):
        return sum(1 for l in logs if getattr(l, attr) is True)

    bolus_days = [l for l in logs if l.fluid_bolus_given is True]

    all_drug_tokens = set()
    for l in logs:
        for t in (l.vasoactive_drugs or "").split(","):
            p = t.strip()
            if p:
                all_drug_tokens.add(VASOACTIVE_DRUG_NAME_ALIASES.get(p, p))

    def _lowest_minimal_monitoring_vital(entries_json_key, legacy_attr):
        """Scans every Minimal Monitoring day row's 5.1.A "Vitals" multi-
        entry block for the lowest numeric value of a given field. Rows
        saved before the multi-entry redesign have no entries_json — for
        those, fall back to the row's own legacy flat column (the single
        reading that row ever held)."""
        best = None
        for row in mml_logs:
            row_had_entries = False
            if row.entries_json:
                try:
                    parsed = (
                        json.loads(row.entries_json)
                        if isinstance(row.entries_json, str)
                        else row.entries_json
                    )
                    for entry in (parsed or {}).get("cv_a", []) or []:
                        raw = entry.get(entries_json_key)
                        if raw is None or raw == "":
                            continue
                        try:
                            val = float(raw)
                        except (TypeError, ValueError):
                            continue
                        row_had_entries = True
                        if best is None or val < best:
                            best = val
                except (TypeError, ValueError):
                    pass
            if not row_had_entries:
                legacy_val = getattr(row, legacy_attr)
                if legacy_val is not None and (best is None or legacy_val < best):
                    best = legacy_val
        return best

    lowest_sbp = _lowest_minimal_monitoring_vital("sbp", "sbp")
    lowest_dbp = _lowest_minimal_monitoring_vital("dbp", "dbp")
    lowest_map = _lowest_minimal_monitoring_vital("map_value", "map_value")

    def _parse_leading_number(raw):
        """Pulls the leading numeric value out of a Fluid Bolus 5.1.B
        entry, e.g. "10" -> 10.0, "10ml/kg NS" -> 10.0. Returns None for
        blank/non-numeric text."""
        if raw is None:
            return None
        m = re.match(r"^\s*(\d+(?:\.\d+)?)", str(raw))
        return float(m.group(1)) if m else None

    def _sum_minimal_monitoring_fluid_bolus():
        """Sums every 5.1.B "Fluid Bolus" entry (`cv_b` in entries_json)
        across every Minimal Monitoring day row for this enrollment —
        this is the running "number of courses" total for Form H's #29
        fluid_bolus_number, NOT a day-count. Rows saved before the
        multi-entry redesign have no entries_json — those fall back to
        the row's own legacy flat `fluid_bolus_given` column."""
        total = 0.0
        any_found = False
        seen_entries = set()
        for row in _mml_rows_earliest_first(mml_logs):
            row_had_entries = False
            if row.entries_json:
                try:
                    parsed = (
                        json.loads(row.entries_json)
                        if isinstance(row.entries_json, str)
                        else row.entries_json
                    )
                    for entry in (parsed or {}).get("cv_b", []) or []:
                        if not _mml_keep_first_entry(entry, seen_entries):
                            continue
                        val = _parse_leading_number(entry.get("fluid_bolus_given"))
                        if val is None:
                            continue
                        row_had_entries = True
                        any_found = True
                        total += val
                except (TypeError, ValueError):
                    pass
            if not row_had_entries:
                legacy_val = _parse_leading_number(row.fluid_bolus_given)
                if legacy_val is not None:
                    any_found = True
                    total += legacy_val
        return total, any_found

    fluid_bolus_total, fluid_bolus_any = _sum_minimal_monitoring_fluid_bolus()
    fluid_bolus_number_value = (
        int(fluid_bolus_total) if fluid_bolus_total == int(fluid_bolus_total) else fluid_bolus_total
    ) if fluid_bolus_any else None

    def _collect_mml_vasoactive_from_dms():
        """Drugs and/or filled dose in DMS 5.1.C across all day rows."""
        tokens = set()
        any_filled = False
        for row in mml_logs:
            row_had_entries = False
            if row.entries_json:
                try:
                    parsed = (
                        json.loads(row.entries_json)
                        if isinstance(row.entries_json, str)
                        else row.entries_json
                    )
                    for entry in (parsed or {}).get("cv_c", []) or []:
                        dose = entry.get("vasoactive_dose")
                        if dose is not None and str(dose).strip():
                            any_filled = True
                        vals = entry.get("vasoactive_drugs")
                        if isinstance(vals, list):
                            for v in vals:
                                s = str(v).strip()
                                if not s:
                                    continue
                                row_had_entries = True
                                any_filled = True
                                tokens.add(VASOACTIVE_DRUG_NAME_ALIASES.get(s, s))
                        elif isinstance(vals, str) and vals.strip():
                            row_had_entries = True
                            any_filled = True
                            for part in vals.split(","):
                                p = part.strip()
                                if p:
                                    tokens.add(VASOACTIVE_DRUG_NAME_ALIASES.get(p, p))
                except (TypeError, ValueError):
                    pass
            if not row_had_entries and getattr(row, "vasoactive_drugs", None):
                any_filled = True
                for part in str(row.vasoactive_drugs).split(","):
                    p = part.strip()
                    if p:
                        tokens.add(VASOACTIVE_DRUG_NAME_ALIASES.get(p, p))
            if not row_had_entries and getattr(row, "vasoactive_dose", None):
                if str(row.vasoactive_dose).strip():
                    any_filled = True
        return tokens, any_filled

    mml_vaso_tokens, mml_vaso_any = _collect_mml_vasoactive_from_dms()
    all_drug_tokens.update(mml_vaso_tokens)
    mml_pda = collect_pda_medical_from_mml_logs(mml_logs)
    mml_pda_any = bool(mml_pda.get("any"))
    cv_has_signal = bool(logs) or mml_vaso_any or fluid_bolus_any or mml_pda_any

    pda_agents = mml_pda.get("agents") or set()

    def _hs_pda_prefill():
        if any_day("hs_pda") or mml_pda_any:
            return "Yes"
        if logs:
            return "No"
        return None

    def _pda_medical_rx_prefill():
        if any_day("pda_medical_rx") or mml_pda_any:
            return "Yes"
        if logs:
            return "No"
        return None

    return {
        "has_data": True,
        "log_days_count": len(logs),
        "mml_days_count": len(mml_logs),
        # These stay None (not "No"/False) when there are no RespCVNeuro
        # day logs at all — the difference between "confirmed no shock"
        # and "no CV day-log data exists yet" matters, and the frontend's
        # isBlank() skip only respects the former if we return None here.
        "hs_pda": _hs_pda_prefill() if (logs or mml_pda_any) else None,
        "pda_medical_rx": _pda_medical_rx_prefill() if (logs or mml_pda_any) else None,
        "shock": ("Yes" if any_day("shock") else "No") if logs else None,
        "fluid_bolus": (
            "Yes" if (bolus_days or fluid_bolus_any) else "No"
        ) if (logs or fluid_bolus_any) else None,
        "fluid_bolus_number": fluid_bolus_number_value,
        "inotropes": (
            "Yes" if (any_day("vasoactive_support") or mml_vaso_any) else "No"
        ) if cv_has_signal else None,
        "inotrope_duration": (count_days("vasoactive_support") or None) if logs else None,
        "inotrope_dopa": ("Dopamine" in all_drug_tokens) if cv_has_signal else None,
        "inotrope_dobu": ("Dobutamine" in all_drug_tokens) if cv_has_signal else None,
        "inotrope_adr": ("Adrenaline" in all_drug_tokens) if cv_has_signal else None,
        "inotrope_nadr": ("Noradrenaline" in all_drug_tokens) if cv_has_signal else None,
        "inotrope_milri": ("Milrinone" in all_drug_tokens) if cv_has_signal else None,
        "inotrope_vaso": ("Vasopressin" in all_drug_tokens) if cv_has_signal else None,
        "sbp": lowest_sbp,
        "dbp": lowest_dbp,
        "map": lowest_map,
        "pda_indo": ("Indo" in pda_agents) if cv_has_signal else None,
        "pda_ibu": ("Ibu" in pda_agents) if cv_has_signal else None,
        "pda_pcm": ("PCM" in pda_agents) if cv_has_signal else None,
        "pda_cumulative_dose": mml_pda.get("cumulative_dose") if mml_pda_any else None,
        "pda_courses": mml_pda.get("courses") if mml_pda_any else None,
        **{
            f"pda_{key}_{metric}": (
                (mml_pda.get("per_agent") or {}).get(agent, {}).get(metric)
                if mml_pda_any else None
            )
            for key, agent in (("indo", "Indo"), ("ibu", "Ibu"), ("pcm", "PCM"))
            for metric in ("courses", "cumulative_dose")
        },
        "evidence": _evidence_yes(logs, "Helper 2", [
            ("hs_pda", lambda l: l.hs_pda is True),
            ("shock", lambda l: l.shock is True),
            ("fluid_bolus", lambda l: l.fluid_bolus_given is True),
            ("inotropes", lambda l: l.vasoactive_support is True),
            ("pda_medical_rx", lambda l: l.pda_medical_rx is True),
        ]),
    }


@app.get("/neonatal-morbidities/vm-doppler-prefill/{enrollment_id}")
def get_vm_doppler_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates Minimal Monitoring day logs into Form H's Ventriculomegaly
    measurement sub-block (H1.3, CRF #22-26: Severity, Maximum VI, AHW,
    Maximum TOD, ACA RI, MCA RI).

    Scans every 5.5.A "Ventriculomegaly" (`neuro_a`) and 5.5.B "Doppler"
    (`neuro_b`) entry in each day's `entries_json` — a clinician can log
    multiple readings on the same day, and flattenEntries() only copies
    the FIRST of each block into the flat columns, so the running maxima
    must walk the full arrays. Rows saved before the multi-entry redesign
    have no entries_json (or an empty neuro_a / neuro_b sub-block) — for
    those, fall back to that row's own legacy flat columns
    (imaging_date / ventriculomegaly_severity / vi / ahw, and tod /
    aca_ri / mca_ri), the same row_had_entries pattern as
    `_lowest_minimal_monitoring_vital` and
    `_sum_minimal_monitoring_fluid_bolus`.

    Each of AHW / TOD / ACA RI / MCA RI is its own independent running
    maximum across every entry from every day — same convention as CV's
    lowest_sbp / lowest_dbp / lowest_map, but highest rather than lowest.
    The entry that produced the max VI does not have to be the same
    entry (or day) that produced the max AHW/TOD/ACA-RI/MCA-RI.

    VI and severity travel together: ventriculomegaly_severity is taken
    from the SAME entry that produced the highest vi, as-is, with no
    independent "worst severity" ranking. If that entry's severity is
    blank, severity is None rather than falling back to another entry.
    vi_max_date is that entry's own `date` field (neuro_a entries carry
    one, distinct from the row's record_date); for a legacy row with no
    entries_json it is that row's imaging_date.

    Response keys vi_max / tod_max match Form H formData; the DB columns
    stay named vi / tod.
    """
    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(MinimalMonitoringDayLog)
        .filter(MinimalMonitoringDayLog.enrollment_id == enrollment_id)
        .all()
    )
    if not logs:
        return {"has_data": False}

    def to_float(v):
        try:
            return float(v)
        except (TypeError, ValueError):
            return None

    def iso_date(v):
        if v is None or v == "":
            return None
        if hasattr(v, "isoformat"):
            d = v.isoformat()
            return d[:10] if isinstance(d, str) else str(d)
        s = str(v).strip()
        return s[:10] if len(s) >= 10 and s[4] == "-" and s[7] == "-" else (s or None)

    def parse_entries_json(row):
        if not row.entries_json:
            return None
        try:
            parsed = (
                json.loads(row.entries_json)
                if isinstance(row.entries_json, str)
                else row.entries_json
            )
            return parsed if isinstance(parsed, dict) else None
        except (TypeError, ValueError):
            return None

    def block_entries(parsed, key):
        """Non-empty list from entries_json, or None to signal fallback."""
        if parsed is None:
            return None
        entries = parsed.get(key) or []
        if not isinstance(entries, list) or not entries:
            return None
        return entries

    ahw_vals = []
    tod_vals = []
    aca_ri_vals = []
    mca_ri_vals = []
    max_vi = None
    max_vi_severity = None
    max_vi_date = None

    for row in logs:
        parsed = parse_entries_json(row)

        neuro_a = block_entries(parsed, "neuro_a")
        row_had_neuro_a = neuro_a is not None
        if not row_had_neuro_a:
            neuro_a = [{
                "date": row.imaging_date,
                "ventriculomegaly_severity": row.ventriculomegaly_severity,
                "vi": row.vi,
                "ahw": row.ahw,
            }]
        for entry in neuro_a:
            entry = entry or {}
            vi = to_float(entry.get("vi"))
            if vi is not None and (max_vi is None or vi > max_vi):
                max_vi = vi
                sev = entry.get("ventriculomegaly_severity") or ""
                max_vi_severity = sev.strip() or None if isinstance(sev, str) else None
                max_vi_date = iso_date(entry.get("date"))
            ahw = to_float(entry.get("ahw"))
            if ahw is not None:
                ahw_vals.append(ahw)

        neuro_b = block_entries(parsed, "neuro_b")
        row_had_neuro_b = neuro_b is not None
        if not row_had_neuro_b:
            neuro_b = [{
                "tod": row.tod,
                "aca_ri": row.aca_ri,
                "mca_ri": row.mca_ri,
            }]
        for entry in neuro_b:
            entry = entry or {}
            tod = to_float(entry.get("tod"))
            if tod is not None:
                tod_vals.append(tod)
            aca = to_float(entry.get("aca_ri"))
            if aca is not None:
                aca_ri_vals.append(aca)
            mca = to_float(entry.get("mca_ri"))
            if mca is not None:
                mca_ri_vals.append(mca)

    return {
        "has_data": True,
        "log_days_count": len(logs),
        "ventriculomegaly_severity": max_vi_severity,
        "vi_max": max_vi,
        "vi_max_date": max_vi_date,
        "ahw": max(ahw_vals) if ahw_vals else None,
        "tod_max": max(tod_vals) if tod_vals else None,
        "aca_ri": max(aca_ri_vals) if aca_ri_vals else None,
        "mca_ri": max(mca_ri_vals) if mca_ri_vals else None,
    }


@app.get("/neonatal-morbidities/bilirubin-prefill/{enrollment_id}")
def get_bilirubin_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates Minimal Monitoring day logs into Form H's Max Direct
    Bilirubin field (H3, CRF #94: `max_direct_bilirubin`).

    Scans every 5.4.B "Direct Bilirubin" (`gi_b`) entry in each day's
    `entries_json` — a clinician can log multiple readings on the same
    day, and flattenEntries() only copies the FIRST of each block into
    the flat columns, so the running maximum must walk the full arrays.
    Rows saved before the multi-entry redesign have no entries_json (or
    an empty gi_b sub-block) — for those, fall back to that row's own
    legacy flat `direct_bilirubin` column, the same row_had_entries
    pattern as `_lowest_minimal_monitoring_vital` and
    `get_vm_doppler_prefill`.

    Returns the single highest numeric value found across every entry
    from every day. None when no parseable reading exists. This is a
    max-ratchet source: Form H only applies a new value when it is
    higher than (or filling) the current field — it never decreases
    on its own.
    """
    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(MinimalMonitoringDayLog)
        .filter(MinimalMonitoringDayLog.enrollment_id == enrollment_id)
        .all()
    )
    if not logs:
        return {"has_data": False, "max_direct_bilirubin": None}

    max_bili = _max_direct_bilirubin_from_mml(logs)

    return {
        "has_data": True,
        "log_days_count": len(logs),
        "max_direct_bilirubin": max_bili,
    }


from infection_windows import _compute_infection_windows, _consecutive_day_runs  # noqa: E402
from ae_candidates import collect_ae_candidates  # noqa: E402


@app.get("/neonatal-morbidities/infection-detect/{enrollment_id}")
def get_infection_detect(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Detects candidate infection episodes in the Infect/GI/Hema helper
    daily logs for Form H's H11 Infection section, using the PI-specified
    trigger rule (2026-08-23) — unlike every other prefill endpoint in
    this file, this NEVER fills a Form H field directly. Form H's
    Infection section is a dynamic array of clinician-judged episodes
    with no day-log analog for "which episode does this day belong to",
    and episode-boundary determination ("fresh episode vs. continuation
    of one already being treated") is an explicit clinical judgment call
    per the PI — not something to infer from daily flags. This endpoint
    only surfaces candidate windows for review; the frontend uses them to
    (a) show an advisory banner and (b) optionally pre-fill a *single*
    new infection entry when a clinician manually clicks "Add Infection
    for this", never auto-creating entries on its own.

    Trigger rule, in priority order (culture wins over screen wins over
    duration-based clinical diagnosis, since a positive test is a harder
    fact than a duration pattern) — see _compute_infection_windows:
    1. blood_culture_positive = True on any day -> "culture" window.
    1b. blood_culture_sent = True and blood_culture_positive is still None
        (Helper Form 3 "Awaited") -> "culture_awaited" window. These days
        are NOT added to covered_days, so they do not suppress the
        antibiotics->clinical rule the way a confirmed positive does.
    2. A sepsis_screens_json entry with result="Positive" on a day not
       already covered by a culture window -> "screen" window. (Screen
       result is captured directly by the nurse per screen — CRP/PCT/
       Hematological — deliberately NOT inferred from antibiotic
       duration, since the PI confirmed duration bands aren't fixed
       enough to serve as a screen-result proxy.)
    3. antibiotics = True for >5 continuous days, on days not already
       covered by a culture or screen window -> "clinical" window.
    4. meningitis = True (or meningitis_type set) -> "meningitis" window.
       Form H currently has no rendered field for meningitis at all
       (dead validateMeningitis/formData.meningitis code, no JSX renders
       it) so this can only ever be advisory, never pre-filled.
    5. clabsi = True -> "clabsi" window.
    6. vap = True -> "vap" window.

    Each window is a maximal run of consecutive NICU days for that
    trigger (via NICUAdmission.day1_date, same cross-table pattern as
    every other domain's onset dates) — never merged across different
    trigger types, since that merging is exactly the episode-boundary
    judgment call the PI said can't be ruled.
    """
    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(InfectGIHemaDayLog)
        .filter(InfectGIHemaDayLog.enrollment_id == enrollment_id)
        .order_by(InfectGIHemaDayLog.nicu_day)
        .all()
    )
    if not logs:
        return {"has_data": False}

    nicu = (
        db.query(NICUAdmission)
        .filter(NICUAdmission.enrollment_id == enrollment_id)
        .first()
    )

    windows = _compute_infection_windows(logs, nicu)

    return {
        "has_data": True,
        "log_days_count": len(logs),
        "windows": windows,
    }


@app.get("/neonatal-morbidities/bpd-suggestion/{enrollment_id}")
def get_bpd_suggestion(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Suggested BPD (Form H H2.1, #35-37) — Jensen 2019 at 36+0 weeks PMA.
    Rules live in bpd_suggestion.py (agreed with the PI 2026-09-27). Never
    writes anything: Form H shows it and the clinician applies it. Helper 2
    days are read with the same read-time DMS overlay the Helper 2 form shows
    (in memory under no_autoflush, never written back)."""
    require_enrollment_access(enrollment_id, db, current_user)
    birth = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )
    dob = birth.date_of_birth if birth else None
    form_h = (
        db.query(NeonatalMorbidities)
        .filter(NeonatalMorbidities.enrollment_id == enrollment_id)
        .order_by(NeonatalMorbidities.id.desc())
        .first()
    )
    outcome = form_h.outcome if form_h else None
    discharge_date = form_h.discharge_date if form_h else None

    death_date = None
    death_day = min(
        (l.nicu_day for l in db.query(MetabRenalVascEyeDayLog)
         .filter(MetabRenalVascEyeDayLog.enrollment_id == enrollment_id,
                 MetabRenalVascEyeDayLog.survived_the_day.is_(False)).all()),
        default=None,
    )
    if dob and death_day:
        death_date = first_sheet_for(birth) + timedelta(days=death_day - 1)
    elif outcome == "Died" and discharge_date:
        death_date = discharge_date

    j = (
        db.query(ExternalHospitalAssessment)
        .filter(ExternalHospitalAssessment.enrollment_id == enrollment_id,
                ExternalHospitalAssessment.assessment_weeks == 36)
        .order_by(ExternalHospitalAssessment.id.desc())
        .first()
    )
    form_j36 = {"resp_support": j.resp_support, "resp_mode": j.resp_mode, "flow_rate": j.flow_rate} if j else None

    cache = {}

    def get_day(n):
        if n in cache:
            return cache[n]
        log = None
        if n >= 1:
            log = (
                db.query(RespCVNeuroDayLog)
                .filter(RespCVNeuroDayLog.enrollment_id == enrollment_id,
                        RespCVNeuroDayLog.nicu_day == n)
                .first()
            )
        if log is not None:
            cal = calendar_date_for_nicu_day_from_birth(dob, n, birth.time_of_birth if birth else None)
            if cal:
                _overlay_resp_cv_from_mml(db, enrollment_id, log, cal)
            cache[n] = {k: getattr(log, k, None) for k in (
                "respiratory_support", "endotracheal_intubation", "support_modes",
                "max_flow", "supp_o2")}
        else:
            cache[n] = None
        return cache[n]

    with db.no_autoflush:
        from gestation_at_birth import ga_at_birth

        form_d = (
            db.query(PostnatalDay1)
            .filter(PostnatalDay1.enrollment_id == enrollment_id)
            .first()
        )
        ga_w, ga_d, _ = ga_at_birth(birth, form_d) if birth else (None, None, "")
        return suggest_bpd(
            dob=dob,
            ga_weeks=ga_w,
            ga_days=ga_d,
            today=clinical_today(),
            death_date=death_date,
            outcome=outcome,
            discharge_date=discharge_date,
            form_j36=form_j36,
            get_day=get_day,
        )


POSTNATAL_STEROID_MML_DRUGS = (
    "Hydrocortisone",
    "Dexamethasone",
    "Budesonide",
    "Other",
)


def _mml_steroid_drug_from_entry(entry):
    if not isinstance(entry, dict):
        return None
    steroids = entry.get("postnatal_steroids")
    if isinstance(steroids, list):
        for v in steroids:
            s = str(v).strip()
            if s:
                return s
    elif isinstance(steroids, str) and steroids.strip():
        return steroids.strip().split(",")[0].strip()
    return None


def _parse_mml_steroid_dose(raw):
    if raw is None or raw == "":
        return None
    m = re.match(r"^\s*(\d+(?:\.\d+)?)", str(raw))
    return float(m.group(1)) if m else None


def _sum_mml_postnatal_steroid_cumulative(db: Session, enrollment_id: str):
    """Sum every DMS 5.2.D dose (mg/kg) by steroid drug name across all sheets."""
    totals = {drug: 0.0 for drug in POSTNATAL_STEROID_MML_DRUGS}
    any_filled = False
    other_texts = []
    rows = (
        db.query(MinimalMonitoringDayLog)
        .filter(MinimalMonitoringDayLog.enrollment_id == enrollment_id)
        .all()
    )
    for row in rows:
        row_had_entries = False
        data = getattr(row, "entries_json", None)
        if isinstance(data, str):
            try:
                data = json.loads(data)
            except (TypeError, ValueError):
                data = None
        if isinstance(data, dict):
            block = data.get("resp_d")
            if isinstance(block, list):
                for entry in block:
                    drug = _mml_steroid_drug_from_entry(entry)
                    dose = _parse_mml_steroid_dose(entry.get("steroid_dose"))
                    if drug in totals:
                        row_had_entries = True
                        any_filled = True
                        if dose is not None:
                            totals[drug] += dose
                        if drug == "Other":
                            other = (entry.get("steroid_other") or "").strip()
                            if other:
                                other_texts.append(other)
        if not row_had_entries:
            legacy_drug = (getattr(row, "postnatal_steroids", None) or "").strip()
            if legacy_drug:
                legacy_drug = legacy_drug.split(",")[0].strip()
            dose = _parse_mml_steroid_dose(getattr(row, "steroid_dose", None))
            if legacy_drug in totals or dose is not None:
                any_filled = True
            if legacy_drug in totals and dose is not None:
                totals[legacy_drug] += dose
            legacy_other = (getattr(row, "steroid_other", None) or "").strip()
            if legacy_other:
                other_texts.append(legacy_other)

    def _fmt(total):
        if not total:
            return None
        return int(total) if total == int(total) else round(total, 2)

    steroid_drug_other = None
    if other_texts:
        steroid_drug_other = "; ".join(dict.fromkeys(other_texts))

    return {
        "any_filled": any_filled,
        "steroid_cum_hydrocortisone": _fmt(totals["Hydrocortisone"]),
        "steroid_cum_dexamethasone": _fmt(totals["Dexamethasone"]),
        "steroid_cum_budesonide": _fmt(totals["Budesonide"]),
        "steroid_cum_other": _fmt(totals["Other"]),
        "steroid_drug_other": steroid_drug_other,
    }


def _mml_any_postnatal_steroids(db: Session, enrollment_id: str) -> bool:
    """True if DMS 5.2.D has a steroid name or dose on any sheet."""
    return _sum_mml_postnatal_steroid_cumulative(db, enrollment_id)["any_filled"]


@app.get("/neonatal-morbidities/resp-prefill/{enrollment_id}")
def get_resp_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates the Resp/CV/Neuro helper daily logs into Form H's
    Respiratory section (H2, CRF #38-67; H2.1 BPD — #35-37 — is
    deliberately skipped, see below).

    - oxygen_days <- day-count of supp_o2.
    - nasal_cannula/cpap/nippv/hfnc (+ their _days counts) <- whether
      "NC"/"CPAP"/"NIPPV"/"HFNC" ever appears in the day log's
      comma-separated support_modes field, same CSV-token technique as
      GI's pdhm/ebm/fm_days and CV's vasoactive drug checkboxes.
    - invasive_ventilation / imv_days <- any-day / day-count of
      endotracheal_intubation. Deliberately NOT derived from
      support_modes containing an invasive mode token (SIMV/AC/PSV/
      HFOV) — endotracheal_intubation is the day log's own direct
      answer to "was this baby on invasive ventilation," more precise
      than reverse-engineering it from four different ventilator-mode
      acronyms.
    - postnatal_steroids / pulmonary_hemorrhage / pneumothorax /
      chest_drain / pulmonary_hypertension / extubation_failure /
      caffeine_used <- direct any-day booleans from the day log's
      postnatal_steroids / pulm_hemorrhage / pneumothorax / chest_drain
      / pphn / extub_failure / caffeine.
    - extubation_episodes / caffeine_duration <- day-count of
      extub_failure / caffeine (day-count-as-proxy, same caveat as
      every other domain's *_number/*_days fields).
    - apnea / apnea_onset_age: derived from apnea_count (the current
      numbered field, #13) parsed as a number per day; any day with a
      count > 0 counts as an apnea day. Falls back to the legacy `apnea`
      boolean only if no day has a parseable apnea_count at all — same
      current-field-preferred-over-legacy convention as Renal's KDIGO
      stage. apnea_onset_age is the earliest such day minus 1 (nicu_day
      1 == age 0), same day-granularity age pattern as GI's
      nec_age_days — no cross-table join needed since this wants an age
      in days, not a calendar date.

    Deliberately NOT filled:
    - bpd / bpd_support_36w / bpd_grade: BPD is a diagnosis made from
      respiratory support status at a specific point in time (36 weeks
      PMA), not an any-day aggregate — it needs gestational age (from a
      different form), a PMA-date calculation, and reading the single
      day log entry AT that calculated date, not before or after. That
      is a meaningfully different and higher-stakes kind of derivation
      than everything else in this endpoint and deserves its own
      dedicated design pass rather than being folded in here.
    - oxygen_exposure ("Integrated Oxygen Exposure"): filled from Form J
      by /neonatal-morbidities/oxygen-exposure and on every Form H save
      (fio2_auc_rules.oxygen_exposure), not here.
    - pneumothorax_side: no laterality in the day log.
    - rx_sildenafil/rx_ino/rx_miliri/rx_vaso/rx_other(_text): no
      specific PPHN treatment drug tracked in the day log.
    - steroid_cum_hydrocortisone / steroid_cum_dexamethasone /
      steroid_cum_budesonide / steroid_cum_other: running sum of every
      DMS 5.2.D dose (mg/kg) for that drug name across all sheets.
      steroid_drug_other: merged unique "Other" names from DMS when present.
    - steroid_age_days: DOL at the earliest DMS 5.2.D postnatal steroid
      stamp (Form B date + time of birth; mirrors dayOfLife.js).
    - steroid_drug/steroid_dose/steroid_dose_2/steroid_indication(_other):
      not derived from DMS (manual Form H).
    """
    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(RespCVNeuroDayLog)
        .filter(RespCVNeuroDayLog.enrollment_id == enrollment_id)
        .all()
    )
    mml_steroid = _sum_mml_postnatal_steroid_cumulative(db, enrollment_id)
    mml_steroids = mml_steroid["any_filled"]
    steroid_age_days = (
        first_postnatal_steroid_dol_from_mml(db, enrollment_id) if mml_steroids else None
    )
    steroid_cum_prefill = {
        k: mml_steroid[k]
        for k in (
            "steroid_cum_hydrocortisone",
            "steroid_cum_dexamethasone",
            "steroid_cum_budesonide",
            "steroid_cum_other",
            "steroid_drug_other",
        )
    }
    steroid_age_prefill = (
        {"steroid_age_days": steroid_age_days}
        if steroid_age_days is not None
        else {}
    )
    if not logs:
        if not mml_steroids:
            return {"has_data": False}
        return {
            "has_data": True,
            "log_days_count": 0,
            "postnatal_steroids": "Yes",
            **steroid_cum_prefill,
            **steroid_age_prefill,
        }

    birth = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )
    dob = birth.date_of_birth if birth else None
    for log in logs:
        cal = calendar_date_for_nicu_day_from_birth(dob, log.nicu_day, birth.time_of_birth if birth else None) if dob else None
        if cal:
            _overlay_resp_cv_from_mml(db, enrollment_id, log, cal)

    def any_day(attr):
        return any(getattr(l, attr) is True for l in logs)

    def count_days(attr):
        return sum(1 for l in logs if getattr(l, attr) is True)

    def count_days_with_mode(token):
        count = 0
        for l in logs:
            modes = [m.strip() for m in (l.support_modes or "").split(",") if m.strip()]
            if token in modes:
                count += 1
        return count

    def to_int(v):
        try:
            return int(float(v))
        except (TypeError, ValueError):
            return None

    apnea_days = sorted({
        l.nicu_day for l in logs
        if (to_int(l.apnea_count) or 0) > 0
    })
    if not apnea_days:
        apnea_days = sorted({l.nicu_day for l in logs if l.apnea is True})

    return {
        "has_data": True,
        "log_days_count": len(logs),
        "oxygen_days": count_days("supp_o2") or None,
        "nasal_cannula": "Yes" if count_days_with_mode("NC") else "No",
        "nasal_cannula_days": count_days_with_mode("NC") or None,
        "cpap": "Yes" if count_days_with_mode("CPAP") else "No",
        "cpap_days": count_days_with_mode("CPAP") or None,
        "nippv": "Yes" if count_days_with_mode("NIPPV") else "No",
        "nippv_days": count_days_with_mode("NIPPV") or None,
        "hfnc": "Yes" if count_days_with_mode("HFNC") else "No",
        "hfnc_days": count_days_with_mode("HFNC") or None,
        "invasive_ventilation": "Yes" if any_day("endotracheal_intubation") else "No",
        "imv_days": count_days("endotracheal_intubation") or None,
        "postnatal_steroids": "Yes" if (any_day("postnatal_steroids") or mml_steroids) else "No",
        "pulmonary_hemorrhage": "Yes" if any_day("pulm_hemorrhage") else "No",
        "pneumothorax": "Yes" if any_day("pneumothorax") else "No",
        "chest_drain": "Yes" if any_day("chest_drain") else "No",
        "pulmonary_hypertension": "Yes" if any_day("pphn") else "No",
        "extubation_failure": "Yes" if any_day("extub_failure") else "No",
        "extubation_episodes": count_days("extub_failure") or None,
        "apnea": "Yes" if apnea_days else "No",
        "apnea_onset_age": max(0, min(apnea_days) - 1 + _sheet_age_shift(db, enrollment_id)) if apnea_days else None,   # never below 0 (PI 2026-12-05)
        "caffeine_used": "Yes" if any_day("caffeine") else "No",
        "caffeine_duration": count_days("caffeine") or None,
        **steroid_cum_prefill,
        **steroid_age_prefill,
        "evidence": _evidence_yes(logs, "Helper 2", [
            ("nasal_cannula", lambda l: "NC" in [t.strip() for t in (l.support_modes or "").split(",") if t.strip()]),
            ("cpap", lambda l: "CPAP" in [t.strip() for t in (l.support_modes or "").split(",") if t.strip()]),
            ("nippv", lambda l: "NIPPV" in [t.strip() for t in (l.support_modes or "").split(",") if t.strip()]),
            ("hfnc", lambda l: "HFNC" in [t.strip() for t in (l.support_modes or "").split(",") if t.strip()]),
            ("invasive_ventilation", lambda l: l.endotracheal_intubation is True),
            ("postnatal_steroids", lambda l: l.postnatal_steroids is True),
            ("pulmonary_hemorrhage", lambda l: l.pulm_hemorrhage is True),
            ("pneumothorax", lambda l: l.pneumothorax is True),
            ("chest_drain", lambda l: l.chest_drain is True),
            ("pulmonary_hypertension", lambda l: l.pphn is True),
            ("extubation_failure", lambda l: l.extub_failure is True),
            ("apnea", lambda l: l.apnea is True),
            ("caffeine_used", lambda l: l.caffeine is True),
        ]),
    }


@app.get("/neonatal-morbidities/survival-check/{enrollment_id}")
def get_survival_check(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Checks whether any Metab/Renal/Vasc/Eye helper daily log
    (`survived_the_day`, the only day log with this field) recorded that
    the baby did not survive that day.

    Used to surface a one-time prompt on Form H: if the baby died, the
    normal only-fill-if-blank auto-fill discipline undersells the daily
    logs — a field answered "No" early in the admission, before things
    got worse, never gets revisited on its own. This endpoint doesn't
    fill anything itself; the frontend uses it to show a banner offering
    to run Force Refill (already-built, per-domain, overwrite-aware)
    across every domain at once, not to invent any new auto-fill logic.
    """
    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(MetabRenalVascEyeDayLog)
        .filter(MetabRenalVascEyeDayLog.enrollment_id == enrollment_id)
        .all()
    )
    death_days = sorted({l.nicu_day for l in logs if l.survived_the_day is False})
    form_h = (
        db.query(NeonatalMorbidities)
        .filter(NeonatalMorbidities.enrollment_id == enrollment_id)
        .order_by(NeonatalMorbidities.id.desc())
        .first()
    )
    # For Form I's in-hospital mortality: "No" only once the stay has ended.
    died_on_h = bool(form_h and form_h.outcome == "Died")
    h = {
        "form_h_died": died_on_h,
        "stay_ended": bool(form_h and (form_h.outcome or form_h.discharge_date)),
        "form_h_date": form_h.discharge_date.isoformat() if died_on_h and form_h.discharge_date else None,
        "time": form_h.death_time if died_on_h else None,
    }
    if not death_days:
        return {"did_not_survive": False, **h}

    nicu = (
        db.query(NICUAdmission)
        .filter(NICUAdmission.enrollment_id == enrollment_id)
        .first()
    )
    day = min(death_days)
    date = (nicu.day1_date + timedelta(days=day - 1)).isoformat() if nicu and nicu.day1_date else None

    return {"did_not_survive": True, "day": day, "date": date, **h}


@app.get("/neonatal-morbidities/hospital-course-prefill/{enrollment_id}")
def get_hospital_course_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Form H H12 Hospital Course from the daily logs, once Form H has a
    discharge date (hospital_course.py, PI 2026-11-24). Blank boxes only."""
    import hospital_course
    import range_rules
    require_enrollment_access(enrollment_id, db, current_user)
    nm = (db.query(NeonatalMorbidities).filter(NeonatalMorbidities.enrollment_id == enrollment_id)
          .order_by(NeonatalMorbidities.id.desc()).first())
    birth = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == enrollment_id).first()
    end = nm.discharge_date if nm else None
    if not end:
        return hospital_course.build(None, None, [], [], [], {}, {})
    resp = get_resp_prefill(enrollment_id, db, current_user)
    gi = get_gi_prefill(enrollment_id, db, current_user)
    helper5 = [(d, loc) for d, loc in db.query(MetabRenalVascEyeDayLog.nicu_day, MetabRenalVascEyeDayLog.location)
               .filter(MetabRenalVascEyeDayLog.enrollment_id == enrollment_id)]
    import dms_gi_feed

    gi_logs = (
        db.query(InfectGIHemaDayLog)
        .filter(InfectGIHemaDayLog.enrollment_id == enrollment_id)
        .all()
    )
    mml_logs = (
        db.query(MinimalMonitoringDayLog)
        .filter(MinimalMonitoringDayLog.enrollment_id == enrollment_id)
        .all()
    )
    nicu = db.query(NICUAdmission).filter(NICUAdmission.enrollment_id == enrollment_id).first()
    day1 = nicu.day1_date if nicu else None
    birth_g = birth.birth_weight if birth else None
    helper4 = dms_gi_feed.merge_feed_ml_kg_by_nicu_day(day1, birth_g, gi_logs, mml_logs)
    weights = []
    for raw, day in db.query(MinimalMonitoringDayLog.entries_json, MinimalMonitoringDayLog.record_date).filter(
            MinimalMonitoringDayLog.enrollment_id == enrollment_id):
        weights += [(d or str(day or "")[:10], t, v) for d, t, v in range_rules.dms_values(raw, "growth_a", "weight_g")]
    return hospital_course.build(birth.date_of_birth if birth else None, end, helper5, helper4, weights,
                                 resp if isinstance(resp, dict) else {}, gi if isinstance(gi, dict) else {},
                                 sheet1=first_sheet_for(birth))


@app.get("/neonatal-morbidities/post-resus-prefill/{enrollment_id}")
def get_post_resus_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates data for Form I's I.2 Post-natal Post-resuscitation
    Outcomes (CRF #7-21). Unlike I.1/I.6's sources, this genuinely needs
    age-window filtering (EOS = onset in the first 72h, LOS = onset
    after day 3 of life) rather than a simple any-day aggregate, so it's
    its own endpoint instead of a reuse of an existing one.

    2026-09-26: "No" for #7-#10 is now only filled when the window has been
    fully observed (days 1-3 logged for #7/#8; stay ended for #9/#10) — see
    the comment in the body. The rules below describe how "Yes" is found.

    - resp_support_72h (#7, "any respiratory support more than
      supplemental oxygen", the 0.5-72h window — day-log resolution is
      daily, so this reads as nicu_day 1-3, the CRF's 0.5h lower bound
      isn't actionable at this granularity): "Yes" if any day in that
      window has a non-blank support_modes token or
      endotracheal_intubation is True. PI decision (2026-08-25): plain
      NC counts as "support" here too, not just CPAP/NIPPV/HFNC/invasive
      — NC is tracked as its own distinct support_modes token in this
      system's data model, not folded into the separate supp_o2 (FiO2)
      flag, so a day with only NC selected still counts.
    - sepsis_eos (#8) / sepsis_los (#9): reuse _compute_infection_windows
      (the same trigger rule as Form H's Infection section and Form I's
      own I.6 sepsis_overall — culture/screen/clinical/meningitis/
      clabsi/vap, any type, per the same 2026-08-25 PI decision made for
      I.6), classified by each window's onset day (nicu_day_start): EOS
      if onset day <= 3, LOS if > 3. A window straddling the boundary is
      classified by where it started, matching both fields' "onset"
      wording.
    - culture_positive_sepsis (#10) / culture_positive_body_fluid (#11):
      admission-wide (no time window — this CRF item has no time
      qualifier, unlike EOS/LOS), any-day blood_culture_positive. Body
      fluid auto-fills "Blood" whenever culture_positive_sepsis is Yes —
      the day log has no other body-fluid culture field (no CSF/urine/
      etc.), so unlike similar-looking fields elsewhere in this project,
      there's no real ambiguity to guess around here.
    - mortality_7_days (#12) / mortality_28_days (#17) + date of death:
      reuse the same day-of-death detection as get_survival_check (any
      survived_the_day=False day, via MetabRenalVascEyeDayLog). "Yes" if
      the death day's age-in-days (nicu_day - 1, i.e. nicu_day 1 = age 0)
      is <= 7 / <= 28 respectively — "till completion of D7/D28 of age"
      reads as through and including that day. "No" is only filled when
      the trial's own data can actually rule out a later death, since
      the CRF wording is "death due to any cause" (which includes death
      after discharge) and the day logs stop at discharge: "No" requires
      confirmation the baby was still alive and being tracked at or past
      that age — either the latest day logged across all 3 helper-log
      tables, or Form H's discharge_date if later, reaches or
      passes the cutoff. A baby discharged alive *before* completing 7
      or 28 days, with no later data, is left blank — the data genuinely
      can't confirm or rule out a post-discharge death within that
      window. Cause/time of death have no day-log source, same as I.6's
      mortality_hospital_cause/_time — stay manual. Age fills itself via
      Form I's existing calcAge(dob, date) effects, same as I.6.
    """
    require_enrollment_access(enrollment_id, db, current_user)

    resp_logs = (
        db.query(RespCVNeuroDayLog)
        .filter(RespCVNeuroDayLog.enrollment_id == enrollment_id)
        .all()
    )
    inf_logs = (
        db.query(InfectGIHemaDayLog)
        .filter(InfectGIHemaDayLog.enrollment_id == enrollment_id)
        .order_by(InfectGIHemaDayLog.nicu_day)
        .all()
    )
    metab_logs = (
        db.query(MetabRenalVascEyeDayLog)
        .filter(MetabRenalVascEyeDayLog.enrollment_id == enrollment_id)
        .all()
    )
    import death_carry
    df = death_carry.facts(db, enrollment_id)   # a death from the Daily Monitoring Sheet counts too (A2)
    if not resp_logs and not inf_logs and not metab_logs and not df["died"]:
        return {"has_data": False}

    nicu = (
        db.query(NICUAdmission)
        .filter(NICUAdmission.enrollment_id == enrollment_id)
        .first()
    )
    # discharge_date lives on NeonatalMorbidities (Form H), not
    # NICUAdmission — this function previously read nicu.discharge_date,
    # an attribute that has never existed on that model, crashing this
    # whole endpoint with a 500 (AttributeError) any time a baby had
    # metab_logs but no recorded death. Same bug as the near-identical
    # branch in get_pma_assessment_prefill, fixed 2026-09-14 after a live
    # report; fixed here too on the same pass.
    form_h_discharge = (
        db.query(NeonatalMorbidities)
        .filter(NeonatalMorbidities.enrollment_id == enrollment_id)
        .order_by(NeonatalMorbidities.id.desc())
        .first()
    )

    def date_for(day):
        if not nicu or not nicu.day1_date:
            return None
        return (nicu.day1_date + timedelta(days=day - 1)).isoformat()

    # "No" is only filled when the data can actually rule the event out for
    # the item's whole window — same principle as mortality below (PI-reported
    # 2026-09-26: a baby born that morning was pre-filled "No" for #7-#9
    # before the 72 h window had even passed). "Yes" still fills as soon as
    # the evidence appears.
    death_day_seen = min(
        (l.nicu_day for l in metab_logs if l.survived_the_day is False),
        default=None,
    )
    stay_ended = bool(
        (form_h_discharge and form_h_discharge.discharge_date) or death_day_seen is not None
    )

    resp_support_72h = None
    if resp_logs:
        # Score what Helper 2 shows: its day GET overlays DMS respiratory
        # data at read time (in memory only; never written back).
        birth_row = (
            db.query(BirthResuscitation)
            .filter(BirthResuscitation.enrollment_id == enrollment_id)
            .first()
        )
        dob = birth_row.date_of_birth if birth_row else None
        with db.no_autoflush:
            for l in resp_logs:
                if l.nicu_day <= 3:
                    cal = calendar_date_for_nicu_day_from_birth(dob, l.nicu_day, birth_row.time_of_birth if birth_row else None)
                    if cal:
                        _overlay_resp_cv_from_mml(db, enrollment_id, l, cal)
        window_hit = any(
            l.nicu_day <= 3 and (
                (l.support_modes or "").strip() or l.endotracheal_intubation is True
            )
            for l in resp_logs
        )
        # "No" needs days 1-3 all logged with #1 Respiratory support answered.
        observed = {l.nicu_day for l in resp_logs if l.nicu_day <= 3 and l.respiratory_support is not None}
        if window_hit:
            resp_support_72h = "Yes"
        elif {1, 2, 3} <= observed:
            resp_support_72h = "No"

    sepsis_eos = sepsis_los = culture_positive_sepsis = None
    culture_positive_body_fluid = None
    if inf_logs:
        windows = _compute_infection_windows(inf_logs, nicu)
        # EOS "No" needs days 1-3 all logged with sepsis suspected answered.
        eos_observed = {l.nicu_day for l in inf_logs if l.nicu_day <= 3 and l.sepsis_suspected is not None}
        if any(w["nicu_day_start"] <= 3 for w in windows):
            sepsis_eos = "Yes"
        elif {1, 2, 3} <= eos_observed:
            sepsis_eos = "No"
        # LOS and culture-positive sepsis can still happen at any point in the
        # stay, so "No" only once it has ended (discharge or death).
        if any(w["nicu_day_start"] > 3 for w in windows):
            sepsis_los = "Yes"
        elif stay_ended:
            sepsis_los = "No"
        culture_positive = any(l.blood_culture_positive is True for l in inf_logs)
        if culture_positive:
            culture_positive_sepsis = "Yes"
            culture_positive_body_fluid = "Blood"
        elif stay_ended:
            culture_positive_sepsis = "No"

    mortality_7_days = mortality_28_days = None
    mortality_7d_date = mortality_28d_date = None
    if metab_logs:
        all_days = {l.nicu_day for l in resp_logs} | {l.nicu_day for l in inf_logs} | {l.nicu_day for l in metab_logs}
        last_known_day = max(all_days) if all_days else None
        if nicu and nicu.day1_date and form_h_discharge and form_h_discharge.discharge_date:
            discharge_day = (form_h_discharge.discharge_date - nicu.day1_date).days + 1
            last_known_day = max(last_known_day or 0, discharge_day)

        death_days = sorted({l.nicu_day for l in metab_logs if l.survived_the_day is False})
        if death_days:
            death_day = min(death_days)
            age_days = max(0, death_day - 1 + _sheet_age_shift(db, enrollment_id))   # age, not sheet (PI 2026-11-30); never below 0 (PI 2026-12-05)
            death_date = date_for(death_day)
            mortality_7_days = "Yes" if age_days <= 7 else "No"
            mortality_28_days = "Yes" if age_days <= 28 else "No"
            if mortality_7_days == "Yes":
                mortality_7d_date = death_date
            if mortality_28_days == "Yes":
                mortality_28d_date = death_date
        elif last_known_day is not None:
            if last_known_day - 1 >= 7:
                mortality_7_days = "No"
            if last_known_day - 1 >= 28:
                mortality_28_days = "No"

    # A death entered first in the Daily Monitoring Sheet ("Record death or
    # discharge" -> Form H outcome Died + date) counts as well, with or without
    # Helper 4 (gap list 2026-12-11, A2): age = date of death - date of birth.
    if df["died"] and df["death_date"] and df["dob"]:
        age_days = (date.fromisoformat(df["death_date"]) - date.fromisoformat(df["dob"])).days
        mortality_7_days = "Yes" if age_days <= 7 else "No"
        mortality_28_days = "Yes" if age_days <= 28 else "No"
        mortality_7d_date = df["death_date"] if mortality_7_days == "Yes" else None
        mortality_28d_date = df["death_date"] if mortality_28_days == "Yes" else None

    return {
        "has_data": True,
        "resp_support_72h": resp_support_72h,
        "sepsis_eos": sepsis_eos,
        "sepsis_los": sepsis_los,
        "culture_positive_sepsis": culture_positive_sepsis,
        "culture_positive_body_fluid": culture_positive_body_fluid,
        "mortality_7_days": mortality_7_days,
        "mortality_7d_date": mortality_7d_date,
        "mortality_28_days": mortality_28_days,
        "mortality_28d_date": mortality_28d_date,
    }


@app.get("/neonatal-morbidities/cranial-usg-prefill/{enrollment_id}")
def get_cranial_usg_prefill(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates Form F (Cranial USG, `cranial_usg_records`) into Form
    H's IVH/PVL detail (CRF #1-8, #13-20) — the side/grade/date fields
    the Neuro domain (`get_neuro_prefill`, day-log-based) deliberately
    left manual, because the daily nursing log has no side or grade,
    only a flat "was IVH ever seen" boolean. Form F is a dedicated
    serial cranial-ultrasound form with real Papile (IVH) / De Vries
    (cPVL) grading per side per scan — a far more authoritative source
    for exactly the detail the Neuro domain couldn't provide.

    - ivh_grade_right/left, pvl_grade_right/left: the highest grade
      (None < I < II < III < IV, same ordering Form F itself uses)
      recorded on that side across all scans. Only returned if that
      side's max grade is not "None" — Form H's grade selects have no
      "None" option, and a side that never showed a finding shouldn't
      get a value at all. PVL grades are converted from Form F's
      Roman-numeral strings to Form H's stored "1"-"4" values (Form H
      keeps "1"-"4" for backward compatibility with old records even
      though the label shown is Roman numerals).
    - ivh_date_right/left, pvl_date_right/left: the scanDate of the
      scan where that side's max grade was first recorded.
    - ivh_age_days_right/left, pvl_age_days_right/left: that scan's
      `dol` (day of life — Form F already computes this per scan) minus
      1, since DOL is 1-indexed (birth day = DOL 1) and this project's
      day-log age fields use day1=age0 throughout.
    - ivh_side: "Right"/"Left"/"Bilateral" depending on which side(s)
      ever showed a grade above None. pvl_side uses the same logic but
      returns "Both" instead of "Bilateral" — Form H's PVL side select
      stores "Both" for backward compatibility even though it displays
      "Bilateral".
    - ivh_present/pvl_present: also offered here (Yes, in addition to
      the Neuro domain's day-log-based version) — a real grade on a
      scan is compelling evidence IVH/cPVL is present even if the day
      log never flagged it, and the detail fields above are gated
      behind these Yes/No values being set, so a scan-only finding
      needs this to actually become visible. Both sources use the same
      fill-if-blank discipline, so there's no risk of conflicting data —
      whichever resolves first fills a still-blank field, and a real
      disagreement between whatever ends up saved and either source
      surfaces via each domain's own staleness check on the next load.
    - vp_shunt: direct boolean from Form F's own `vp_shunt` flag.

    pvhi/phh/ventriculomegaly_present (added 2026-09, see the inline
    comment right before they're set below for the full reasoning and the
    PI-confirmed PHVD≈PHH approximation) are also filled from this same
    record. ivh_description (free text) is still not populated from Form
    F's per-scan `findings` notes — matching unstructured text across
    scans/sides isn't a clean 1:1 mapping the way the graded fields are.
    """
    require_enrollment_access(enrollment_id, db, current_user)

    record = (
        db.query(CranialUSGRecord)
        .filter(CranialUSGRecord.enrollment_id == enrollment_id)
        .first()
    )
    if not record or not record.scan_entries:
        return {"has_data": False}

    GRADE_ORDER = {"None": 0, "I": 1, "II": 2, "III": 3, "IV": 4}
    PVL_GRADE_TO_FORM_H = {"I": "1", "II": "2", "III": "3", "IV": "4"}

    def best_side(grade_key):
        best_grade = "None"
        best_scan = None
        for scan in record.scan_entries:
            g = (scan or {}).get(grade_key) or "None"
            if GRADE_ORDER.get(g, 0) > GRADE_ORDER.get(best_grade, 0):
                best_grade = g
                best_scan = scan
        return best_grade, best_scan

    def scan_age_days(scan):
        dol = (scan or {}).get("dol")
        return (dol - 1) if isinstance(dol, int) else None

    ivh_r_grade, ivh_r_scan = best_side("ivhGradeRight")
    ivh_l_grade, ivh_l_scan = best_side("ivhGradeLeft")
    pvl_r_grade, pvl_r_scan = best_side("cpvlGradeRight")
    pvl_l_grade, pvl_l_scan = best_side("cpvlGradeLeft")

    result = {"has_data": True, "scan_count": len(record.scan_entries)}
    # A dated Form F scan whose grades all stayed "None" is a scan that found
    # nothing, so IVH / cPVL Diagnosed is "No" (PI 2026-12-05). A later scan
    # with a grade turns it to "Yes" and Form H shows an "Answers differ" card.
    dated_scans = [s for s in record.scan_entries if (s or {}).get("scanDate")]

    ivh_r_found = ivh_r_grade != "None"
    ivh_l_found = ivh_l_grade != "None"
    if ivh_r_found or ivh_l_found:
        result["ivh_present"] = "Yes"
        result["ivh_side"] = (
            "Bilateral" if (ivh_r_found and ivh_l_found)
            else "Right" if ivh_r_found else "Left"
        )
    if ivh_r_found:
        result["ivh_grade_right"] = ivh_r_grade
        result["ivh_date_right"] = (ivh_r_scan or {}).get("scanDate")
        result["ivh_age_days_right"] = scan_age_days(ivh_r_scan)
    if ivh_l_found:
        result["ivh_grade_left"] = ivh_l_grade
        result["ivh_date_left"] = (ivh_l_scan or {}).get("scanDate")
        result["ivh_age_days_left"] = scan_age_days(ivh_l_scan)
    if not (ivh_r_found or ivh_l_found) and dated_scans:
        result["ivh_present"] = "No"

    pvl_r_found = pvl_r_grade != "None"
    pvl_l_found = pvl_l_grade != "None"
    if pvl_r_found or pvl_l_found:
        result["pvl_present"] = "Yes"
        result["pvl_side"] = (
            "Both" if (pvl_r_found and pvl_l_found)
            else "Right" if pvl_r_found else "Left"
        )
    if pvl_r_found:
        result["pvl_grade_right"] = PVL_GRADE_TO_FORM_H.get(pvl_r_grade)
        result["pvl_date_right"] = (pvl_r_scan or {}).get("scanDate")
        result["pvl_age_days_right"] = scan_age_days(pvl_r_scan)
    if not (pvl_r_found or pvl_l_found) and dated_scans:
        result["pvl_present"] = "No"
    if pvl_l_found:
        result["pvl_grade_left"] = PVL_GRADE_TO_FORM_H.get(pvl_l_grade)
        result["pvl_date_left"] = (pvl_l_scan or {}).get("scanDate")
        result["pvl_age_days_left"] = scan_age_days(pvl_l_scan)

    result["vp_shunt"] = "Yes" if record.vp_shunt is True else "No"

    # PVHI, PHH, ventriculomegaly — three more Form H fields this same
    # scan record can inform (added 2026-09 after PVHI/PHH/ventriculomegaly
    # were flagged as unlinked naming duplicates between Form F and Form H):
    #   - pvhi: Form F's own IVH grade scale defines Grade IV as
    #     "Parenchymal involvement / PVHI" (see the grade-select label in
    #     FormF.jsx) — a real match, not an approximation. Yes-only fill,
    #     same discipline as ivh_present/pvl_present above (a scan with a
    #     lower grade never asserts "No").
    #   - phh: Form F's `phvd` (post-hemorrhagic ventricular dilatation)
    #     is NOT strictly identical to Form H's PHH (post-hemorrhagic
    #     hydrocephalus) in the literature — PHVD is the broader finding,
    #     PHH is usually the progressed/symptomatic subset — but treating
    #     PHVD as PHH's source was confirmed as an acceptable
    #     approximation for this trial (2026-09 decision). Yes-only fill.
    #   - ventriculomegaly_present: Form F has its own separate
    #     "ventriculomegaly" Other-Findings checkbox, distinct from the
    #     Neuro domain's day-log-sourced version of this same Form H
    #     field (get_neuro_prefill). Unlike ivh_present/pvl_present, both
    #     sources deliberately stay live here (2026-09 decision) — there's
    #     no grade/precedence conflict, just two places a plain Yes/No can
    #     come from, and either fill-if-blank source may win first with no
    #     data-quality risk.
    if ivh_r_grade == "IV" or ivh_l_grade == "IV":
        result["pvhi"] = "Yes"
    if record.phvd is True:
        result["phh"] = "Yes"
    if record.ventriculomegaly is True:
        result["ventriculomegaly_present"] = "Yes"

    return result


def _pma_target_date(day1_date, gestation_weeks, gestation_days, target_pma_weeks):
    """Calendar date the baby reaches `target_pma_weeks` weeks PMA, given
    gestational age at birth (weeks+days) and the NICU admission's
    day1_date (birth date). Same DOB+GA -> PMA-date arithmetic Form K's
    own calcPma() already uses client-side for MRI-at-TEA scheduling."""
    if not day1_date or gestation_weeks is None:
        return None
    ga_days_at_birth = gestation_weeks * 7 + (gestation_days or 0)
    return day1_date + timedelta(days=target_pma_weeks * 7 - ga_days_at_birth)


PMA_CHECKPOINT_PREV_WEEKS = {36: None, 40: 36, 44: 40}
NEC_STAGE_ORDER = {"IA": 1, "IB": 2, "IIA": 3, "IIB": 4, "IIIA": 5, "IIIB": 6}


def _rop_checkpoint_suggestion(db, enrollment_id, checkpoint, target_date, day1_date,
                               gestation_weeks, gestation_days, form_h, metab_logs):
    """Collects dated eye findings from Form G, Form J, Form H and Helper 5
    and hands them to rop_suggestion.suggest_rop (pure, tested)."""
    exams, treatments, required, negatives = [], [], [], []

    def as_date(v):
        if not v:
            return None
        if isinstance(v, date):
            return v
        try:
            return date.fromisoformat(str(v)[:10])
        except ValueError:
            return None

    # Form G: screening visits + per-eye treatment summary + completion.
    g = (
        db.query(ROPScreening)
        .filter(ROPScreening.enrollment_id == enrollment_id)
        .order_by(ROPScreening.id.desc())
        .first()
    )
    completed = None
    if g:
        visits = []
        for i, v in enumerate(g.screenings or []):
            d = as_date((v or {}).get("date"))
            r_re, r_le = stage_rank((v or {}).get("re_stage")), stage_rank((v or {}).get("le_stage"))
            ranks = [r for r in (r_re, r_le) if r is not None]
            if d and ranks:
                visits.append((d, r_re, r_le))
                exams.append(rop_exam(d, max(ranks), f"Form G visit {i + 1}",
                                      f"right {v.get('re_stage') or '-'}, left {v.get('le_stage') or '-'}"))
        last_visit = max((v[0] for v in visits), default=None)
        for eye, idx, stage_f, req_f, type_f, date_f in (
            ("right", 1, g.worst_stage, g.treatment_required, g.treatment_type, g.treatment_re_date),
            ("left", 2, g.worst_stage_le, g.treatment_required_le, g.treatment_type_le, g.treatment_le_date),
        ):
            kinds = [t for t in (type_f or []) if t]
            if kinds:
                treatments.append(rop_event(date_f, "Form G", f"{', '.join(kinds)}, {eye} eye"))
            if req_f:
                # Required but maybe never given (e.g. left before laser): dated by
                # the treatment if any, else the first visit that eye reached its
                # worst stage (when the need was known).
                worst = max((v[idx] for v in visits if v[idx] is not None), default=None)
                reached = min((v[0] for v in visits if worst and v[idx] == worst), default=None)
                required.append(rop_event(date_f, f"Form G {eye} eye", "treatment required",
                                          known_by=reached))
        if stage_rank(g.worst_stage) == 0 and stage_rank(g.worst_stage_le) == 0:
            negatives.append({"kind": "rop", "source": "Form G", "until": last_visit})
        if g.treatment_required is False and g.treatment_required_le is False:
            negatives.append({"kind": "treatment", "source": "Form G", "until": last_visit})
        completed = g.final_screening_date

    # Form J: follow-up visits, dated at their PMA week.
    for j in (
        db.query(ExternalHospitalAssessment)
        .filter(ExternalHospitalAssessment.enrollment_id == enrollment_id)
        .all()
    ):
        vd = _pma_target_date(day1_date, gestation_weeks, gestation_days, j.assessment_weeks) if j.assessment_weeks else None
        ranks = [r for r in (stage_rank(j.rop_right), stage_rank(j.rop_left)) if r is not None]
        src = f"Form K {j.assessment_weeks}-week visit"
        if vd and ranks:
            exams.append(rop_exam(vd, max(ranks), src, f"right {j.rop_right or '-'}, left {j.rop_left or '-'}"))
        for eye, treated, td in (("right", j.treat_right, j.treat_date_right), ("left", j.treat_left, j.treat_date_left)):
            if treated:
                treatments.append(rop_event(td, src, f"{eye} eye", known_by=vd))
                required.append(rop_event(td, src, f"{eye} eye", known_by=vd))

    # Form H: whole-stay summary (valid up to discharge).
    if form_h:
        dd = form_h.discharge_date
        if form_h.rop == "Yes" and form_h.rop_diagnosis_date:
            ranks = [r for r in (stage_rank(form_h.rop_stage_right), stage_rank(form_h.rop_stage_left)) if r]
            exams.append(rop_exam(form_h.rop_diagnosis_date, max(ranks) if ranks else 1, "Form H"))
        elif form_h.rop == "No":
            negatives.append({"kind": "rop", "source": "Form H", "until": dd})
            if dd:
                exams.append(rop_exam(dd, 0, "Form H (no ROP by discharge)"))
        rx = [e for e, v in (("right", form_h.rop_treatment_right), ("left", form_h.rop_treatment_left)) if v == "Yes"]
        for eye in rx:
            treatments.append(rop_event(None, "Form H", f"{eye} eye", known_by=dd))
        if form_h.rop_treatment_right == "No" and form_h.rop_treatment_left == "No":
            negatives.append({"kind": "treatment", "source": "Form H", "until": dd})

    # Helper 5 daily eye flags.
    for l in metab_logs:
        d = day1_date + timedelta(days=l.nicu_day - 1)
        if l.rop_detected is True:
            # stage_rank(None) used to fall back to `1` here, silently
            # guessing Stage 1 for a detection the nurse never staged --
            # found 2026-10-02 via a synthetic test baby. Pass None through
            # instead; suggest_rop's own "unstaged" branch (mirroring NEC's
            # "please stage it" flag) surfaces it correctly.
            exams.append(rop_exam(d, stage_rank(l.rop_stage), f"Helper 4 Day {l.nicu_day}"))
        elif l.rop_screened is True and l.rop_detected is False:
            exams.append(rop_exam(d, 0, f"Helper 4 Day {l.nicu_day}"))
        if l.rop_treatment is True:
            treatments.append(rop_event(d, f"Helper 4 Day {l.nicu_day}"))

    death_day = min((l.nicu_day for l in metab_logs if l.survived_the_day is False), default=None)
    death_date = day1_date + timedelta(days=death_day - 1) if death_day else (
        form_h.discharge_date if form_h and form_h.outcome == "Died" else None)

    return suggest_rop(
        checkpoint=checkpoint, target_date=target_date, exams=exams,
        treatments=treatments, required=required, screening_completed=completed,
        summary_negatives=negatives, death_date=death_date,
        outcome=form_h.outcome if form_h else None,
        discharge_date=form_h.discharge_date if form_h else None,
        today=clinical_today(),
    )


def _nec_findings(db, enrollment_id, day_to_date, form_h, inf_logs, pma_week_date=None):
    """Dated NEC stage records from Helper 4, Form H and (when pma_week_date is
    given) Form J, for nec_suggestion. Returns (findings, negatives,
    in_nicu_through)."""
    findings, negatives = [], []
    for l in inf_logs:
        rank = nec_stage_rank(l.nec_confirmed_stage)
        if rank or l.nec_suspected is True:
            findings.append(nec_finding(day_to_date(l.nicu_day), rank, f"Helper 3 Day {l.nicu_day}"))
    dd = form_h.discharge_date if form_h else None
    if form_h and form_h.nec is True:
        findings.append(nec_finding(form_h.nec_date, nec_stage_rank(form_h.nec_stage), "Form H",
                                    surgery=form_h.nec_surgery,
                                    known_by=None if form_h.nec_date else dd))
    elif form_h and form_h.nec is False:
        negatives.append({"source": "Form H", "until": dd})
    if pma_week_date:
        for j in (
            db.query(ExternalHospitalAssessment)
            .filter(ExternalHospitalAssessment.enrollment_id == enrollment_id)
            .all()
        ):
            vd = pma_week_date(j.assessment_weeks) if j.assessment_weeks else None
            src = f"Form K {j.assessment_weeks}-week visit"
            if j.nec is True:
                findings.append(nec_finding(j.nec_date, nec_stage_rank(j.nec_stage), src,
                                            surgery=j.nec_surgery,
                                            known_by=None if j.nec_date else vd))
            elif j.nec is False and vd:
                negatives.append({"source": src, "until": vd})
    last_log = max((day_to_date(l.nicu_day) for l in inf_logs), default=None)
    return findings, negatives, dd or last_log


def _brain_injury_records(db, enrollment_id, form_h, pma_week_date):
    """Graded IVH / cPVL looks from Form F scans, Form H and Form J, for
    brain_injury_suggestion. Returns {"ivh": [...], "cpvl": [...]}."""
    out = {"ivh": [], "cpvl": []}

    def as_date(v):
        if not v:
            return None
        if isinstance(v, date):
            return v
        try:
            return date.fromisoformat(str(v)[:10])
        except ValueError:
            return None

    def add(kind, d, right, left, source, **kw):
        rr, rl = bi_grade_rank(right), bi_grade_rank(left)
        ranks = [r for r in (rr, rl) if r is not None]
        if not ranks:
            return
        top = max(ranks)
        side = "" if top == 0 else ("both" if rr == rl else ("right" if rr == top else "left"))
        out[kind].append(bi_record(d, top, source, side=side, **kw))

    usg = db.query(CranialUSGRecord).filter(CranialUSGRecord.enrollment_id == enrollment_id).first()
    for i, e in enumerate((usg.scan_entries if usg else None) or []):
        e = e or {}
        d = as_date(e.get("scanDate"))
        if not d:
            continue
        add("ivh", d, e.get("ivhGradeRight"), e.get("ivhGradeLeft"), f"Form F scan {i + 1}")
        add("cpvl", d, e.get("cpvlGradeRight"), e.get("cpvlGradeLeft"), f"Form F scan {i + 1}")

    if form_h:
        dd = form_h.discharge_date
        for kind, present, gr, gl, dr, dl in (
            ("ivh", form_h.ivh_present, form_h.ivh_grade_right, form_h.ivh_grade_left, form_h.ivh_date_right, form_h.ivh_date_left),
            ("cpvl", form_h.pvl_present, form_h.pvl_grade_right, form_h.pvl_grade_left, form_h.pvl_date_right, form_h.pvl_date_left),
        ):
            if present == "No":
                out[kind].append(bi_record(None, 0, "Form H", summary=True, known_by=dd, can_clear=False))
                continue
            for side, g, d in (("right", gr, dr), ("left", gl, dl)):
                r = bi_grade_rank(g)
                if r:
                    out[kind].append(bi_record(d, r, "Form H", side=side, summary=True,
                                               known_by=None if d else dd, can_clear=False))

    for j in (
        db.query(ExternalHospitalAssessment)
        .filter(ExternalHospitalAssessment.enrollment_id == enrollment_id)
        .all()
    ):
        vd = pma_week_date(j.assessment_weeks) if j.assessment_weeks else None
        src = f"Form K {j.assessment_weeks}-week visit"
        for kind, right, left, dr, dl in (
            ("ivh", j.ivh_right, j.ivh_left, j.ivh_right_date, j.ivh_left_date),
            ("cpvl", j.cpvl_right, j.cpvl_left, j.cpvl_right_date, j.cpvl_left_date),
        ):
            add(kind, dr or dl or vd, right, left, src)
    return out


@app.get("/neonatal-morbidities/nec-stage-suggestion/{enrollment_id}")
def get_nec_stage_suggestion(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Suggested Bell stage for Form H H3 NEC (PI 2026-09-28): the highest
    stage the nurses recorded in Helper 4 (incl. IA/IB, so suspected NEC is
    recorded too). Read-only; Form H shows it and the clinician applies it."""
    require_enrollment_access(enrollment_id, db, current_user)
    birth = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )
    dob = birth.date_of_birth if birth else None
    inf_logs = (
        db.query(InfectGIHemaDayLog)
        .filter(InfectGIHemaDayLog.enrollment_id == enrollment_id)
        .order_by(InfectGIHemaDayLog.nicu_day)
        .all()
    )
    staged = [
        nec_finding(first_sheet_for(birth) + timedelta(days=l.nicu_day - 1) if dob else None,
                    nec_stage_rank(l.nec_confirmed_stage), f"Helper 3 Day {l.nicu_day}")
        for l in inf_logs if nec_stage_rank(l.nec_confirmed_stage)
    ]
    unstaged_days = [l.nicu_day for l in inf_logs if l.nec_suspected is True and not nec_stage_rank(l.nec_confirmed_stage)]
    top = nec_highest_stage(staged)
    if top:
        first_iia = min((f["date"] for f in staged if f["rank"] >= 3 and f["date"]), default=None)
        return {"status": "suggested", **top,
                "first_iia_date": first_iia.isoformat() if first_iia else None,
                "note": "suspected NEC (not ≥ IIA): stays out of the composite" if top["stage"] in ("IA", "IB") else ""}
    if unstaged_days:
        return {"status": "flag", "note": f"NEC suspected on Helper 3 Day {unstaged_days[0]} but no stage recorded: please stage it"}
    return {"status": "none"}


@app.get("/composite-suggestion/{enrollment_id}")
def get_composite_suggestion(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Suggested Form L L.3 items 11 / 12a / 12b and Form G item 18 (PI
    2026-09-30; rules in composite_suggestion.py). Components come from Form
    I's saved checkpoint answers first and the live BPD / ROP / NEC / brain
    injury suggestions only where Form I is blank. Read-only; Form L and
    Form G show it with an Apply button."""
    require_enrollment_access(enrollment_id, db, current_user)
    b = get_birth_resuscitation(enrollment_id, db=db, current_user=current_user)
    dob = b.get("date_of_birth") if isinstance(b, dict) else None
    if isinstance(dob, str):
        dob = date.fromisoformat(dob[:10])
    gw, gd = (b.get("gestation_weeks"), b.get("gestation_days")) if isinstance(b, dict) else (None, None)
    _sheet1 = first_sheet_date(dob, b.get("time_of_birth") if isinstance(b, dict) else None) if dob else None
    t36 = _pma_target_date(dob, gw, gd, 36)
    t44 = _pma_target_date(dob, gw, gd, 44)

    fi = (
        db.query(StudyOutcomes).filter(StudyOutcomes.enrollment_id == enrollment_id)
        .order_by(StudyOutcomes.id.desc()).first()
    )
    form_h = (
        db.query(NeonatalMorbidities).filter(NeonatalMorbidities.enrollment_id == enrollment_id)
        .order_by(NeonatalMorbidities.id.desc()).first()
    )
    j_rows = db.query(ExternalHospitalAssessment).filter(
        ExternalHospitalAssessment.enrollment_id == enrollment_id).all()

    # ---- Death: dated deaths, and the latest date the baby is known alive.
    deaths, alive = [], []
    metab = db.query(MetabRenalVascEyeDayLog).filter(MetabRenalVascEyeDayLog.enrollment_id == enrollment_id).all()
    if dob:
        dead_day = min((l.nicu_day for l in metab if l.survived_the_day is False), default=None)
        if dead_day:
            deaths.append((_sheet1 + timedelta(days=dead_day - 1), f"Helper 4 Day {dead_day}"))
        log_days = [l.nicu_day for l in metab if l.survived_the_day is not False]
        for model in (RespCVNeuroDayLog, InfectGIHemaDayLog):
            log_days += [r[0] for r in db.query(model.nicu_day).filter(model.enrollment_id == enrollment_id).all()]
        if log_days:
            last = max(log_days)
            alive.append((_sheet1 + timedelta(days=last - 1), f"daily logs Day {last}"))
    if form_h and form_h.discharge_date:
        if form_h.outcome == "Died":
            deaths.append((form_h.discharge_date, "Form H outcome Died"))
        else:
            alive.append((form_h.discharge_date, f"Form H {form_h.outcome or 'discharge'}"))
    for j in j_rows:
        vd = _pma_target_date(dob, gw, gd, j.assessment_weeks) if j.assessment_weeks else None
        if j.death is True:
            deaths.append((j.death_date or vd, f"Form K {j.assessment_weeks}-week visit"))
        elif j.death is False and vd:
            alive.append((vd, f"Form K {j.assessment_weeks}-week visit"))
    deaths = [d for d in deaths if d[0]]
    death_date, death_src = min(deaths) if deaths else (None, "")
    alive_until, alive_src = max(alive) if alive else (None, "")

    def death_by(label, target, saved_values):
        vals = [v for v in saved_values]
        if any(v is True for v in vals):
            return cs.comp(label, "Yes", "Form I")
        if vals and all(v is False for v in vals):
            return cs.comp(label, "No", "Form I")
        return cs.death_component(label, target, death_date, death_src, alive_until, alive_src)

    death36 = death_by("Death by 36 wk", t36, [fi.death36] if fi else [])
    death44 = death_by("Death by 44 wk", t44, [fi.death36, fi.death40, fi.death44] if fi else [])

    # ---- BPD at 36 wk: Form I, else the BPD suggestion.
    bpd_saved = cs.bpd_from_form_i(fi.bpd36_jensen_grade) if fi else None
    if bpd_saved:
        bpd = cs.comp("BPD at 36 wk", bpd_saved, "Form I", fi.bpd36_jensen_grade.split("→")[-1].strip())
    else:
        sg = get_bpd_suggestion(enrollment_id, db=db, current_user=current_user)
        if sg.get("status") == "suggested" and sg.get("bpd"):
            detail = f"Grade {sg['bpd_grade']}" if sg.get("bpd_grade") else ""
            bpd = cs.comp("BPD at 36 wk", sg["bpd"], f"suggestion: {sg.get('source')}", detail)
        elif sg.get("status") == "not_applicable" and "Born at or after 36" in (sg.get("note") or ""):
            bpd = cs.comp("BPD at 36 wk", "No", "born at/after 36 weeks")
        else:
            bpd = cs.comp("BPD at 36 wk", None, detail=sg.get("note") or "not assessed yet")

    # ---- ROP-Rx / NEC / brain injury by 44 wk: Form I, else live suggestions.
    live = {}
    if gw is not None:
        try:
            live = get_pma_assessment_prefill(enrollment_id, 44, gestation_weeks=gw, gestation_days=gd or 0,
                                              db=db, current_user=current_user) or {}
        except HTTPException:
            live = {}
    if fi and fi.rop44_treated is True:
        rop = cs.comp("ROP needing treatment", "Yes", "Form I", "treated")
    elif live.get("rop_treatment_required"):
        rop = cs.comp("ROP needing treatment", live["rop_treatment_required"], "ROP suggestion")
    else:
        rop = cs.comp("ROP needing treatment", None, detail=(live.get("rop_note") or "no ROP data yet"))
    nec_saved = cs.form_i_value(fi.nec44_stage) if fi else None
    if nec_saved:
        nec = cs.comp("NEC ≥ IIA", nec_saved, "Form I")
    elif live.get("nec_stage"):
        nec = cs.comp("NEC ≥ IIA", live["nec_stage"], "NEC suggestion")
    else:
        nec = cs.comp("NEC ≥ IIA", None, detail=(live.get("nec_note") or "no NEC data yet"))
    ivh = fi.ivh44_grade3 if fi else None
    cpvl = fi.cpvl44_grade2 if fi else None
    if ivh is True or cpvl is True:
        brain = cs.comp("Brain injury", "Yes", "Form I", "IVH ≥ III" if ivh is True else "cPVL ≥ II")
    elif ivh is False and cpvl is False:
        brain = cs.comp("Brain injury", "No", "Form I")
    else:
        li, lc = live.get("ivh_grade3"), live.get("cpvl_grade2")
        if li == "Yes" or lc == "Yes":
            brain = cs.comp("Brain injury", "Yes", "brain injury suggestion", "IVH ≥ III" if li == "Yes" else "cPVL ≥ II")
        elif li == "No" and lc == "No":
            brain = cs.comp("Brain injury", "No", "brain injury suggestion")
        else:
            brain = cs.comp("Brain injury", None, detail=(live.get("brain_note") or "no cranial scan data yet"))

    mri = db.query(MRIBrainAssessment).filter(MRIBrainAssessment.enrollment_id == enrollment_id).first()
    g = (
        db.query(ROPScreening).filter(ROPScreening.enrollment_id == enrollment_id)
        .order_by(ROPScreening.id.desc()).first()
    )
    return {
        "checkpoint_36": t36.isoformat() if t36 else None,
        "checkpoint_44": t44.isoformat() if t44 else None,
        "composite_1": cs.combine([death36, bpd]),
        "composite_2": cs.combine([death44, bpd, rop, nec, brain]),
        # The parts, for the At a glance report (PI 2026-11-06).
        "components": {"death36": death36, "death44": death44, "bpd": bpd, "rop": rop, "nec": nec, "brain": brain},
        "mri_abnormality": cs.mri_suggestion(mri.selected_for_mri if mri else None, mri.overall_mri if mri else None),
        "form_g_item18": cs.form_g_item18(
            bool(g and (g.treatment_required is True or g.treatment_required_le is True)),
            g.final_screening_date if g else None,
            any(j.treat_right is True or j.treat_left is True for j in j_rows),
        ),
    }


# ---------------------------------------------------------------------------
# Ready-made reports (PI 2026-11-06; ready_reports.py). Here, not in
# routers/reports.py, because they reuse per-baby endpoints of this module
# (enrollment-status ticks, composite outcome suggestion).
# ---------------------------------------------------------------------------
# PI 2026-11-09: the IEC / DSMB AE summary for the Global PI, the Project
# Scientist ("global scientist") and site PIs (their own site); site
# scientists too (own site) since PI 2026-11-26.
from deps import ROLE_PROJECT_SCIENTIST  # noqa: E402
READY_REPORT_ROLES = {
    "ae_summary": {ROLE_SUPERADMIN, ROLE_PROJECT_SCIENTIST, "global_scientist", ROLE_SITE_PI, "site_scientist"},
    # same people as the Data queries page (routers/data_queries.py)
    "data_queries": {ROLE_SUPERADMIN, ROLE_PROJECT_SCIENTIST, "global_scientist", ROLE_SITE_PI, "site_scientist"},
    # PI 2026-12-12: same people as the AE summary
    "spurious_ae": {ROLE_SUPERADMIN, ROLE_PROJECT_SCIENTIST, "global_scientist", ROLE_SITE_PI, "site_scientist"},
    # PI 2026-12-12: the TSC report goes to the PIs
    "tsc_monthly": {ROLE_SUPERADMIN, ROLE_PROJECT_SCIENTIST, "global_scientist", ROLE_SITE_PI, "site_scientist"},
}


def _may_see_ready(key, user) -> bool:
    allowed = READY_REPORT_ROLES.get(key)
    return allowed is None or (user.role or "").lower() in allowed


def _ready_report(key, site, date_from, date_to, db, current_user, terms=None):
    from routers.dashboard import followup_by_baby
    from routers.reports import _scope_sites
    if key not in ready_reports.REPORT_KEYS or not features.ready_report_enabled(key):
        raise HTTPException(status_code=404, detail="No such report")
    sites = _scope_sites(current_user, site)
    if not _may_see_ready(key, current_user):
        raise HTTPException(status_code=403, detail="This report is not available for your role.")
    follow = {}

    def status_for(eid):
        try:
            return get_enrollment_status(eid, db=db, current_user=current_user)
        except HTTPException:
            return {}

    def composite_for(eid):
        try:
            c = get_composite_suggestion(eid, db=db, current_user=current_user)
        except HTTPException:
            return {}
        return {**c.get("components", {}), "composite_1": c["composite_1"], "composite_2": c["composite_2"]}

    def followup_for(eid):
        if not follow:
            follow.update({e: (st, why) for e, (_, st, why) in followup_by_baby(db).items()})
        return follow.get(eid, ({}, {}))

    if key == "outcome_matrix":
        import outcome_matrix as om
        rows = _outcome_matrix_rows(db, sites, current_user)
        return ready_reports._report(key, sites, "randomised babies born since the trial start",
                                     om.report_sections(rows, ready_reports.site_label))
    rep = ready_reports.build(key, db, sites, date_from, date_to, status_for=status_for,
                              composite_for=composite_for, followup_for=followup_for, terms=terms,
                              outcome_rows_for=lambda as_of: _outcome_matrix_rows(db, sites, current_user, as_of))
    if key == "spurious_ae":
        rep["can_decide"] = _may_decide_spurious(current_user)
    return rep


def _may_decide_spurious(user) -> bool:
    """Site PI, site scientist and Global PI; the view-only roles cannot save."""
    from deps import READ_ONLY_ROLES
    role = (user.role or "").lower()
    return _may_see_ready("spurious_ae", user) and role not in READ_ONLY_ROLES


# Form I's own fill-ins (FormI.jsx), so the outcome matrix shows what Form I
# would show for a blank item (PI 2026-11-26).
_PMA_FIELD_MAP = {
    36: {"death": "death36", "death_date": "death36_date", "nec_stage": "nec36_stage", "nec_date": "nec36_date",
         "ivh_grade3": "ivh36_grade3", "ivh_date": "ivh36_date", "cpvl_grade2": "cpvl36_grade2",
         "cpvl_date": "cpvl36_date", "rop": "rop36", "rop_date": "rop36_date", "rop_treated": "rop36_treated",
         "bpd_jensen_grade": "bpd36_jensen_grade", "bpd_jensen_date": "bpd36_jensen_date"},
    40: {"death": "death40", "death_date": "death40_date", "nec_stage": "nec40_stage", "nec_date": "nec40_date",
         "ivh_grade3": "ivh40_grade3", "ivh_date": "ivh40_date", "cpvl_grade2": "cpvl40_grade2",
         "cpvl_date": "cpvl40_date", "rop": "rop40", "rop_date": "rop40_date", "rop_treated": "rop40_treated",
         "abnormal_mri_tea": "abnormal_mri_tea"},
    44: {"death": "death44", "death_date": "death44_date", "nec_stage": "nec44_stage", "nec_date": "nec44_date",
         "ivh_grade3": "ivh44_grade3", "ivh_date": "ivh44_date", "cpvl_grade2": "cpvl44_grade2",
         "cpvl_date": "cpvl44_date", "rop": "rop44_assessed", "rop_date": "rop44_date",
         "rop_treated": "rop44_treated"},
}
_POST_RESUS_FIELDS = ("resp_support_72h", "sepsis_eos", "sepsis_los", "culture_positive_sepsis",
                      "culture_positive_body_fluid", "mortality_7_days", "mortality_7d_date",
                      "mortality_28_days", "mortality_28d_date")


def _form_i_suggestions(eid, ga_days, db, current_user) -> dict:
    """{Form I field: suggested value}, the same sources and mapping as FormI.jsx."""
    def safe(fn, *a, **kw):
        try:
            out = fn(*a, **kw)
            return out if isinstance(out, dict) else {}
        except Exception:   # a missing source leaves the item blank, never breaks the matrix
            db.rollback()
            return {}
    out = {}
    b = safe(get_birth_resuscitation, eid, db=db, current_user=current_user)
    for field, src in (("ventilation_required", "ppv_required"), ("resus_chest_compressions", "chest_compression"),
                       ("intubation_during_resus", "intubation"), ("time_to_spontaneous_breathing", "time_to_respiration")):
        if b.get(src) is not None:
            out[field] = b[src]
    post = safe(get_post_resus_prefill, eid, db=db, current_user=current_user)
    if post.get("has_data"):
        out.update({f: post[f] for f in _POST_RESUS_FIELDS if post.get(f) is not None})
    resp = safe(get_resp_prefill, eid, db=db, current_user=current_user)
    if resp.get("has_data"):
        for field, src in (("mv_days", "imv_days"), ("cpap_days", "cpap_days"), ("hfnc_days", "hfnc_days"),
                           ("nippv_days", "nippv_days")):
            if resp.get(src) is not None:
                out[field] = resp[src]
    inf = safe(get_infection_detect, eid, db=db, current_user=current_user)
    if inf.get("has_data"):
        out["sepsis_overall"] = "Yes" if inf.get("windows") else "No"
    surv = safe(get_survival_check, eid, db=db, current_user=current_user)
    if surv.get("did_not_survive") or surv.get("form_h_died"):
        out["mortality_in_hospital"] = "Yes"
        when = surv.get("form_h_date") or surv.get("date")
        if when:
            out["mortality_hospital_date"] = when
    elif surv.get("stay_ended"):
        out["mortality_in_hospital"] = "No"
    if ga_days is not None:
        for cp, fmap in _PMA_FIELD_MAP.items():
            d = safe(get_pma_assessment_prefill, eid, cp, gestation_weeks=ga_days // 7, gestation_days=ga_days % 7,
                     db=db, current_user=current_user)
            if d.get("has_data"):
                out.update({field: d[key] for key, field in fmap.items() if d.get(key) is not None})
    return out


def _outcome_matrix_rows(db, sites, current_user, as_of=None):
    """outcome_matrix.py rows for these sites (PI 2026-11-26). as_of (monthly
    TSC report): babies born by then, due / overdue worked out on that day."""
    import followup_booking as fbk
    import followup_due as fd
    import followup_list as fl
    import outcome_matrix as om
    from clinical_time import clinical_today
    today = as_of or clinical_today()
    kids = fd.babies(db, sites)
    if as_of:
        kids = [b for b in kids if b.get("dob") is None or b["dob"] <= as_of]
    eids = [b["enrollment_id"] for b in kids]
    if not eids:
        return []
    booked = fbk.bookings_by_key(db, eids)
    rops, form_l = {}, {}
    for r in db.query(ROPScreening).filter(ROPScreening.enrollment_id.in_(eids)).order_by(ROPScreening.id):
        rops[r.enrollment_id] = r
    for r in db.query(BlenderStudySummary).filter(BlenderStudySummary.enrollment_id.in_(eids)):
        form_l[r.enrollment_id] = r
    rows = []
    for b in kids:
        eid = b["enrollment_id"]
        try:
            comp = get_composite_suggestion(eid, db=db, current_user=current_user)
        except HTTPException:
            comp = {}
        visits = {r["checkpoint"]: r for r in fl.rows_for(b, today, booked, rops.get(eid)) if r["kind"] == "form_i"}
        sugg = _form_i_suggestions(eid, b.get("ga_days"), db, current_user)
        rows.append(om.row_for(b, comp, visits, today, form_l.get(eid), sugg))
    return rows


@app.get("/outcome-matrix")
def get_outcome_matrix(
    site: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Outcome matrix page (outcome_matrix.py): one row per randomised baby,
    one column per protocol outcome. Same people as Reports (Global PI,
    Project Scientist, Site PIs / Scientists own site). Never by arm; the
    baby's name only with PII rights."""
    import outcome_matrix as om
    from routers.reports import _scope_sites
    sites = _scope_sites(current_user, site)
    rows = _outcome_matrix_rows(db, sites, current_user)
    allowed = [r["enrollment_id"] for r in rows if can_view_pii_for_site(current_user, r["site"])]
    if allowed:
        from site_summary import pii_names
        brs = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id.in_(allowed)).all()
        found = pii_names(db, [b.screening_id for b in brs], [b.enrollment_id for b in brs if (b.baby_number or 1) > 1])
        names = {}
        for b in brs:
            mine = found.get(b.enrollment_id) if (b.baby_number or 1) > 1 else found.get(b.screening_id)
            names[b.enrollment_id] = (mine or {}).get("baby")
        for r in rows:
            r["name"] = names.get(r["enrollment_id"])
    totals = om.totals(rows)
    return {"sections": [{"key": k, "label": label} for k, label in om.SECTIONS], "columns": om.columns(),
            "rows": rows, "totals": totals, "totals_text": om.summary_texts(rows),
            "sites": sites}


@app.get("/reports/ready")
def list_ready_reports(current_user: User = Depends(get_current_user)):
    from routers.reports import _scope_sites
    _scope_sites(current_user, None)
    import tsc_report
    from clinical_time import clinical_today
    out = []
    for r in ready_reports.REPORTS:
        if _may_see_ready(r["key"], current_user) and features.ready_report_enabled(r["key"]):
            # the TSC report's periods: complete ones, newest first
            out.append({**r, "periods": tsc_report.period_options(clinical_today())} if r.get("periods") else r)
    return out


@app.get("/reports/ready/{key}")
def get_ready_report(key: str, site: Optional[str] = None, date_from: Optional[date] = None,
                     date_to: Optional[date] = None, terms: Optional[str] = None, db: Session = Depends(get_db),
                     current_user: User = Depends(get_current_user)):
    # terms: comma-separated AE term keys for the Spurious AE check (blank = all)
    return _ready_report(key, site, date_from, date_to, db, current_user, terms)


@app.get("/reports/ready/{key}/download")
def download_ready_report(key: str, format: str = "pdf", site: Optional[str] = None,
                          date_from: Optional[date] = None, date_to: Optional[date] = None,
                          terms: Optional[str] = None,
                          db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    if format not in ("pdf", "csv"):
        raise HTTPException(status_code=422, detail="format must be pdf or csv")
    rep = _ready_report(key, site, date_from, date_to, db, current_user, terms)
    record_audit(db, user_id=current_user.id, username=current_user.full_name or current_user.username,
                 action="EXPORT", table_name="report_ready",
                 new_values={"report": key, "format": format, "site": site, "date_from": str(date_from or ""),
                             "date_to": str(date_to or ""), **({"terms": terms} if terms else {})})
    db.commit()
    name = f"portal_{key}_{datetime.now():%Y%m%d_%H%M}.{format}"
    if format == "csv":
        body, media = ready_reports.to_csv(rep).encode("utf-8"), "text/csv; charset=utf-8"
    else:
        body, media = ready_reports.to_pdf(rep), "application/pdf"
    return Response(content=body, media_type=media, headers={"Content-Disposition": f'attachment; filename="{name}"'})


class SpuriousAEDecisionIn(BaseModel):
    enrollment_id: str
    key: str
    decision: str          # spurious_ae.DECISIONS key, or "open" to reopen
    reason: Optional[str] = None


@app.post("/spurious-ae/decisions", dependencies=[Depends(features.require("spurious_ae"))])
def save_spurious_ae_decision(body: SpuriousAEDecisionIn, db: Session = Depends(get_db),
                              current_user: User = Depends(get_current_user)):
    """A site closes (or reopens) one flagged row of the Spurious AE check
    (PI 2026-12-14). Same roles as the report; site staff for their own
    site's babies only. Not under /reports/, so the live-site rule applies."""
    import spurious_ae
    from models import SpuriousAEDecision
    if not _may_decide_spurious(current_user):
        raise HTTPException(status_code=403, detail="Only the site PI, site scientist or Global PI can record this")
    if body.decision != "open" and body.decision not in spurious_ae.DECISIONS:
        raise HTTPException(status_code=422, detail="Choose a decision")
    reason = " ".join((body.reason or "").split())
    if body.decision != "open" and len(reason) < 3:
        raise HTTPException(status_code=422, detail="Give a short reason")
    key = (body.key or "").strip()
    if not key or len(key) > 200:
        raise HTTPException(status_code=422, detail="Flag key missing")
    row = (db.query(BirthResuscitation.enrollment_id, Screening.site_name)
           .join(Screening, Screening.screening_id == BirthResuscitation.screening_id)
           .filter(BirthResuscitation.enrollment_id == body.enrollment_id).first())
    if not row:
        raise HTTPException(status_code=404, detail="Baby not found")
    if not is_global(current_user) and (current_user.site_name or "") != (row.site_name or ""):
        raise HTTPException(status_code=403, detail="Only for your own site's babies")
    who = current_user.full_name or current_user.username
    rec = SpuriousAEDecision(enrollment_id=body.enrollment_id, site_name=row.site_name, flag_key=key,
                             decision=body.decision, reason=reason or None, decided_by=who,
                             decided_at=datetime.now(timezone.utc))
    db.add(rec)
    db.flush()
    record_audit(db, user_id=current_user.id, username=who, action="CREATE", table_name="spurious_ae_decisions",
                 record_id=rec.id, new_values={"enrollment_id": body.enrollment_id, "key": key,
                                               "decision": body.decision, "reason": reason})
    db.commit()
    if body.decision == "open":
        return {"decision": None}
    return {"decision": {"decision": rec.decision, "reason": rec.reason, "by": who,
                         "at": rec.decided_at.date().isoformat()}}


@app.get("/reports/tsc/sent", dependencies=[Depends(features.require("tsc_report"))])
def list_sent_tsc_reports(db: Session = Depends(get_db), current_user: User = Depends(get_current_user)):
    """Monthly TSC reports as emailed (models.TSCReportCopy), newest first."""
    from models import TSCReportCopy
    if not _may_see_ready("tsc_monthly", current_user):
        raise HTTPException(status_code=403, detail="Not available for your role")
    rows = (db.query(TSCReportCopy.id, TSCReportCopy.period_from, TSCReportCopy.period_to, TSCReportCopy.sent_at,
                     TSCReportCopy.recipients)
            .order_by(TSCReportCopy.period_to.desc(), TSCReportCopy.id.desc()).all())
    return [{"id": r.id, "from": r.period_from.isoformat(), "to": r.period_to.isoformat(),
             "sent_at": r.sent_at.isoformat() if r.sent_at else None, "recipients": r.recipients} for r in rows]


@app.get("/reports/tsc/sent/{copy_id}/pdf", dependencies=[Depends(features.require("tsc_report"))])
def download_sent_tsc_report(copy_id: int, db: Session = Depends(get_db),
                             current_user: User = Depends(get_current_user)):
    """The PDF exactly as emailed; the download is audited like other reports."""
    from models import TSCReportCopy
    if not _may_see_ready("tsc_monthly", current_user):
        raise HTTPException(status_code=403, detail="Not available for your role")
    row = db.query(TSCReportCopy).filter(TSCReportCopy.id == copy_id).first()
    if not row:
        raise HTTPException(status_code=404, detail="Report not found")
    record_audit(db, user_id=current_user.id, username=current_user.full_name or current_user.username,
                 action="EXPORT", table_name="report_ready",
                 new_values={"report": "tsc_monthly_sent", "copy_id": copy_id, "format": "pdf",
                             "date_from": row.period_from.isoformat(), "date_to": row.period_to.isoformat()})
    db.commit()
    name = f"PORTAL_TSC_report_{row.period_from:%d-%m-%Y}_to_{row.period_to:%d-%m-%Y}_as_sent.pdf"
    return Response(content=row.pdf, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{name}"'})


@app.get("/neonatal-morbidities/pma-assessment-prefill/{enrollment_id}")
def get_pma_assessment_prefill(
    enrollment_id: str,
    checkpoint: int,
    gestation_weeks: int = None,
    gestation_days: int = 0,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Aggregates data for Form I's I.3/I.4/I.5 (Assessment at 36/40/44
    Weeks PMA) — the hardest domain in this whole auto-fill project, since
    it needs genuine point-in-time / cumulative-to-date logic keyed off a
    calculated PMA calendar date, not a simple any-day aggregate. Design
    decided with the PI 2026-08-25.

    PMA date: target_date = day1_date + (checkpoint*7 - (gestation_weeks*7
    + gestation_days)) days — same arithmetic Form K's own calcPma() uses
    client-side for MRI-at-TEA scheduling. gestation_weeks/_days are
    passed in by the caller (Form I's already-resolved
    resolveEffectiveGestation result) rather than re-resolved here, so
    this endpoint never disagrees with what the form itself displays.

    Form H (NeonatalMorbidities) is the PRIMARY source wherever it has an
    answer — it holds clinician-reviewed, already-graded values (BPD
    Jensen grade, NEC stage/surgery/date, IVH/PVL grade/date, ROP/
    treatment/date) that are more reliable than re-deriving from raw day
    logs, since the clinician filled Form H with full retrospective
    knowledge of the whole admission (confirmed field-for-field equivalent
    to the matching Form I CRF items before building this). Raw day-log/
    cranial-USG derivation is only a FALLBACK for fields Form H hasn't
    answered yet (baby still admitted, Form H incomplete).

    Field semantics (PI-confirmed 2026-08-25):
    - death36/40/44: INCREMENTAL windows, exactly as each CRF item states
      ("birth till 36wk", "36 till 40wk", "40 till 44wk") — day-of-death
      compared against [window_start_date, target_date]. "No" only fills
      when the data can confirm the baby was tracked alive past
      target_date (same discharge-aware logic as I.2's mortality fields —
      "any cause" includes post-discharge death the day logs can't see).
    - NEC / brain injury (IVH>=III / cPVL>=II) / ROP: CUMULATIVE to date —
      "has this ever been true by this PMA checkpoint", not a fresh
      occurrence since the previous checkpoint. When sourced from Form H,
      this means comparing Form H's own recorded diagnosis date against
      target_date — a Yes with no date on Form H is left blank for that
      specific checkpoint rather than guessed. The raw-day-log/cranial-USG
      fallback applies the same date-cutoff logic to its own derived
      onset dates.
    - BPD (I.3/36wk only, #29-32): Jensen grade (#29) is reused directly
      from Form H's bpd/bpd_support_36w — the exact same 3-bucket Jensen
      2019 classification, clinician-entered with full admission
      knowledge. Falls back to deriving from the RespCVNeuroDayLog row at
      the EXACT nicu_day of the 36-week PMA date only (no nearby-day
      substitution — left blank if that exact day wasn't logged), using
      support_modes/max_flow/endotracheal_intubation with HFNC treated
      the same as plain NC (flow-based Grade1/2 split, not automatically
      Grade 2 like CPAP/NIPPV). NICHD (#31): only the FiO2/Flow sub-
      fields are auto-filled (direct values from that same exact day's
      log) — the grade itself and "radiographic disease" stay manual,
      since radiographic confirmation has no day-log source at all and is
      a required, irreducible human input for NICHD grading.
    - Abnormal MRI at TEA (I.4/40wk only, #58): reused directly from Form
      K (MRIBrainAssessment) — selected_for_mri=False -> "Not done",
      overall_mri "Abnormal"/"Normal" -> "Yes"/"No".
    """
    require_enrollment_access(enrollment_id, db, current_user)
    if checkpoint not in PMA_CHECKPOINT_PREV_WEEKS:
        raise HTTPException(status_code=400, detail="checkpoint must be 36, 40, or 44")
    if gestation_weeks is None:
        return {"has_data": False}

    nicu = (
        db.query(NICUAdmission)
        .filter(NICUAdmission.enrollment_id == enrollment_id)
        .first()
    )
    if not nicu or not nicu.day1_date:
        return {"has_data": False}

    target_date = _pma_target_date(nicu.day1_date, gestation_weeks, gestation_days, checkpoint)
    if not target_date or target_date <= nicu.day1_date:
        # Baby was born at or past this PMA already (e.g. a near-term
        # enrollment and the 36-week checkpoint) — the checkpoint doesn't
        # meaningfully exist for this baby, nothing to compute.
        return {"has_data": False, "already_past_pma_at_birth": True}
    prev_weeks = PMA_CHECKPOINT_PREV_WEEKS[checkpoint]
    window_start_date = (
        _pma_target_date(nicu.day1_date, gestation_weeks, gestation_days, prev_weeks)
        if prev_weeks else nicu.day1_date
    )

    resp_logs = (
        db.query(RespCVNeuroDayLog)
        .filter(RespCVNeuroDayLog.enrollment_id == enrollment_id)
        .all()
    )
    inf_logs = (
        db.query(InfectGIHemaDayLog)
        .filter(InfectGIHemaDayLog.enrollment_id == enrollment_id)
        .order_by(InfectGIHemaDayLog.nicu_day)
        .all()
    )
    metab_logs = (
        db.query(MetabRenalVascEyeDayLog)
        .filter(MetabRenalVascEyeDayLog.enrollment_id == enrollment_id)
        .all()
    )
    form_h = (
        db.query(NeonatalMorbidities)
        .filter(NeonatalMorbidities.enrollment_id == enrollment_id)
        .order_by(NeonatalMorbidities.id.desc())
        .first()
    )

    def day_to_date(day):
        return nicu.day1_date + timedelta(days=day - 1)

    target_iso = target_date.isoformat()
    result = {"has_data": True, "target_date": target_iso}

    # ---- Death (incremental window) ----
    death_days = sorted({l.nicu_day for l in metab_logs if l.survived_the_day is False})
    if death_days:
        death_date = day_to_date(death_days[0])
        if window_start_date <= death_date <= target_date:
            result["death"] = "Yes"
            result["death_date"] = death_date.isoformat()
        else:
            result["death"] = "No"
    else:
        all_days = {l.nicu_day for l in resp_logs} | {l.nicu_day for l in inf_logs} | {l.nicu_day for l in metab_logs}
        last_known_date = day_to_date(max(all_days)) if all_days else None
        # discharge_date lives on NeonatalMorbidities (Form H), not
        # NICUAdmission -- this previously read nicu.discharge_date, an
        # attribute that has never existed on that model, crashing this
        # entire endpoint with a 500 (AttributeError) any time this branch
        # was reached (no day-log ever recorded a death). Found 2026-09-14
        # via a live report that Form I's brain-injury checkpoint stayed
        # permanently blank for a baby with a confirmed severe Form H IVH
        # grade -- the fetch was failing silently, caught by the frontend's
        # try/catch and only logged to console, never shown to the user.
        if form_h and form_h.discharge_date and (not last_known_date or form_h.discharge_date > last_known_date):
            last_known_date = form_h.discharge_date
        if last_known_date and last_known_date >= target_date:
            result["death"] = "No"

    # ---- NEC (cumulative-to-date; PI design 2026-09-28, rules in nec_suggestion.py) ----
    nec_findings, nec_negatives, nec_in_nicu = _nec_findings(
        db, enrollment_id, lambda n: day_to_date(n), form_h, inf_logs,
        lambda w: _pma_target_date(nicu.day1_date, gestation_weeks, gestation_days, w),
    )
    nec_death = None
    nec_death_days = sorted({l.nicu_day for l in metab_logs if l.survived_the_day is False})
    if nec_death_days:
        nec_death = day_to_date(nec_death_days[0])
    elif form_h and form_h.outcome == "Died":
        nec_death = form_h.discharge_date
    nec = suggest_nec(
        checkpoint=checkpoint, target_date=target_date, findings=nec_findings,
        negatives=nec_negatives, in_nicu_through=nec_in_nicu,
        outcome=form_h.outcome if form_h else None,
        discharge_date=form_h.discharge_date if form_h else None,
        death_date=nec_death, today=clinical_today(),
    )
    for k in ("nec_stage", "nec_date", "nec_surgery"):
        if nec.get(k) is not None:
            result[k] = nec[k]
    result["nec_note"] = nec["note"]
    result["nec_status"] = nec["status"]
    result["nec_sources_disagree"] = nec["sources_disagree"]

    # ---- Brain injury: IVH >= III / cPVL >= II (PI design 2026-09-28, rules in brain_injury_suggestion.py) ----
    bi_records = _brain_injury_records(
        db, enrollment_id, form_h,
        lambda w: _pma_target_date(nicu.day1_date, gestation_weeks, gestation_days, w),
    )
    bi_notes, bi_disagree = [], False
    for kind, key, date_key, flag_attr in (("ivh", "ivh_grade3", "ivh_date", "ivh"),
                                            ("cpvl", "cpvl_grade2", "cpvl_date", "cpvl_confirmed")):
        bi = suggest_brain_injury(
            kind=kind, checkpoint=checkpoint, target_date=target_date, dob=nicu.day1_date,
            records=bi_records[kind],
            flags=[day_to_date(l.nicu_day) for l in resp_logs if getattr(l, flag_attr, None) is True],
            term_date=_pma_target_date(nicu.day1_date, gestation_weeks, gestation_days, 40),
            outcome=form_h.outcome if form_h else None,
            discharge_date=form_h.discharge_date if form_h else None,
            death_date=nec_death, today=clinical_today(),
        )
        if bi["answer"] is not None:
            result[key] = bi["answer"]
            if bi["date"]:
                result[date_key] = bi["date"]
        bi_disagree = bi_disagree or bi["sources_disagree"]
        if bi["status"] == "not_applicable":
            bi_notes = [bi["note"][0].upper() + bi["note"][1:]]
            break
        if bi["note"]:
            bi_notes.append(("IVH ≥ III: " if kind == "ivh" else "cPVL ≥ II: ") + bi["note"])
    result["brain_note"] = "; ".join(bi_notes)
    result["brain_sources_disagree"] = bi_disagree

    # ---- ROP (cumulative-to-date; PI design 2026-09-27, rules in rop_suggestion.py) ----
    rop = _rop_checkpoint_suggestion(
        db, enrollment_id, checkpoint, target_date, nicu.day1_date,
        gestation_weeks, gestation_days, form_h, metab_logs,
    )
    for k in ("rop", "rop_date", "rop_treated", "rop_treatment_required"):
        if rop.get(k) is not None:
            result[k] = rop[k]
    result["rop_note"] = rop["note"]
    result["rop_status"] = rop["status"]
    result["rop_sources_disagree"] = rop["sources_disagree"]

    # ---- BPD (36wk checkpoint only) ----
    if checkpoint == 36:
        JENSEN_SUPPORT_TO_GRADE = {
            "NC ≤ 2L": "Nasal cannula ≤ 2 L/min → Grade 1",
            "NC > 2L / CPAP / NIPPV": "NC > 2 L/min or CPAP/NIPPV → Grade 2",
            "Invasive mechanical ventilation": "Invasive mechanical ventilation → Grade 3",
        }
        if form_h and form_h.bpd is False:
            result["bpd_jensen_grade"] = "Room air → No BPD"
        elif form_h and form_h.bpd is True and form_h.bpd_support_36w in JENSEN_SUPPORT_TO_GRADE:
            result["bpd_jensen_grade"] = JENSEN_SUPPORT_TO_GRADE[form_h.bpd_support_36w]
            result["bpd_jensen_date"] = target_iso
        else:
            nicu_day_36 = (target_date - nicu.day1_date).days + 1
            day_log = next((l for l in resp_logs if l.nicu_day == nicu_day_36), None)
            if day_log:
                modes = [m.strip() for m in (day_log.support_modes or "").split(",") if m.strip()]
                invasive_modes = {"SIMV", "AC", "PSV", "HFOV"}
                flow_modes = {"NC", "HFNC"}
                pressure_modes = {"CPAP", "NIPPV"}
                if day_log.endotracheal_intubation is True or (set(modes) & invasive_modes):
                    grade = "Invasive mechanical ventilation → Grade 3"
                elif set(modes) & pressure_modes:
                    grade = "NC > 2 L/min or CPAP/NIPPV → Grade 2"
                elif set(modes) & flow_modes:
                    flow = day_log.max_flow
                    grade = (
                        "NC > 2 L/min or CPAP/NIPPV → Grade 2" if (flow is not None and flow > 2)
                        else "Nasal cannula ≤ 2 L/min → Grade 1"
                    )
                else:
                    grade = "Room air → No BPD"
                result["bpd_jensen_grade"] = grade
                result["bpd_jensen_date"] = target_iso
                result["bpd36_nichd_fio2"] = day_log.max_fio2
                result["bpd36_nichd_flow"] = day_log.max_flow
        if "bpd36_nichd_fio2" not in result:
            nicu_day_36 = (target_date - nicu.day1_date).days + 1
            day_log = next((l for l in resp_logs if l.nicu_day == nicu_day_36), None)
            if day_log:
                result["bpd36_nichd_fio2"] = day_log.max_fio2
                result["bpd36_nichd_flow"] = day_log.max_flow

    # ---- Abnormal MRI at TEA (40wk checkpoint only) ----
    if checkpoint == 40:
        mri = (
            db.query(MRIBrainAssessment)
            .filter(MRIBrainAssessment.enrollment_id == enrollment_id)
            .first()
        )
        if mri:
            if mri.selected_for_mri is False:
                result["abnormal_mri_tea"] = "Not done"
            elif mri.overall_mri == "Abnormal":
                result["abnormal_mri_tea"] = "Yes"
            elif mri.overall_mri == "Normal":
                result["abnormal_mri_tea"] = "No"

    return result


# ============================================================================
# FORM G  -  STUDY OUTCOMES ENDPOINTS
# ============================================================================

def _refuse_bad_study_outcome_dates(db: Session, enrollment_id, existing, changes: dict) -> None:
    """Form I dates against birth and today (study_outcome_rules.py)."""
    fields = set(OTHER_DATES) | set(DEATHS) | {t for _, t, _ in DEATHS.values()}
    old = {k: getattr(existing, k, None) if existing else None for k in fields}
    new = {k: changes.get(k, old[k]) for k in fields}
    if new == old:
        return
    br = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == enrollment_id).first()
    errs = study_outcome_errors(new, old, br.date_of_birth if br else None,
                                br.time_of_birth if br else None, clinical_now())
    if errs:
        raise HTTPException(status_code=422, detail=" ".join(errs))


@app.post("/study-outcomes/", response_model=StudyOutcomesOut)
@versioned
def create_study_outcomes(
    data: StudyOutcomesCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    guard_form_save(db, StudyOutcomes, data.enrollment_id, row_base, "Form I", data=data, user=current_user)
    # Upsert, same pattern as neonatal-morbidities: Form I is one
    # comprehensive record per enrollment filled incrementally across
    # sessions (36/40/44-week follow-ups), not a repeatable-events list,
    # so POST after the first save should update, not duplicate.
    existing = (
        db.query(StudyOutcomes)
        .filter(StudyOutcomes.enrollment_id == data.enrollment_id)
        .order_by(StudyOutcomes.id.desc())
        .first()
    )
    changes = data.model_dump(exclude_unset=True) if existing else data.model_dump()
    _refuse_bad_study_outcome_dates(db, data.enrollment_id, existing, changes)
    if existing:
        for key, value in changes.items():
            if hasattr(existing, key) and key != "enrollment_id":
                setattr(existing, key, value)
        db.commit()
        db.refresh(existing)
        return existing

    record = StudyOutcomes(**data.model_dump())
    db.add(record)
    db.commit()
    db.refresh(record)
    return record

@app.get("/study-outcomes/{enrollment_id}", response_model=list[StudyOutcomesOut])
@versioned
def get_study_outcomes(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    return (
        db.query(StudyOutcomes)
        .filter(StudyOutcomes.enrollment_id == enrollment_id)
        .order_by(StudyOutcomes.id.asc())
        .all()
    )

@app.post("/cranial-ultrasound/", response_model=CranialUltrasoundOut)
def create_cranial_ultrasound(
    data: CranialUltrasoundCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    record = CranialUltrasound(**data.model_dump())
    db.add(record)
    db.commit()
    db.refresh(record)
    return record

@app.post("/rop-screening/", response_model=ROPScreeningOut)
@versioned
def create_rop_screening(
    data: ROPScreeningCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    guard_form_save(db, ROPScreening, data.enrollment_id, row_base, "Form G", data=data, user=current_user)

    existing = (
        db.query(ROPScreening)
        .filter(ROPScreening.enrollment_id == data.enrollment_id)
        .first()
    )
    if existing:
        for key, value in data.model_dump(exclude_unset=True).items():
            if hasattr(existing, key):
                setattr(existing, key, value)
        db.commit()
        db.refresh(existing)
        return enrich_rop_screening_payload(existing, db)

    record = ROPScreening(**data.model_dump())
    db.add(record)
    db.commit()
    db.refresh(record)
    return enrich_rop_screening_payload(record, db)


@app.get("/rop-screening/{enrollment_id}", response_model=ROPScreeningOut)
def get_rop_screening(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(ROPScreening)
        .filter(ROPScreening.enrollment_id == enrollment_id)
        .order_by(ROPScreening.id.desc())
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="ROP screening record not found")
    return enrich_rop_screening_payload(record, db)


@app.get("/neonatal-morbidities/rop-consistency/{enrollment_id}")
def get_rop_consistency(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Form H vs Form G ROP field cross-check (review-only; never auto-corrects)."""
    require_enrollment_access(enrollment_id, db, current_user)
    return build_rop_consistency_report(enrollment_id, db)

# ============================================================================
# FORM J  -  COMPOSITE OUTCOME ENDPOINTS
# ============================================================================

@app.post("/composite-outcome/", response_model=CompositeOutcomeOut)
def create_composite_outcome(
    data: CompositeOutcomeCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    allowed_fields = CompositeOutcome.__table__.columns.keys()

    filtered_data = {
        key: value
        for key, value in data.model_dump().items()
        if key in allowed_fields
    }

    record = CompositeOutcome(**filtered_data)
    db.add(record)
    db.commit()
    db.refresh(record)
    return record

@app.get("/composite-outcome/{enrollment_id}", response_model=list[CompositeOutcomeOut])
def get_composite_outcome(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    return (
        db.query(CompositeOutcome)
        .filter(CompositeOutcome.enrollment_id == enrollment_id)
        .order_by(CompositeOutcome.created_at.desc())
        .all()
    )

# ============================================================================
# FORM J ? EXTERNAL HOSPITAL ASSESSMENT (36 / 40 / 44 weeks)
# ============================================================================

@app.post("/external-hospital-assessment/", response_model=ExternalHospitalAssessmentOut)
@versioned
def upsert_external_hospital_assessment(
    data: ExternalHospitalAssessmentCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    if data.assessment_weeks is None or int(data.assessment_weeks) < 1:
        raise HTTPException(status_code=400, detail="assessment_weeks must be a positive number")
    weeks = int(data.assessment_weeks)
    guard_form_save(db, ExternalHospitalAssessment, data.enrollment_id, row_base,
                    f"Form J ({weeks}-week visit)", assessment_weeks=weeks, data=data, user=current_user)

    existing = (
        db.query(ExternalHospitalAssessment)
        .filter(
            ExternalHospitalAssessment.enrollment_id == data.enrollment_id,
            ExternalHospitalAssessment.assessment_weeks == weeks,
        )
        .first()
    )
    # Only the answers sent change an existing visit (audit 2026-12-07: a
    # save with only some answers emptied all the others).
    allowed = set(ExternalHospitalAssessment.__table__.columns.keys()) - {"id", "created_at", "updated_at"}
    sent = data.model_dump(exclude_unset=True) if existing else data.model_dump()
    payload = {k: v for k, v in sent.items() if k in allowed}
    payload["assessment_weeks"] = weeks

    br = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == data.enrollment_id).first()
    errs = []
    if not existing:
        week_err = visit_week_error(weeks, br.gestation_weeks if br else None)
        if week_err:
            errs.append(week_err)
    old = {k: getattr(existing, k, None) if existing else None for k in (*VISIT_DATES, "death_time")}
    new = {k: payload.get(k, old[k]) for k in old}
    errs += visit_errors(new, old, br.date_of_birth if br else None,
                         br.time_of_birth if br else None, clinical_now())
    if errs:
        raise HTTPException(status_code=422, detail="Form K: " + " ".join(errs))

    if existing:
        for key, value in payload.items():
            if key in ("enrollment_id", "assessment_weeks"):
                continue
            setattr(existing, key, value)
        db.commit()
        db.refresh(existing)
        return existing

    record = ExternalHospitalAssessment(**payload)
    db.add(record)
    try:
        db.commit()
    except Exception:
        db.rollback()
        raise
    db.refresh(record)
    return record


@app.get(
    "/external-hospital-assessment/{enrollment_id}",
    response_model=list[ExternalHospitalAssessmentOut],
)
@versioned
def get_external_hospital_assessments(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    return (
        db.query(ExternalHospitalAssessment)
        .filter(ExternalHospitalAssessment.enrollment_id == enrollment_id)
        .order_by(ExternalHospitalAssessment.assessment_weeks.asc())
        .all()
    )

# ============================================================================
# FIO2 AUC LOGGING ENDPOINTS
# ============================================================================

def save_fio2_auc_logs(db: Session, enrollment_id: str, record, incoming_logs):
    """Merge the sent windows, refuse impossible ones (fio2_auc_rules.py) and
    work the totals out from the saved logs. The client's own totals are
    ignored: a save without them no longer wipes them (audit 2026-12-07)."""
    old_logs = list(record.fio2_logs or []) if record else []
    merged = merge_fio2_logs(old_logs, incoming_logs) if record else list(incoming_logs or [])
    br = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == enrollment_id).first()
    errs = fio2_log_errors(old_logs, merged, br.date_of_birth if br else None, clinical_now().date())
    if errs:
        raise HTTPException(status_code=422, detail="Form J: " + " ".join(errs))
    if not record:
        record = FiO2AUC(enrollment_id=enrollment_id)
        db.add(record)
    record.fio2_logs = merged
    for k, v in fio2_totals(merged).items():
        setattr(record, k, v)
    return record


@app.post("/fio2-auc/", response_model=FiO2AUCLogOut)
def create_fio2_auc(
    data: FiO2AUCLogCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Upsert — one FiO₂ row per enrollment (same as PUT). Prevents web/mobile
    POST from stacking duplicate rows that hide older good data on GET newest-first."""
    require_enrollment_access(data.enrollment_id, db, current_user)
    record = (
        db.query(FiO2AUC)
        .filter(FiO2AUC.enrollment_id == data.enrollment_id)
        .order_by(FiO2AUC.created_at.desc())
        .first()
    )
    record = save_fio2_auc_logs(db, data.enrollment_id, record, data.fio2_logs)
    db.commit()
    db.refresh(record)
    return record

@app.get("/fio2-auc/{enrollment_id}", response_model=list[FiO2AUCLogOut])
def get_fio2_auc(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    return (
        db.query(FiO2AUC)
        .filter(FiO2AUC.enrollment_id == enrollment_id)
        .order_by(FiO2AUC.created_at.desc())
        .all()
    )


@app.put("/fio2-auc/{enrollment_id}")
def update_fio2_auc(
    enrollment_id: str,
    data: FiO2AUCLogCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(FiO2AUC)
        .filter(FiO2AUC.enrollment_id == enrollment_id)
        .order_by(FiO2AUC.created_at.desc())
        .first()
    )
    record = save_fio2_auc_logs(db, enrollment_id, record, data.fio2_logs)
    db.commit()
    db.refresh(record)
    return record

# ============================================================================
# RESP / CV / NEURO LOG ENDPOINTS
# ============================================================================

@app.post("/resp-cv-neuro-log/", response_model=RespCVNeuroLogOut)
def create_resp_cv_neuro_log(
    data: RespCVNeuroLogCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    payload = split_and_store_pii(
        db,
        data.model_dump(),
        LOG_PII_FIELDS,
        enrollment_id=data.enrollment_id,
        site_name=site_for_enrollment(db, data.enrollment_id),
    )
    record = RespCVNeuroLog(**payload)
    db.add(record)
    db.commit()
    db.refresh(record)
    return record

@app.get("/resp-cv-neuro-log/{enrollment_id}", response_model=list[RespCVNeuroLogOut])
def get_resp_cv_neuro_log(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    return (
        db.query(RespCVNeuroLog)
        .filter(RespCVNeuroLog.enrollment_id == enrollment_id)
        .order_by(RespCVNeuroLog.created_at.desc())
        .all()
    )


@app.put("/resp-cv-neuro-log/{enrollment_id}")
def update_resp_cv_neuro_log(
    enrollment_id: str,
    data: RespCVNeuroLogCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(RespCVNeuroLog)
        .filter(RespCVNeuroLog.enrollment_id == enrollment_id)
        .order_by(RespCVNeuroLog.created_at.desc())
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Record not found")
    record.daily_log  = data.daily_log
    record.gestation  = data.gestation
    record.mother_name= data.mother_name
    db.commit()
    db.refresh(record)
    return record

# ============================================================================
# INFECTION / GI / HEMA LOG ENDPOINTS
# ============================================================================

@app.post("/infect-gi-hema-log/", response_model=InfectGIHemaLogOut)
def create_infect_gi_hema_log(
    data: InfectGIHemaLogCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    payload = split_and_store_pii(
        db,
        data.model_dump(),
        LOG_PII_FIELDS,
        enrollment_id=data.enrollment_id,
        site_name=site_for_enrollment(db, data.enrollment_id),
    )
    record = InfectGIHemaLog(**payload)
    db.add(record)
    db.commit()
    db.refresh(record)
    return record

# ============================================================================
# METABOLIC / RENAL / VASCULAR / EYE LOG ENDPOINTS
# ============================================================================

@app.post(
    "/metab-renal-vasc-eye-log/",
    response_model=MetabRenalVascEyeLogOut
)
def create_metab_renal_vasc_eye_log(
    data: MetabRenalVascEyeLogCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    payload = split_and_store_pii(
        db,
        data.model_dump(),
        LOG_PII_FIELDS,
        enrollment_id=data.enrollment_id,
        site_name=site_for_enrollment(db, data.enrollment_id),
    )
    record = MetabRenalVascEyeLog(**payload)
    db.add(record)
    db.commit()
    db.refresh(record)
    return record

# ============================================================================
# SERIOUS ADVERSE EVENT ENDPOINTS
# ============================================================================

def _refuse_empty_sae_report(data: SAEReportCreate) -> None:
    """A Form Y report must say what the SAE is (PI 2026-10-26): an empty
    report (01-B-001, 21 Oct) looked like a reported SAE and sent the SAE
    alert email. report_date is not enough, the new form fills it in."""
    events = data.events if isinstance(data.events, list) else []
    if not fc.answered(data.diagnosis) and not any(
            isinstance(e, dict) and fc.answered(e.get("term")) for e in events):
        raise HTTPException(
            status_code=422,
            detail="Enter the diagnosis (what the SAE is) before saving the SAE report. "
                   "Pick the event from the AE form to fill it in.",
        )


def _apply_sae_rules(payload: dict, old=None) -> None:
    import sae_rules
    refusal = sae_rules.apply_rules(payload, old)
    if refusal:
        raise HTTPException(status_code=422, detail=refusal)


def _add_to_sae_list(db: Session, record: SAEReport) -> None:
    """An Initial report starts its row on the SAE list, for the 24-hour and
    14-day deadlines (PI 2026-10-31). A failure must not lose the report."""
    import sae_rules
    from list_merge import with_row_ids
    try:
        rows = sae_rules.list_rows(record)          # one row per SAE in the report
        listing = db.query(SAEList).filter(SAEList.enrollment_id == record.enrollment_id).first()
        if listing is None:
            listing = SAEList(enrollment_id=record.enrollment_id, rows=[])
            db.add(listing)
        listing.rows = with_row_ids(sae_rules.add_all_to_list(listing.rows, rows))
        db.commit()
    except Exception:
        db.rollback()
        logger.exception("Could not add SAE list row for report %s", record.id)


def _mark_14_day_report(db: Session, record: SAEReport) -> None:
    """A Follow-up or Final report fills its SAE list row's 14-day date. A
    failure must not lose the report."""
    import sae_rules
    try:
        listing = db.query(SAEList).filter(SAEList.enrollment_id == record.enrollment_id).first()
        rows = sae_rules.mark_14_day(listing.rows, record) if listing else None
        if rows is not None:
            listing.rows = rows
            db.commit()
    except Exception:
        db.rollback()
        logger.exception("Could not fill the 14-day date for report %s", record.id)


def _sae_payload(data: SAEReportCreate) -> dict:
    """Full dump filtered to model columns; normalize list/bool defaults."""
    allowed = set(SAEReport.__table__.columns.keys()) - {
        "id", "created_at", "updated_at",
    }
    payload = {k: v for k, v in data.model_dump().items() if k in allowed}
    if payload.get("seriousness") is None:
        payload["seriousness"] = []
    if payload.get("ongoing") is None:
        payload["ongoing"] = False
    return payload


def _sae_notification_recipients(db: Session, site: str) -> list[str]:
    """Site scientist emails on file, the configured site PI email, and (PI
    2026-10-25) the Global PI and Project Scientist for every site."""
    import sae_config
    from deps import ROLE_GLOBAL_SCIENTIST, ROLE_PROJECT_SCIENTIST, ROLE_SITE_SCIENTIST, ROLE_SUPERADMIN

    recipients = []
    scientists = (
        db.query(User)
        .filter(
            User.role == ROLE_SITE_SCIENTIST,
            User.site_name == site,
            User.is_active.is_(True),
        )
        .all()
    )
    for u in scientists:
        if u.email:
            recipients.append(u.email)
    if not any(u.email for u in scientists):
        logger.warning("SAE notify: no active site_scientist with an email on file for site=%r", site)

    site_cfg = sae_config.site_for(site)
    pi_email = site_cfg.get("pi_email", "") or ""
    if pi_email and not str(pi_email).startswith("[TO BE PROVIDED"):
        recipients.append(pi_email)
    else:
        logger.warning("SAE notify: no pi_email configured for site=%r", site)

    central = (
        db.query(User)
        .filter(
            User.role.in_([ROLE_SUPERADMIN, ROLE_PROJECT_SCIENTIST, ROLE_GLOBAL_SCIENTIST]),
            User.is_active.is_(True),
        )
        .all()
    )
    recipients.extend(u.email for u in central if u.email)

    seen = set()
    unique = []
    for addr in recipients:
        key = addr.strip().lower()   # the PGIMER PI is also the Global PI
        if key not in seen:
            seen.add(key)
            unique.append(addr.strip())
    return unique


@app.post("/sae-report/", response_model=SAEReportOut)
def create_sae_report(
    data: SAEReportCreate,
    background_tasks: BackgroundTasks,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Create a new SAE report (multiple reports allowed per enrollment)."""
    require_enrollment_access(data.enrollment_id, db, current_user)
    _refuse_empty_sae_report(data)
    payload = _sae_payload(data)
    _apply_sae_rules(payload)           # several SAEs: checks them and fills the single fields
    import safety_dates
    safety_dates.refuse(safety_dates.form_y_problems(payload, None, safety_dates.limits(db, data.enrollment_id)))
    record = SAEReport(**payload)
    db.add(record)
    db.commit()
    db.refresh(record)
    if record.report_type == "Initial":
        _add_to_sae_list(db, record)
    _mark_14_day_report(db, record)

    recipients = _sae_notification_recipients(db, record.site or "")
    if recipients:
        import sae_config
        site_cfg = sae_config.site_for(record.site or "")
        html = email_service.build_sae_notification_html(
            record,
            site_display=site_cfg.get("display", record.site or "Unknown site"),
            severity_label=sae_config.severity_label(record.severity),
            portal_url=f"https://portaltrial.in/form-y-sae/{record.enrollment_id}",
        )
        subject = (
            f"Serious adverse event reported — "
            f"{site_cfg.get('display', record.site)} — Enrollment {record.enrollment_id}"
        )
        background_tasks.add_task(email_service.send_email, recipients, subject, html)

    return record


@app.get("/sae-report/id/{report_id}", response_model=SAEReportOut)
def get_sae_report(
    report_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    record = db.query(SAEReport).filter(SAEReport.id == report_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="SAE report not found")
    require_enrollment_access(record.enrollment_id, db, current_user)
    return record


@app.put("/sae-report/{report_id}", response_model=SAEReportOut)
def update_sae_report(
    report_id: int,
    data: SAEReportCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Full-field update so cleared values persist (no data loss / stale fields).
    Follow-up-report notification email is a deliberate separate addition if wanted later."""
    record = db.query(SAEReport).filter(SAEReport.id == report_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="SAE report not found")
    require_enrollment_access(record.enrollment_id, db, current_user)
    if record.withdrawn_at is not None:
        raise HTTPException(status_code=422, detail="This SAE report was withdrawn (entered in error) and cannot be edited.")
    if data.enrollment_id and data.enrollment_id != record.enrollment_id:
        require_enrollment_access(data.enrollment_id, db, current_user)
    _refuse_empty_sae_report(data)

    payload = _sae_payload(data)
    _apply_sae_rules(payload, record)   # several SAEs: checks them and fills the single fields
    import safety_dates
    safety_dates.refuse(safety_dates.form_y_problems(payload, record, safety_dates.limits(db, record.enrollment_id)))
    for key, value in payload.items():
        if key == "enrollment_id":
            continue
        setattr(record, key, value)

    db.commit()
    db.refresh(record)
    if record.report_type == "Initial":
        _add_to_sae_list(db, record)    # an SAE added to the report later gets its list row too
    _mark_14_day_report(db, record)
    return record


@app.post("/sae-report/{report_id}/withdraw", response_model=SAEReportOut)
def withdraw_sae_report(
    report_id: int,
    data: dict = Body(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Withdraw a Form Y entered in error (PI 2026-11-25): Site PI of that site,
    the Project Scientist (PI 2026-11-26) or the Global PI, with a reason. The row stays (audit trail) but drops out of
    every count, list and alert. {"reason": "...", "restore": true} undoes it
    (Global PI only)."""
    record = db.query(SAEReport).filter(SAEReport.id == report_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="SAE report not found")
    require_enrollment_access(record.enrollment_id, db, current_user)
    role = (current_user.role or "").lower()
    if data.get("restore"):
        if not is_superadmin(current_user):
            raise HTTPException(status_code=403, detail="Only the Global PI or the Project Scientist can restore a withdrawn SAE report.")
        record.withdrawn_at = record.withdrawn_by = record.withdrawn_reason = None
    else:
        if not (is_superadmin(current_user) or role == "site_pi" or is_oversight(current_user)):
            raise HTTPException(status_code=403, detail=("Only the Site PI, the Project Scientist or the "
                                                         "Global PI can withdraw an SAE report."))
        reason = (data.get("reason") or "").strip()
        if len(reason) < 5:
            raise HTTPException(status_code=422, detail="Give the reason (e.g. entered in error: not an SAE).")
        record.withdrawn_at = datetime.utcnow()
        record.withdrawn_by = (current_user.full_name or current_user.username or "").strip() or current_user.username
        record.withdrawn_reason = reason[:1000]
    db.commit()
    db.refresh(record)
    return record


@app.post("/sae-report/{enrollment_id}/draft-narrative")
def draft_sae_narrative(
    enrollment_id: str,
    data: SAEReportCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Rule-based draft of Form Y item VIII from the form as it stands; saves nothing."""
    require_enrollment_access(enrollment_id, db, current_user)
    import sae_narrative
    import sae_rules
    form = data.model_dump()
    if isinstance(form.get("events"), list) and form["events"]:
        sae_rules.summarize(form)       # the draft reads the single fields
    return {"narrative": sae_narrative.build(db, enrollment_id, form)}


@app.get("/sae-report/{enrollment_id}", response_model=List[SAEReportOut])
def list_sae_reports(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """List all SAE reports for an enrollment (newest first)."""
    require_enrollment_access(enrollment_id, db, current_user)
    return (
        db.query(SAEReport)
        .filter(SAEReport.enrollment_id == enrollment_id)
        .order_by(SAEReport.id.desc())
        .all()
    )

_DOCX_MEDIA = "application/vnd.openxmlformats-officedocument.wordprocessingml.document"


def _concomitant_from_logs(db, enrollment_id, day1_date):
    """Build the DSMC item-14 concomitant-therapy table from the daily
    study logs. One row per therapy, spanning the first and last NICU day
    it was recorded."""
    def day_label(n):
        if day1_date and n:
            return f"Day {n} ({(day1_date + timedelta(days=n - 1)).isoformat()})"
        return f"Day {n}" if n else "—"

    spec = [
        (RespCVNeuroDayLog, [
            ("surfactant", "Surfactant"),
            ("caffeine", "Caffeine"),
            ("postnatal_steroids", "Postnatal corticosteroids"),
            ("vasoactive_support", "Vasoactive / inotrope support"),
        ]),
        (InfectGIHemaDayLog, [
            ("antibiotics", "Antibiotics"),
            ("phototherapy", "Phototherapy"),
            ("exchange_transfusion", "Exchange transfusion"),
            ("prbc_transfusion", "Packed red cell transfusion"),
            ("platelet_transfusion", "Platelet transfusion"),
            ("ffp_cryo", "FFP / cryoprecipitate"),
            ("parenteral_nutrition", "Parenteral nutrition"),
        ]),
        (MetabRenalVascEyeDayLog, [
            ("insulin", "Insulin"),
            ("dialysis_crrt", "Dialysis / CRRT"),
        ]),
    ]
    rows = []
    for model, fields in spec:
        logs = db.query(model).filter(model.enrollment_id == enrollment_id).all()
        for attr, label in fields:
            days = sorted(l.nicu_day for l in logs
                          if getattr(l, attr, None) is True and l.nicu_day is not None)
            if days:
                rows.append({
                    "therapy": label,
                    "first_day": day_label(days[0]),
                    "last_day": day_label(days[-1]),
                    "notes": f"{len(days)} day(s) recorded",
                })
    return rows


def _linked_ae_for_report(snap):
    """The AE copy saved on an SAE report (v1.1) -> item 15.1's linked-AE line."""
    if not isinstance(snap, dict) or not snap:
        return None
    import sae_config
    return {
        "description": snap.get("description") or snap.get("definition_no") or "—",
        "grade_label": sae_config.severity_label(snap.get("grade")),
        "evidence": snap.get("severity_desc") or "—",
    }


def _assemble_sae_context(db, enrollment_id, record, current_user):
    import sae_report  # noqa: F401  (keeps the docx import lazy)

    site_code = (record.site or "").strip()
    if not site_code:
        scr = screening_for_enrollment(db, enrollment_id)
        site_code = (scr.site_name or "").strip() if scr else ""

    br = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )
    scr = screening_for_enrollment(db, enrollment_id)
    nicu = (
        db.query(NICUAdmission)
        .filter(NICUAdmission.enrollment_id == enrollment_id)
        .first()
    )
    day1_date = nicu.day1_date if nicu else None

    pii = None
    try:
        pii = get_pii_for_participant(db, enrollment_id=enrollment_id)
    except Exception:  # decryption / KMS issues must not break the report
        pii = None

    initials = None
    if pii and getattr(pii, "baby_name", None):
        initials = pii.baby_name
    elif pii and (getattr(pii, "mother_first_name", None) or getattr(pii, "mother_surname", None)):
        initials = f"Baby of {(pii.mother_first_name or '').strip()} {(pii.mother_surname or '').strip()}".strip()

    identifier_bits = [enrollment_id]
    if br and br.baby_admission_no:
        identifier_bits.append(f"Adm. no. {br.baby_admission_no}")
    if pii and getattr(pii, "hospital_admission_number", None):
        identifier_bits.append(f"Hosp. no. {pii.hospital_admission_number}")
    if br and br.baby_uid:
        identifier_bits.append(f"Baby UID {br.baby_uid}")

    dob = br.date_of_birth.isoformat() if br and br.date_of_birth else None
    gest_wk = (br.gestation_weeks if br else None) or (scr.gestation_weeks if scr else None)
    gest_d = (br.gestation_days if br else None) or (scr.gestation_days if scr else None)
    gestation = f"{gest_wk} weeks {gest_d or 0} days" if gest_wk else None

    prior = (
        db.query(SAEReport)
        .filter(SAEReport.enrollment_id == enrollment_id, SAEReport.id != record.id,
                SAEReport.withdrawn_at.is_(None))
        .order_by(SAEReport.id.asc())
        .all()
    )

    return {
        "site_code": site_code,
        "patient": {
            "initials": initials,
            "identifier": " · ".join(identifier_bits),
            "gender": (br.gender if br else None),
            "dob": dob,
            "age_text": None,
            "weight_kg": f"{br.birth_weight:g} g (birth weight)" if br and br.birth_weight else None,
            "gestation": gestation,
        },
        "concomitant": _concomitant_from_logs(db, enrollment_id, day1_date),
        "prior_reports": [
            {"report_type": r.report_type, "report_date": r.report_date, "diary_no": None}
            for r in prior
        ],
        # Copy of the AE saved on the report when it was linked (v1.1).
        "linked_ae": _linked_ae_for_report(getattr(record, "linked_ae", None)),
        "generated_by": getattr(current_user, "username", None),
    }


@app.get("/sae-report/{enrollment_id}/{report_id}/document")
def download_sae_report_document(
    enrollment_id: str,
    report_id: int,
    kind: str = "report",
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Generate the PGIMER-DSMC SAE Reporting Form (kind='report') or the
    PI 24-hour covering letter (kind='covering_letter') as a .docx,
    pre-filled from the saved SAE report + the enrolment's clinical data.
    Blinded to the randomised oxygen arm. Trial/site constants that have
    not been configured print as explicit [TO BE PROVIDED] blanks."""
    record = db.query(SAEReport).filter(SAEReport.id == report_id).first()
    if not record or record.enrollment_id != enrollment_id:
        raise HTTPException(status_code=404, detail="SAE report not found")
    require_enrollment_access(enrollment_id, db, current_user)

    import sae_report
    ctx = _assemble_sae_context(db, enrollment_id, record, current_user)
    if kind == "covering_letter":
        data = sae_report.build_covering_letter_docx(record, ctx)
        fname = f"SAE_covering_letter_{enrollment_id}_{report_id}.docx"
    else:
        data = sae_report.build_sae_report_docx(record, ctx)
        fname = f"SAE_report_{enrollment_id}_{report_id}.docx"

    return Response(
        content=data,
        media_type=_DOCX_MEDIA,
        headers={"Content-Disposition": f'attachment; filename="{fname}"'},
    )


def ae_grade_from_text(text):
    """"Grade 2: Moderate ..." -> "2" (PI 2026-11-03: staff paste the INC scale
    text and leave the Grade box blank; 22 of 79 trial rows)."""
    m = re.match(r"\s*grade\s*([1-5])\b", str(text or ""), re.I)
    return m.group(1) if m else None


def _fill_ae_grades(rows, before) -> list:
    """A blank grade is taken from severity text that starts "Grade N", only
    on a new row or one whose severity text this save changed (PI 2026-11-03:
    prospective; grades left blank before are filled by the site by hand)."""
    old = {e.get("row_id"): e.get("severity_desc") for e in before or [] if isinstance(e, dict) and e.get("row_id")}
    def fill(e):
        g = ae_grade_from_text(e.get("severity_desc"))
        rid = e.get("row_id")
        changed = not rid or rid not in old or old[rid] != e.get("severity_desc")
        return {**e, "grade": g} if g and changed and not fc.answered(e.get("grade")) else e
    return [fill(e) if isinstance(e, dict) else e for e in rows] if rows else rows


def _mark_ae_ongoing_at_death(rows) -> list:
    """A grade 5 (death) AE row with no end date is "Ongoing at death": the
    event did not end (PI 2026-12-04). A row with an end date is left for
    the date check to refuse."""
    out = []
    for e in rows or []:
        if isinstance(e, dict) and str(e.get("description") or "").strip().lower().startswith("death"):
            e = {**e, "ongoing": None}            # death itself: no end date, no "ongoing"
        elif isinstance(e, dict) and str(e.get("grade") or "").strip() == "5" and not fc.answered(e.get("end_date")):
            e = {**e, "ongoing": "Ongoing at death"}
        elif isinstance(e, dict) and e.get("ongoing") == "Ongoing at death" and str(e.get("grade") or "").strip() != "5":
            e = {**e, "ongoing": "Ongoing"}
        out.append(e)
    return out


def _ae_day(v):
    """YYYY-MM-DD -> date; None for a date that is not a real 20xx date
    ("2-10-30" came from typing a two-digit year into the picker)."""
    try:
        d = date.fromisoformat(str(v or "").strip()[:10])
    except ValueError:
        return None
    return d if d.year >= 2000 else None


def _check_ae_dates(rows, before, lim) -> None:
    """AE row dates (PI 2026-11-07, 2026-12-04; safety_dates.py): a real date,
    not before birth, end not before start, neither after the end of stay
    (death / discharge / back-referral / LAMA) nor in the future; an end date
    needs a start date; grade 5 needs a recorded death. New rows and changed
    dates / grades only; rows saved earlier are not blocked."""
    import safety_dates
    safety_dates.refuse(safety_dates.ae_problems(rows, before, lim))


def _clean_ae_events(events) -> list:
    """AE form rows (PI 2026-10-26): drop rows with nothing in them and refuse
    a row that has a grade, date or SAE answer but no event ("NA" alone is not
    an event). 01-B-001 had 11 graded rows with no term."""
    keep, unnamed = [], []
    for i, e in enumerate(events or [], start=1):
        if not isinstance(e, dict):
            continue
        named = fc.answered(e.get("description")) or (
            fc.answered(e.get("definition_no")) and str(e.get("definition_no")).strip().upper() != "NA")
        if named:
            keep.append(e)
        elif any(fc.answered(v) for k, v in e.items() if k != "row_id"):
            unnamed.append(i)
    if unnamed:
        raise HTTPException(
            status_code=422,
            detail=f"Adverse event row{'s' if len(unnamed) > 1 else ''} {', '.join(map(str, unnamed))}: "
                   "enter the event (term) or delete the row.",
        )
    return keep


AE_ROW_KEYS = tuple(k for k in AdverseEventRow.model_fields if k != "row_id")
SAE_ROW_KEYS = tuple(k for k in SAEListRow.model_fields if k != "row_id")


def _merged_rows(db, table: str, enrollment_id: str, base, current, mine, keys, label, what: str):
    """list_merge.merge_rows, or a 409 naming the rows and who saved last."""
    try:
        return merge_rows(base, current, mine, keys, label=label)
    except MergeConflict as e:
        last = (db.query(AuditLog.username, AuditLog.created_at)
                .filter(AuditLog.table_name == table, AuditLog.enrollment_id == enrollment_id,
                        AuditLog.action == "UPDATE")
                .order_by(AuditLog.created_at.desc()).first())
        who = ""
        if last and last.created_at:
            at = last.created_at.replace(tzinfo=timezone.utc).astimezone(CLINICAL_TZ)
            who = f" ({last.username}, {at.strftime('%d %b %H:%M')} IST)"
        raise HTTPException(
            status_code=409,
            detail=(f"Someone else saved this {what} while you had it open{who} and changed the same "
                    f"row{'s' if len(e.rows) > 1 else ''}: {', '.join(e.rows)}. Nothing was saved. "
                    "Reload the page to see their version, then make your change again."),
        )


def _ae_label(r) -> str:
    return " ".join(str(r.get("description") or r.get("definition_no") or "an unnamed row").split())


@app.post("/adverse-events/", response_model=AdverseEventsOut)
@versioned
def create_adverse_events(
    data: AdverseEventsCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    """Upsert AE form by enrollment_id (one record per enrollment)."""
    require_enrollment_access(data.enrollment_id, db, current_user)
    guard_form_save(db, AdverseEvents, data.enrollment_id, row_base, "The AE form", check_version=False, data=data, user=current_user)

    allowed = set(AdverseEvents.__table__.columns.keys()) - {
        "id", "created_at", "updated_at",
    }
    raw = {k: v for k, v in data.model_dump().items() if k in allowed or k in AE_PII_FIELDS}
    raw["events"] = _clean_ae_events(raw.get("events"))

    payload = split_and_store_pii(
        db,
        raw,
        AE_PII_FIELDS,
        enrollment_id=data.enrollment_id,
        site_name=site_for_enrollment(db, data.enrollment_id),
    )
    payload = {k: v for k, v in payload.items() if k in allowed}

    existing = (
        db.query(AdverseEvents)
        .filter(AdverseEvents.enrollment_id == data.enrollment_id)
        .first()
    )
    base = None if data.base_events is None else [r.model_dump() for r in data.base_events]
    payload["events"] = _merged_rows(
        db, "adverse_events", data.enrollment_id, base, existing.events if existing else [],
        payload.get("events"), AE_ROW_KEYS, _ae_label, "AE form")
    payload["events"] = _fill_ae_grades(payload["events"], existing.events if existing else [])
    payload["events"] = _mark_ae_ongoing_at_death(payload["events"])
    import safety_dates
    _check_ae_dates(payload["events"], existing.events if existing else [], safety_dates.limits(db, data.enrollment_id))
    if existing:
        for key, value in payload.items():
            if key == "enrollment_id":
                continue
            setattr(existing, key, value)
        db.commit()
        db.refresh(existing)
        return _ae_out_with_pii(db, existing, current_user)

    record = AdverseEvents(**payload)
    db.add(record)
    db.commit()
    db.refresh(record)
    return _ae_out_with_pii(db, record, current_user)


@app.get("/adverse-events/{enrollment_id}", response_model=Optional[AdverseEventsOut])
def get_adverse_events(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return saved AE form, or null if not filled yet (not an error)."""
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(AdverseEvents)
        .filter(AdverseEvents.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        return None
    return _ae_out_with_pii(db, record, current_user)


@app.put("/adverse-events/{enrollment_id}", response_model=AdverseEventsOut)
@versioned
def update_adverse_events(
    enrollment_id: str,
    data: AdverseEventsCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(enrollment_id, db, current_user)
    guard_form_save(db, AdverseEvents, enrollment_id, row_base, "The AE form", check_version=False, data=data, user=current_user)
    record = (
        db.query(AdverseEvents)
        .filter(AdverseEvents.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Adverse Events form not found ? use POST to create")

    allowed = set(AdverseEvents.__table__.columns.keys()) - {
        "id", "created_at", "updated_at", "enrollment_id",
    }
    raw = {k: v for k, v in data.model_dump().items() if k in allowed or k in AE_PII_FIELDS}
    raw["events"] = _clean_ae_events(raw.get("events"))
    raw["enrollment_id"] = enrollment_id

    payload = split_and_store_pii(
        db,
        raw,
        AE_PII_FIELDS,
        enrollment_id=enrollment_id,
        site_name=site_for_enrollment(db, enrollment_id),
    )
    payload = {k: v for k, v in payload.items() if k in allowed}
    base = None if data.base_events is None else [r.model_dump() for r in data.base_events]
    payload["events"] = _merged_rows(db, "adverse_events", enrollment_id, base, record.events,
                                     payload.get("events"), AE_ROW_KEYS, _ae_label, "AE form")
    payload["events"] = _fill_ae_grades(payload["events"], record.events)
    payload["events"] = _mark_ae_ongoing_at_death(payload["events"])
    import safety_dates
    _check_ae_dates(payload["events"], record.events, safety_dates.limits(db, enrollment_id))
    for key, value in payload.items():
        setattr(record, key, value)

    db.commit()
    db.refresh(record)
    return _ae_out_with_pii(db, record, current_user)


def _ae_out_with_pii(db: Session, record: AdverseEvents, current_user: User) -> dict:
    """Reattach mother_name / maternal_uid from PII store for UI reload."""
    data = AdverseEventsOut.model_validate(stamp(record)).model_dump()
    try:
        from pii_service import can_view_pii_for_site
        site = site_for_enrollment(db, record.enrollment_id)
        if can_view_pii_for_site(current_user, site):
            pii = (
                db.query(ParticipantPII)
                .filter(ParticipantPII.enrollment_id == record.enrollment_id)
                .first()
            )
            if pii:
                if not data.get("mother_name"):
                    name = f"{pii.mother_first_name or ''} {pii.mother_surname or ''}".strip()
                    if name:
                        data["mother_name"] = name
                if not data.get("maternal_uid") and pii.maternal_uid:
                    data["maternal_uid"] = pii.maternal_uid
    except Exception:
        pass
    return data


@app.get("/adverse-events/candidates/{enrollment_id}")
def get_adverse_event_candidates(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """AE-candidate detection for the AE/SAE auto-fill project. Returns
    candidate rows shaped to drop straight into AdverseEventsForm's
    `events` list; the frontend only ever offers these as suggestions to
    add — nothing here writes to the AE form directly. AE terms with no
    detector yet simply don't appear (silently, not as an error) — this
    list grows domain by domain, same as the Form H auto-fill project.

    Sources so far:
      - Domain 1: the Metab/Renal/Vasc/Eye daily helper log — 8 terms with
        hard numeric / clinician-staged thresholds (Metabolic, Electrolyte,
        Thermoregulation, Renal/AKI).
      - Domain 2: Form H (NeonatalMorbidities) — IVH, PVL, NEC, BPD, ROP,
        PDA, using the stage/grade a clinician already adjudicated there.
      - Domain 3: infection episodes — culture-positive sepsis,
        culture-negative sepsis, meningitis. Form H's dynamic `infections`
        array is primary; the Infect/GI/Hema day-log trigger windows are
        the fallback when Form H has no infection episodes.
      - Domain 4: haematologic / bilirubin — hyperbilirubinemia, anemia,
        thrombocytopenia. Graded off the recorded treatment; Form H's
        Haematology section is primary, the Infect/GI/Hema day-log
        treatment booleans are the fallback.

      - Domain 5: neuro seizures — Neonatal Convulsion vs Neonatal
        Epileptic Seizure. Form H only (no day-log fallback), same
        regulatory-weight policy as Domain 2. Always detect-only.
      - Domain 6: shock (+ a weak-signal coagulopathy flag off FFP/cryo
        given). Form H primary, RespCVNeuroDayLog fallback. Detect-only.
      - Domain 7: respiratory & misc bundle — pneumothorax, pulmonary
        hemorrhage, PPHN, apnea, feeding intolerance, cholestasis,
        extravasation injury, ventriculomegaly/hydrocephalus. Form H
        primary (day-log fallback per term; extravasation injury is
        day-log only, no Form H field exists for it). Detect-only.

    Domains 5-7 (added 2026-09) are ALL detect-only by PI decision
    2026-09-17 — unlike domains 1-4, none of these are auto-graded even
    where the app has some numeric/staged data, because the document's
    grade tiers for every one of these terms hinge on a criterion this
    app cannot independently verify (multi-day recurrence windows,
    catecholamine-resistance duration, radiological/oxygenation-index
    detail). See ae_reference.py's own domain-5-7 comment block.

    Also returns `pending_cranial_usg_findings` — advisory only, never a
    candidate: a severe Form F (Cranial USG) finding (Grade III/IV IVH,
    Grade II+ cPVL) that Form H hasn't caught up with yet (including when
    Form H doesn't exist at all for this baby). See
    detect_pending_cranial_usg_findings's own docstring — this does not
    change Domain 2's Form-H-only policy, it just prompts the clinician to
    go complete/update Form H."""
    require_enrollment_access(enrollment_id, db, current_user)
    return collect_ae_candidates(db, enrollment_id)


@app.post("/adverse-events/candidates/{enrollment_id}")
def match_adverse_event_candidates(
    enrollment_id: str,
    body: dict = Body(default_factory=dict),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The GET above, with each candidate marked `duplicate_of` = the
    1-based row of `body["events"]` (the AE form as it is on screen, saved
    or not) that already records it, else null (PI 2026-10-26: the scan
    re-added hand-typed AEs). Matching: ae_terms.duplicate_of. Read-only."""
    require_enrollment_access(enrollment_id, db, current_user)
    out = collect_ae_candidates(db, enrollment_id)
    rows = body.get("events") if isinstance(body.get("events"), list) else []
    for c in out.get("candidates") or []:
        c["duplicate_of"] = duplicate_of(c, rows)
    return out


@app.get("/adverse-events/suggestions/{enrollment_id}")
def get_ae_suggestions(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Auto-detected AEs whose term is not yet a row in the saved Adverse Events
    table, and the ones marked 'Not an AE' (PI 2026-11-25)."""
    from ae_candidates import dismissed_terms
    from ae_terms import term_of
    require_enrollment_access(enrollment_id, db, current_user)
    out = collect_ae_candidates(db, enrollment_id)
    ae = db.query(AdverseEvents).filter(AdverseEvents.enrollment_id == enrollment_id).first()
    on_form = {term_of(e) for e in ((ae.events if ae else None) or []) if isinstance(e, dict)}
    pending, seen = [], set()
    for c in out.get("candidates") or []:
        t = term_of(c)
        if not t or t in on_form or t in seen:
            continue
        seen.add(t)
        pending.append({"term": t, "description": c.get("description"), "grade": c.get("grade"),
                        "evidence": c.get("evidence")})
    gone = dismissed_terms(db, enrollment_id)
    return {"pending": pending,
            "dismissed": [{"term": d.term, "description": d.description, "reason": d.reason,
                           "by": d.dismissed_by, "at": d.created_at.isoformat() if d.created_at else None}
                          for d in gone.values()]}


@app.post("/adverse-events/suggestions/{enrollment_id}/dismiss")
def dismiss_ae_suggestion(
    enrollment_id: str,
    data: dict = Body(...),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Mark a suggestion 'Not an AE' ({term, description, reason}) or undo it
    ({term, undo: true}). Site PI, Site Scientist, Global PI."""
    from models import AEDismissal
    require_enrollment_access(enrollment_id, db, current_user)
    role = (current_user.role or "").lower()
    if not (is_superadmin(current_user) or role in ("site_pi", "site_scientist") or is_oversight(current_user)):
        raise HTTPException(status_code=403, detail=("The Site PI, a Site Scientist, the Project Scientist "
                                                     "or the Global PI decides that a suggestion is not an AE."))
    term = (data.get("term") or "").strip()
    if not term:
        raise HTTPException(status_code=422, detail="term is required")
    row = db.query(AEDismissal).filter(AEDismissal.enrollment_id == enrollment_id, AEDismissal.term == term).first()
    if data.get("undo"):
        if row is not None:
            db.delete(row)
            db.commit()
        return {"ok": True}
    reason = (data.get("reason") or "").strip()
    if len(reason) < 5:
        raise HTTPException(status_code=422, detail="Give the reason it is not an AE.")
    if row is None:
        row = AEDismissal(enrollment_id=enrollment_id, term=term)
        db.add(row)
    row.description = (data.get("description") or "")[:200] or None
    row.reason = reason[:1000]
    row.dismissed_by = (current_user.full_name or current_user.username or "").strip() or current_user.username
    db.commit()
    return {"ok": True}


@app.post("/sae-list/", response_model=SAEListOut)
@versioned
def create_sae_list(
    data: SAEListCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    """Upsert SAE listing by enrollment_id (one record per enrollment)."""
    require_enrollment_access(data.enrollment_id, db, current_user)
    guard_form_save(db, SAEList, data.enrollment_id, row_base, "The SAE list", check_version=False, data=data, user=current_user)

    allowed = set(SAEList.__table__.columns.keys()) - {
        "id", "created_at", "updated_at",
    }
    payload = {k: v for k, v in data.model_dump().items() if k in allowed}
    if payload.get("rows") is None:
        payload["rows"] = []

    existing = (
        db.query(SAEList)
        .filter(SAEList.enrollment_id == data.enrollment_id)
        .first()
    )
    base = None if data.base_rows is None else [r.model_dump() for r in data.base_rows]
    payload["rows"] = _merged_rows(db, "sae_list", data.enrollment_id, base, existing.rows if existing else [],
                                   payload["rows"], SAE_ROW_KEYS, lambda r: (r.get("sae") or "a row"), "SAE list")
    import sae_rules
    import safety_dates
    payload["rows"] = sae_rules.filled_rows(payload["rows"])   # a blank row is not an SAE
    safety_dates.refuse(safety_dates.sae_list_problems(
        payload["rows"], existing.rows if existing else [], safety_dates.limits(db, data.enrollment_id)))
    if existing:
        for key, value in payload.items():
            if key == "enrollment_id":
                continue
            setattr(existing, key, value)
        db.commit()
        db.refresh(existing)
        return existing

    record = SAEList(**payload)
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


def _sae_listing_row_filled(row) -> bool:
    if not isinstance(row, dict):
        return False
    return any(
        str(row.get(k) or "").strip()
        for k in (
            "sae",
            "definition_no",
            "start_date",
            "notification_24h",
            "end_date",
            "notify_initial",
            "notify_10d",
            "notify_resolution",
        )
    )


@app.get("/sae-list/summary")
def sae_list_summary(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Count SAE Listing form rows (not Form Y reports) for View Entries."""
    q = db.query(SAEList)
    if not is_global(current_user):
        site = (current_user.site_name or "").strip()
        if not site:
            return {"total": 0, "items": []}
        site_eids = list(enrollments_by_screening(db, (
            db.query(Screening)
            .filter(Screening.site_name == site, Screening.is_deleted.isnot(True))
            .all()
        )))
        q = q.filter(SAEList.enrollment_id.in_(site_eids))
    records = q.all()
    by_eid = {}
    for rec in records:
        s = screening_for_enrollment(db, rec.enrollment_id)   # twin 2 too (babies.py)
        if s is not None and not s.is_deleted:
            by_eid[rec.enrollment_id] = s
    items = []
    for rec in records:
        rows = rec.rows if isinstance(rec.rows, list) else []
        scr = by_eid.get(rec.enrollment_id)
        for r in rows:
            if not _sae_listing_row_filled(r):
                continue
            items.append({
                "enrollment_id": rec.enrollment_id,
                "screening_id": scr.screening_id if scr else None,
                "site_name": scr.site_name if scr else None,
                "sae": (r.get("sae") or "").strip(),
                "definition_no": (r.get("definition_no") or "").strip(),
                "start_date": (r.get("start_date") or "").strip(),
                "end_date": (r.get("end_date") or "").strip(),
                "notification_24h": (r.get("notification_24h") or "").strip(),
                "notify_initial": (r.get("notify_initial") or "").strip(),
                "notify_10d": (r.get("notify_10d") or "").strip(),
                "notify_resolution": (r.get("notify_resolution") or "").strip(),
            })
    return {"total": len(items), "items": items}


@app.get("/sae-list/{enrollment_id}", response_model=Optional[SAEListOut])
@versioned
def get_sae_list(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Return saved SAE list, or null if not filled yet."""
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(SAEList)
        .filter(SAEList.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        return None
    return record


@app.put("/sae-list/{enrollment_id}", response_model=SAEListOut)
@versioned
def update_sae_list(
    enrollment_id: str,
    data: SAEListCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(enrollment_id, db, current_user)
    guard_form_save(db, SAEList, enrollment_id, row_base, "The SAE list", check_version=False, data=data, user=current_user)
    record = (
        db.query(SAEList)
        .filter(SAEList.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="SAE list not found ? use POST to create")

    allowed = set(SAEList.__table__.columns.keys()) - {
        "id", "created_at", "updated_at", "enrollment_id",
    }
    payload = {k: v for k, v in data.model_dump().items() if k in allowed}
    if payload.get("rows") is None:
        payload["rows"] = []
    base = None if data.base_rows is None else [r.model_dump() for r in data.base_rows]
    payload["rows"] = _merged_rows(db, "sae_list", enrollment_id, base, record.rows, payload["rows"],
                                   SAE_ROW_KEYS, lambda r: (r.get("sae") or "a row"), "SAE list")
    import safety_dates
    safety_dates.refuse(safety_dates.sae_list_problems(
        payload["rows"], record.rows, safety_dates.limits(db, enrollment_id)))
    for key, value in payload.items():
        setattr(record, key, value)

    db.commit()
    db.refresh(record)
    return record

# ============================================================================
# RESPIRATORY LOG ENDPOINTS
# ============================================================================

@app.post("/respiratory-log")
def save_log(
    data: RespiratoryLogCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    log = RespiratoryLog(
        enrollment_id=data.enrollment_id,
        date=data.date,
        support_mode=data.support_mode.upper().replace(" ", "_")
    )

    db.add(log)
    db.commit()

    return {"message": "Saved"}

@app.get("/respiratory-log/{enrollment_id}")
def get_logs(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    logs = db.query(RespiratoryLog).filter(
        RespiratoryLog.enrollment_id == enrollment_id
    ).all()

    return logs

@app.post("/respiratory-log-bulk")
def save_logs(
    data: RespiratoryLogBulkCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    enrollment_id = data.enrollment_id
    require_enrollment_access(enrollment_id, db, current_user)

    try:
        with db.begin():
            db.query(RespiratoryLog).filter(
                RespiratoryLog.enrollment_id == enrollment_id
            ).delete(synchronize_session=False)

            for log in data.logs:
                db.add(
                    RespiratoryLog(
                        enrollment_id=enrollment_id,
                        date=log["date"],
                        support_mode=log["support_mode"]
                        .upper()
                        .replace(" ", "_"),
                    )
                )
    except Exception as e:
        raise HTTPException(status_code=400, detail=f"Error replacing logs: {str(e)}")

    return {"message": "Replaced successfully"}

@app.get("/respiratory-summary/{enrollment_id}")
def get_summary(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    logs = db.query(RespiratoryLog).filter(
        RespiratoryLog.enrollment_id == enrollment_id
    ).all()

    cpap_days = sum(1 for l in logs if l.support_mode == "CPAP")
    nippv_days = sum(1 for l in logs if l.support_mode == "NIPPV")
    hfnc_days = sum(1 for l in logs if l.support_mode == "HFNC")
    imv_days = sum(1 for l in logs if l.support_mode in ["IMV", "SIMV", "HFOV"])
    nasal_days = sum(1 for l in logs if l.support_mode in ["NASAL_CANNULA", "NC"])
    extubation_failure_episodes = sum(1 for l in logs if l.support_mode == "EXTUBATION_FAILURE")
    
    extubation_failure = "Yes" if extubation_failure_episodes > 0 else "No"
    
    steroid = db.query(SteroidData).filter(
        SteroidData.enrollment_id == enrollment_id
    ).first()
    
    steroid_age_days = steroid.steroid_age_days if steroid else None
    pulmonary_hemorrhage = steroid.pulmonary_hemorrhage if steroid else None
    pulmonary_hypertension = steroid.pulmonary_hypertension if steroid else None
    pneumothorax = steroid.pneumothorax if steroid else None
    chest_drain = steroid.chest_drain if steroid else None
    
    return {
        "cpap": "Yes" if cpap_days else "No",
        "cpap_days": cpap_days,
        "nippv": "Yes" if nippv_days else "No",
        "nippv_days": nippv_days,
        "imv": "Yes" if imv_days else "No",
        "imv_days": imv_days,
        "hfnc": "Yes" if hfnc_days else "No",
        "hfnc_days": hfnc_days,
        "nasal_cannula": "Yes" if nasal_days else "No",
        "nasal_cannula_days": nasal_days,
        "steroid_age_days": steroid_age_days,
        "pulmonary_hemorrhage": pulmonary_hemorrhage,
        "pulmonary_hypertension": pulmonary_hypertension,
        "pneumothorax": pneumothorax,
        "chest_drain": chest_drain,
        "extubation_failure": extubation_failure,
        "extubation_failure_episodes": extubation_failure_episodes,
    }

# ============================================================================
# STEROID DATA ENDPOINTS
# ============================================================================

@app.post("/steroid-data")
def save_steroid(
    data: SteroidDataCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    enrollment_id = data.enrollment_id
    require_enrollment_access(enrollment_id, db, current_user)
    steroid_age_days = data.steroid_age_days
    pulmonary_hemorrhage = data.pulmonary_hemorrhage
    pulmonary_hypertension = data.pulmonary_hypertension
    pneumothorax = data.pneumothorax
    chest_drain = data.chest_drain

    existing = db.query(SteroidData).filter(
        SteroidData.enrollment_id == enrollment_id
    ).first()

    if existing:
        existing.steroid_age_days = steroid_age_days
        existing.pulmonary_hemorrhage = pulmonary_hemorrhage
        existing.pulmonary_hypertension = pulmonary_hypertension
        existing.pneumothorax = pneumothorax
        existing.chest_drain = chest_drain
    else:
        new = SteroidData(
            enrollment_id=enrollment_id,
            steroid_age_days=steroid_age_days,
            pulmonary_hemorrhage=pulmonary_hemorrhage,
            pulmonary_hypertension=pulmonary_hypertension,
            pneumothorax=pneumothorax,
            chest_drain=chest_drain
        )
        db.add(new)

    db.commit()

    return {"message": "Steroid saved"}

# ============================================================================
# ENROLLMENT STATUS ENDPOINT
# ============================================================================

def _downstream_completion(db, enrollment_id, birth, nicu):
    """Green-tick state for Forms F-L, AE, SAE list, Form Y and Helpers 2-5,
    from the saved records (rules in form_completion.py, same as the pages'
    utils/formCompletion.js), so ticks survive a reload / switching babies."""
    def one(model, order=None):
        q = db.query(model).filter(model.enrollment_id == enrollment_id)
        if order is not None:
            q = q.order_by(order)
        return q.first()

    dob = birth.date_of_birth if birth else None
    form_h = one(NeonatalMorbidities, NeonatalMorbidities.id.desc())
    inf_logs = (
        db.query(InfectGIHemaDayLog)
        .filter(InfectGIHemaDayLog.enrollment_id == enrollment_id)
        .order_by(InfectGIHemaDayLog.nicu_day)
        .all()
    )
    signatures = [w["signature"] for w in _compute_infection_windows(inf_logs, nicu)] if inf_logs else []
    rop = one(ROPScreening, ROPScreening.id.desc())
    out = {
        "form_f_complete": fc.form_f_complete(one(CranialUSGRecord)),
        "form_g_complete": fc.form_g_complete(rop, compute_rop_review_alerts(rop.screenings) if rop else []),
        "form_h_complete": fc.form_h_complete(form_h, signatures),
        "form_i_complete": fc.form_i_complete(one(StudyOutcomes, StudyOutcomes.id.desc())),
        "form_j_complete": fc.form_j_complete(
            db.query(ExternalHospitalAssessment).filter(ExternalHospitalAssessment.enrollment_id == enrollment_id).all()),
        "form_k_complete": fc.form_k_complete(one(MRIBrainAssessment)),
        "form_l_complete": fc.form_l_complete(one(BlenderStudySummary)),
        "adverse_events_complete": fc.adverse_events_complete(one(AdverseEvents)),
        "sae_list_complete": fc.sae_list_complete(one(SAEList)),
        # Form Y ticks on any saved SAE report (the page's current rule).
        "form_y_sae_complete": db.query(SAEReport.id).filter(SAEReport.enrollment_id == enrollment_id).first() is not None,
    }

    # Helpers: every NICU day up to yesterday at 100%, stopping at discharge.
    sheet1 = first_sheet_for(birth)   # Helper days count from the first flow sheet (PI 2026-11-30)
    today = fc.nicu_day_today(sheet1, clinical_now())
    discharge_day = (form_h.discharge_date - sheet1).days + 1 if (form_h and form_h.discharge_date and sheet1) else None
    last = fc.helper_last_required_day(today, discharge_day)

    def scorer(model, pct_fn, overlay=None):
        rows = {r.nicu_day: r for r in db.query(model).filter(model.enrollment_id == enrollment_id).all()}

        def pct(day):
            r = rows.get(day)
            if r is None:
                return None
            # A day already at 100% on the saved helper row does not need a
            # DMS overlay. Overlaying every complete day re-queried the same
            # monitoring sheet many times and delayed View Entries → form.
            raw = pct_fn(r)
            if raw is not None and raw >= 100:
                return raw
            if overlay and dob:
                cal = calendar_date_for_nicu_day_from_birth(dob, day, birth.time_of_birth if birth else None)
                if cal:
                    overlay(db, enrollment_id, r, cal)
            return pct_fn(r)
        return rows, pct

    mml_rows = (
        db.query(MinimalMonitoringDayLog)
        .filter(MinimalMonitoringDayLog.enrollment_id == enrollment_id)
        .all()
    )
    db.info["portal_mml_cache"] = {
        str(r.record_date)[:10]: r for r in mml_rows if r.record_date
    }
    try:
        with db.no_autoflush:
            _, h2_pct = scorer(RespCVNeuroDayLog, _compute_completion_pct, _overlay_resp_cv_from_mml)
            out["vs6_1_complete"] = fc.helper_log_complete(h2_pct, last)
            _, h4_pct = scorer(InfectGIHemaDayLog, _infect_completion_pct)
            out["infect_gi_hema_complete"] = fc.helper_log_complete(h4_pct, last)
            _, h5_pct = scorer(MetabRenalVascEyeDayLog, _metab_completion_pct, _overlay_helper5_from_mml)
            out["metab_renal_vasc_eye_complete"] = fc.helper_log_complete(h5_pct, last)

            # FiO2 AUC: Helper 1 (DMS) supplemental oxygen per sheet day.
            # No discharge cut-off here, same as the FiO2 page (left as is, PI 2026-09-29).
            fio2_last = fc.helper_last_required_day(today, None, max_day=7)
            supp_o2 = {
                item["nicu_day"]: item["supp_o2"]
                for item in _helper1_oxygen_days(db, enrollment_id)["days"]
                if fio2_last and item["nicu_day"] <= fio2_last
            }
            fio2 = one(FiO2AUC, FiO2AUC.created_at.desc())
            out["fio2_auc_complete"] = fc.fio2_auc_complete(fio2.fio2_logs if fio2 else [], supp_o2, fio2_last)
    finally:
        db.info.pop("portal_mml_cache", None)
    return out


@app.get("/enrollment-status/{enrollment_id}")
def get_enrollment_status(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    screening = screening_for_enrollment(db, enrollment_id)

    if not screening:
        raise HTTPException(status_code=404, detail="Enrollment not found")

    birth = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )
    # Row existence alone is not "complete" — the 10s background autosave can
    # silently persist an in-progress draft (e.g. once baby_uid is typed)
    # before the user ever clicks Save. explicitly_saved is set only by the
    # explicit Save button; legacy rows saved before that flag existed still
    # count if they carry real clinical data, not just identifiers autosave
    # writes early. Mirrors the form_e fix below.
    form_b = bool(
        birth
        and (
            birth.explicitly_saved is True
            or (
                birth.gestation_weeks is not None
                or birth.birth_weight is not None
                or (birth.delivery_mode not in (None, ""))
                or birth.required_resuscitation is not None
            )
        )
    )
    # PPV / resuscitation not required -> stop after Forms A–C (PI 2026-10-16)
    no_ppv = form_b and birth.required_resuscitation is False
    # GA ≥32 at randomisation: consented but not trial follow-up — B/C not required
    ga_ge_32 = bool(form_b and birth and ga_ge_32_excluded(birth))
    # Resuscitation failure (Form B Q43) -> Forms C, H12, I only (PI 2026-11-28)
    resus_failure = bool(form_b and birth and birth.resus_failure is True)

    maternal = (
        db.query(MaternalDetails)
        .filter(MaternalDetails.enrollment_id == enrollment_id)
        .first()
    )
    # Row existence alone is not "complete" — empty autosave shells must not
    # green-tick Form C in the sidebar.
    form_c = bool(
        maternal
        and (
            maternal.mother_age is not None
            or (maternal.gravida not in (None, ""))
            or (maternal.booked not in (None, ""))
            or (maternal.address not in (None, ""))
            or (maternal.antenatal_steroids not in (None, ""))
        )
    )

    postnatal = (
        db.query(PostnatalDay1)
        .filter(PostnatalDay1.enrollment_id == enrollment_id)
        .first()
    )
    form_d = bool(
        postnatal
        and (
            postnatal.ga_method not in (None, "")
            or postnatal.baby_name not in (None, "")
            or postnatal.plastic_wrap is not None
            or postnatal.surfactant_required is not None
        )
    )

    nicu = (
        db.query(NICUAdmission)
        .filter(NICUAdmission.enrollment_id == enrollment_id)
        .first()
    )
    # Opening Form E copies baby_uid / baby_name from Form B, then autosave
    # (or a helper Day-1 date stub) writes a nicu_admission row. Those must
    # not green-tick the sidebar. finalized is set only by the explicit Save
    # button. Legacy rows saved before that flag existed still count if they
    # have real Form E clinical data — not identification copied from Form B.
    form_e = bool(
        nicu
        and (
            nicu.finalized is True
            or (
                nicu.admission_datetime is not None
                and (
                    nicu.temp_dr is not None
                    or nicu.temp_skin is not None
                    or nicu.temp_axillary is not None
                    or (nicu.nicu_mode_resp not in (None, ""))
                    or (nicu.completed_by not in (None, ""))
                )
            )
        )
    )

    if not form_b:
        next_form = "form-b"
    elif ga_ge_32:
        next_form = "completed"
    elif no_ppv:
        if not form_c:
            next_form = "form-c"
        else:
            next_form = "completed"
    elif resus_failure:
        if not form_c:
            next_form = "form-c"
        else:
            next_form = "form-h12"
    elif not form_c:
        next_form = "form-c"
    elif not form_d:
        next_form = "form-d"
    elif not form_e:
        next_form = "form-e"
    else:
        next_form = "completed"

    # Green tick (strict): the web form sends is_complete on every save =
    # "its own Save validation passes". form_a..form_e above stay as they
    # were — they UNLOCK later forms and drive next_form. NULL is_complete
    # (mobile app / rows saved before this flag) falls back to that rule.
    def _complete(row, legacy):
        flag = getattr(row, "is_complete", None) if row is not None else None
        return bool(legacy) if flag is None else flag is True

    try:
        downstream = _downstream_completion(db, enrollment_id, birth, nicu)
    except Exception:
        # Never let the tick extras break unlocking / next_form.
        logger.exception("downstream completion failed for %s", enrollment_id)
        downstream = {}

    return {
        **downstream,
        "enrollment_id": enrollment_id,
        "screening_status": screening.screening_status,
        "form_a_complete": _complete(screening, True),
        "form_b_complete": _complete(birth, form_b),
        "form_c_complete": _complete(maternal, form_c),
        "form_d_complete": _complete(postnatal, form_d),
        "form_e_complete": _complete(nicu, form_e),
        "form_a": True,
        "form_b": form_b,
        "form_b_started": birth is not None,
        "form_c": form_c,
        "form_c_started": maternal is not None,
        "form_d": form_d,
        "form_d_started": postnatal is not None,
        "form_e": form_e,
        "form_e_started": nicu is not None,
        "no_ppv": no_ppv,
        "ga_ge_32_exclusion": ga_ge_32,
        "resus_failure": resus_failure,
        "randomised_in_error": randomised_in_error.is_in_error(birth),
        "next_form": next_form,
    }
#  - 
# Paste these routes into main.py
# below the existing FiO2 AUC section
#  - 

# ============================================================================
# RESP / CV / NEURO DAILY LOG  -  NEW STRUCTURED ENDPOINTS
# Replaces the old /resp-cv-neuro-log/ blob endpoints
# ============================================================================

def _compute_completion_pct(record) -> int:
    """Completion % for a RespCVNeuroDayLog row (spec items 1-37).

    Mirrors RespCVNeuroLog.jsx's own progress calculation item for item —
    the page's number is what nurses see and what gates "Lock Day", so the
    day badge / summary / sidebar tick must agree with it exactly. (Before
    2026-09-26 these drifted: resp total declared 22 while 23 items could be
    counted, #3 ignored "Respiratory support = No", #9/#10 counted half-filled
    ranges, #31-33 were counted even when cranial USG = No, and "A/C" wasn't a
    pressure mode — e.g. one test day read 95% on the page, 97% here.)
    """

    def answered(val):
        return val is not None and val != ""

    def value_or_status(value_field, status_field):
        return (
            answered(getattr(record, value_field, None))
            or answered(getattr(record, status_field, None))
        )

    def range_complete(field):
        # Stored as "low-high" or "Not Done" (combineRangeField); a range with
        # only one end filled is "12-" / "-40" and is NOT answered on the page.
        v = getattr(record, field, None)
        if not answered(v):
            return False
        if str(v).strip().lower() == "not done":
            return True
        low, _, high = str(v).partition("-")
        return low.strip() != "" and high.strip() != ""

    #  -  RESPIRATORY (items 1-22 + weight 2.1)  -
    modes = [m.strip() for m in (getattr(record, "support_modes", None) or "").split(",") if m.strip()]
    pressure_modes = {"NIPPV", "SIMV", "A/C", "AC", "PSV", "HFOV"}   # = mapCpapMode.js
    has_pressure = any(m in pressure_modes for m in modes)
    has_cpap = "CPAP" in modes
    if has_pressure and has_cpap:
        map_cpap_mode = "BOTH"
    elif has_pressure:
        map_cpap_mode = "MAP"
    elif has_cpap:
        map_cpap_mode = "CPAP"
    elif any(m in {"NC", "HFNC"} for m in modes):
        map_cpap_mode = "NA"
    else:
        map_cpap_mode = None
    dual = map_cpap_mode == "BOTH"
    resp_no = getattr(record, "respiratory_support", None) is False
    extub_yes = getattr(record, "extub_attempted", None) is True

    resp_event_fields = [   # items 11, 12, 16, 18-22
        "surfactant", "caffeine", "extub_attempted", "pulm_hemorrhage",
        "pneumothorax", "chest_drain", "pphn", "postnatal_steroids",
    ]
    # 2.1 Weight retired 2026-09-29 (PI): recorded in the DMS (5.7.A) now,
    # not counted here - must match RespCVNeuroLog.jsx's respTotal.
    resp_total = 22 + (1 if dual else 0)
    resp_done = min(resp_total, (
        (1 if answered(getattr(record, "respiratory_support", None)) else 0)            # 1
        + (1 if answered(getattr(record, "endotracheal_intubation", None)) else 0)        # 2
        + (1 if (resp_no or modes) else 0)                                                 # 3
        + (1 if (resp_no or map_cpap_mode == "NA" or value_or_status("map_cpap", "map_cpap_status")) else 0)  # 4
        + (1 if (dual and value_or_status("map_cpap_secondary", "map_cpap_secondary_status")) else 0)          # 4b
        + (1 if (resp_no or value_or_status("max_fio2", "max_fio2_status")) else 0)       # 5
        + (1 if (resp_no or value_or_status("max_flow", "max_flow_status")) else 0)       # 6
        + (1 if (resp_no or answered(getattr(record, "supp_o2", None))) else 0)           # 7
        + (1 if answered(getattr(record, "lowest_ph", None)) else 0)                      # 8
        + (1 if range_complete("pao2_range") else 0)                                       # 9
        + (1 if range_complete("paco2_range") else 0)                                      # 10
        + (1 if answered(getattr(record, "apnea_count", None)) else 0)                    # 13
        + (1 if answered(getattr(record, "desaturation_count", None)) else 0)             # 14
        + (1 if answered(getattr(record, "severe_desaturation_count", None)) else 0)      # 15
        + (1 if (not extub_yes or answered(getattr(record, "extub_failure", None))) else 0)  # 17
        + sum(1 for f in resp_event_fields if answered(getattr(record, f, None)))
    ))

    #  -  CARDIOVASCULAR (items 23-29)  -
    cv_keys = ["pda_suspected", "echo_done", "hs_pda", "shock", "vasoactive_support", "fluid_bolus_given"]
    vasoactive_visible = getattr(record, "vasoactive_support", None) is True
    cv_total = len(cv_keys) + (1 if vasoactive_visible else 0)
    cv_done = min(cv_total, (
        sum(1 for f in cv_keys if answered(getattr(record, f, None)))
        + (1 if vasoactive_visible and answered(getattr(record, "vasoactive_drugs", None)) else 0)  # 28
    ))

    #  -  NEUROLOGICAL (items 30-37): #31-33 only asked when cranial USG = Yes  -
    neuro_base = ["cranial_usg", "clinical_seizures", "eeg_seizures", "aeds_given", "non_ivh_ich"]
    usg_yes = getattr(record, "cranial_usg", None) is True
    neuro_gated = ["ivh", "cpvl_confirmed", "ventriculomegaly"] if usg_yes else []
    neuro_total = len(neuro_base) + len(neuro_gated)
    neuro_done = min(neuro_total, sum(
        1 for f in neuro_base + neuro_gated if answered(getattr(record, f, None))
    ))

    total_fields = resp_total + cv_total + neuro_total
    total_done = resp_done + cv_done + neuro_done
    return min(100, round((total_done / total_fields) * 100)) if total_fields else 0


#  -  GET single day  - 


#  -  GET summary (all days for timeline status indicators)  - 
#  -  GET records (cross-patient list ? Helper Form Records page)  - 
def _helper_records_page(
    request, db, current_user, *, model, pct_fn, overlay_fn, audit_path,
    date_filter, status, site, search, page, per_page,
):
    """Cross-patient day-log list for the Helper Form Records page, shared by
    Helpers 2/4/5 (Helpers 4/5 had no /records route at all until
    2026-09-26 — their tabs 404'd). 'Today' is derived from date_of_birth +
    (nicu_day - 1), matching the calendar date the form computes for each NICU
    day. completion_pct is scored exactly as the form scores it: the same
    read-time DMS overlay the day GET applies (Helpers 2/5), in memory only,
    never written back — and only for the rows on the requested page, since
    the overlay costs several queries per row and sorting doesn't use it."""
    per_page = min(max(per_page, 1), 100)
    page = max(page, 1)

    screening_query = db.query(Screening).filter(Screening.is_deleted.isnot(True))
    if not is_global(current_user):
        screening_query = screening_query.filter(Screening.site_name == current_user.site_name)
    elif site:
        screening_query = screening_query.filter(Screening.site_name == site)

    accessible = enrollments_by_screening(db, screening_query.all())   # every baby (babies.py)
    if not accessible:
        return HelperFormRecordsPage(total=0, page=page, per_page=per_page, records=[])

    logs = (
        db.query(model)
        .filter(model.enrollment_id.in_(accessible.keys()))
        .all()
    )

    dob_map = {   # first flow sheet per baby (PI 2026-11-30)
        r.enrollment_id: first_sheet_date(r.date_of_birth, r.time_of_birth)
        for r in db.query(BirthResuscitation.enrollment_id, BirthResuscitation.date_of_birth,
                          BirthResuscitation.time_of_birth)
        .filter(BirthResuscitation.enrollment_id.in_(accessible.keys()))
        .all()
    }

    pii_map = {}
    for p in db.query(ParticipantPII).filter(ParticipantPII.enrollment_id.in_(accessible.keys())).all():
        screening = accessible.get(p.enrollment_id)
        site_name = screening.site_name if screening else None
        if can_view_pii_for_site(current_user, site_name):
            name = " ".join(filter(None, [p.mother_first_name, p.mother_surname])).strip()
            pii_map[p.enrollment_id] = name or None

    today = clinical_today()
    if date_filter == "today":
        date_range = (today, today)
    elif date_filter == "yesterday":
        y = today - timedelta(days=1)
        date_range = (y, y)
    elif date_filter == "last7":
        date_range = (today - timedelta(days=6), today)
    else:
        date_range = None

    status_pending = {"empty", "draft", "complete", "late"}
    search_lower = search.strip().lower()

    matched = []   # (log, row fields) — pct filled in after pagination
    for log in logs:
        screening = accessible.get(log.enrollment_id)
        dob = dob_map.get(log.enrollment_id)
        calendar_date = (dob + timedelta(days=log.nicu_day - 1)) if dob else None

        if date_range and (calendar_date is None or not (date_range[0] <= calendar_date <= date_range[1])):
            continue

        log_status = log.submission_status or "empty"
        if status == "pending" and log_status not in status_pending:
            continue
        if status == "completed" and log_status != "submitted":
            continue
        if status not in ("all", "pending", "completed") and log_status != status:
            continue

        mother_name = pii_map.get(log.enrollment_id)

        if search_lower:
            haystack = " ".join(filter(None, [
                log.enrollment_id,
                screening.screening_id if screening else None,
                mother_name,
            ])).lower()
            if search_lower not in haystack:
                continue

        matched.append((log, dict(
            enrollment_id=log.enrollment_id,
            screening_id=screening.screening_id if screening else None,
            site_name=screening.site_name if screening else None,
            nicu_day=log.nicu_day,
            calendar_date=calendar_date,
            mother_name=mother_name,
            submission_status=log_status,
            saved_at=log.saved_at,
            saved_by=log.saved_by,
            submitted_at=log.submitted_at,
            submitted_by=log.submitted_by,
            created_at=log.created_at,
            updated_at=log.updated_at,
        )))

    matched.sort(key=lambda m: m[1]["updated_at"] or m[1]["created_at"] or datetime.min, reverse=True)

    total = len(matched)
    start = (page - 1) * per_page
    page_rows = []
    with db.no_autoflush:
        for log, fields in matched[start:start + per_page]:
            if overlay_fn is not None:
                cal = calendar_date_for_nicu_day_from_birth(dob_map.get(log.enrollment_id), log.nicu_day)
                if cal:
                    overlay_fn(db, log.enrollment_id, log, cal)
            page_rows.append(HelperFormRecordOut(**fields, completion_pct=pct_fn(log)))

    if total >= 50:
        security_monitor.record_bulk_access(
            current_user.username,
            audit_path,
            total,
            get_real_client_ip(request),
        )

    return HelperFormRecordsPage(total=total, page=page, per_page=per_page, records=page_rows)


def _helper_records_latest_update(db, current_user, model):
    """Most recent updated_at across accessible day logs of one helper, so the
    page can detect new/edited records with a cheap poll."""
    # Form B links every baby (twins too, babies.py) to the mother's Form A
    query = (
        db.query(func.max(model.updated_at))
        .join(BirthResuscitation, BirthResuscitation.enrollment_id == model.enrollment_id)
        .join(Screening, Screening.screening_id == BirthResuscitation.screening_id)
        .filter(Screening.is_deleted.isnot(True))
    )
    if not is_global(current_user):
        query = query.filter(Screening.site_name == current_user.site_name)
    return {"latest_updated_at": query.scalar()}


def _records_route(prefix, model, pct_fn, overlay_fn, label):
    """Registers GET {prefix}/records and {prefix}/records/latest-update.
    Must run BEFORE the helper's /{enrollment_id}/{nicu_day} route is declared
    (FastAPI matches in order; 'records/latest-update' would otherwise be
    parsed as enrollment_id='records', nicu_day='latest-update' -> 422)."""

    @app.get(f"{prefix}/records", response_model=HelperFormRecordsPage, name=f"list_{label}_records")
    def _list(
        request:      Request,
        db:           Session = Depends(get_db),
        current_user: User    = Depends(get_current_user),
        date_filter:  str     = "today",   # today | yesterday | last7 | all
        status:       str     = "all",     # all | pending | completed | empty | draft | complete | submitted | late
        site:         str | None = None,
        search:       str     = "",
        page:         int     = 1,
        per_page:     int     = 25,
    ):
        return _helper_records_page(
            request, db, current_user, model=model, pct_fn=pct_fn, overlay_fn=overlay_fn,
            audit_path=f"{prefix}/records", date_filter=date_filter, status=status,
            site=site, search=search, page=page, per_page=per_page,
        )

    @app.get(f"{prefix}/records/latest-update", name=f"{label}_records_latest_update")
    def _latest(
        db:           Session = Depends(get_db),
        current_user: User    = Depends(get_current_user),
    ):
        return _helper_records_latest_update(db, current_user, model)


# Helper Form 2 (Resp/CV/Neuro) — overlay/pct functions are defined further
# down; they are only looked up when a request runs.
_records_route("/resp-cv-neuro", RespCVNeuroDayLog,
               lambda r: _compute_completion_pct(r),
               lambda db, eid, rec, cal: _overlay_resp_cv_from_mml(db, eid, rec, cal),
               "resp_cv_neuro")


@app.get("/resp-cv-neuro/{enrollment_id}/summary")
def get_resp_cv_neuro_summary(
    enrollment_id: str,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    records = (
        db.query(RespCVNeuroDayLog)
        .filter(RespCVNeuroDayLog.enrollment_id == enrollment_id)
        .order_by(RespCVNeuroDayLog.nicu_day)
        .all()
    )
    # Score each day on what the page shows: the day GET overlays DMS values
    # at read time, so the summary must too or the badge/tick % drifts from
    # the page % (live example 2026-09-26: page 95%, summary 97%). In-memory
    # only; no_autoflush so the overlaid values are never written back.
    birth = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )
    dob = birth.date_of_birth if birth else None
    pct_by_day = {}
    with db.no_autoflush:
        for r in records:
            cal = calendar_date_for_nicu_day_from_birth(dob, r.nicu_day, birth.time_of_birth if birth else None)
            if cal:
                _overlay_resp_cv_from_mml(db, enrollment_id, r, cal)
            pct_by_day[r.nicu_day] = _compute_completion_pct(r)
    return [
        {
            "nicu_day":          r.nicu_day,
            "submission_status": r.submission_status or "empty",
            "completion_pct":    pct_by_day[r.nicu_day],
            "saved_at":          r.saved_at,
            "submitted_at":      r.submitted_at,
            "surfactant":        r.surfactant,
            "supp_o2":           r.supp_o2,
        }
        for r in records
    ]

# DMS's 5.1.C pills ("Epinephrine"/"Norepinephrine") and Helper 2's own
# vasoactive_drugs pills ("Adrenaline"/"Noradrenaline") independently picked
# different terms for the same two drugs. Without translating on the way in,
# a DMS-sourced value would fail Helper 2's own pill "on" check
# (vasoactiveDrugs.includes(drug), RespCVNeuroLog.jsx) and Form H's
# inotrope_adr/inotrope_nadr detection (both do exact-string matches against
# "Adrenaline"/"Noradrenaline") -- silently missing a real shock/AE signal.
VASOACTIVE_DRUG_NAME_ALIASES = {
    "Epinephrine": "Adrenaline",
    "Norepinephrine": "Noradrenaline",
}

def _overlay_resp_cv_from_mml(db, enrollment_id, record, cal):
    """Read-time DMS overlay for a Helper 2 day (in-memory only, never
    committed). Shared by the day GET and /summary so the summary's
    completion % is computed on exactly what the page shows."""
    overlay_resp_cv_day_from_autofill(
        record,
        _mml_helper1_resp_autofill(db, enrollment_id, cal),
    )
    overlay_resp_cv_episodes_from_mml(
        record,
        _mml_helper1_resp_c_autofill(db, enrollment_id, cal),
    )
    overlay_resp_cv_blood_gas_from_mml(
        record,
        _mml_helper1_resp_b_autofill(db, enrollment_id, cal),
    )
    overlay_boolean_presence_from_mml(
        record,
        _mml_helper1_list_field_autofill(
            db, enrollment_id, cal, "cv_c", "vasoactive_drugs",
            value_map=VASOACTIVE_DRUG_NAME_ALIASES,
        ),
        "vasoactive_support",
        "vasoactive_drugs",
    )
    overlay_boolean_presence_from_mml(
        record,
        _mml_helper1_list_field_autofill(db, enrollment_id, cal, "cv_d", "pda_agent"),
        "pda_medical_rx",
    )
    overlay_boolean_presence_from_mml(
        record,
        _mml_helper1_list_field_autofill(db, enrollment_id, cal, "resp_d", "postnatal_steroids"),
        "postnatal_steroids",
    )


@app.get("/resp-cv-neuro/{enrollment_id}/{nicu_day}")
def get_resp_cv_neuro_day(
    enrollment_id: str,
    nicu_day:      int,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(RespCVNeuroDayLog)
        .filter(
            RespCVNeuroDayLog.enrollment_id == enrollment_id,
            RespCVNeuroDayLog.nicu_day      == nicu_day,
        )
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="No data for this day")
    birth = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )
    cal = calendar_date_for_nicu_day_from_birth(
        birth.date_of_birth if birth else None,
        birth_time=birth.time_of_birth if birth else None,
        nicu_day=nicu_day,
    )
    if cal:
        _overlay_resp_cv_from_mml(db, enrollment_id, record, cal)
    return record


def _mml_on_and_today(db: Session, enrollment_id: str, calendar_ymd: str):
    """DMS rows for helper calendar day (8am–8am) + today's open scratchpad.

    Includes the next calendar row for overnight (00:00–07:59) readings.
    enrollment-status prefetches every sheet onto db.info['portal_mml_cache'].
    """
    from datetime import date as date_type, timedelta

    today_ymd = _mml_sheet_date()
    on_key = str(calendar_ymd)[:10] if calendar_ymd else None
    cache = db.info.get("portal_mml_cache") if hasattr(db, "info") else None

    def row_for(ymd):
        if not ymd:
            return None
        if isinstance(cache, dict):
            return cache.get(str(ymd)[:10])
        return (
            db.query(MinimalMonitoringDayLog)
            .filter(
                MinimalMonitoringDayLog.enrollment_id == enrollment_id,
                MinimalMonitoringDayLog.record_date == ymd,
            )
            .first()
        )

    on_row = row_for(on_key)
    next_key = None
    if on_key:
        try:
            next_key = (date_type.fromisoformat(on_key) + timedelta(days=1)).isoformat()
        except ValueError:
            next_key = None
    next_row = row_for(next_key) if next_key else None
    today_row = on_row if today_ymd == on_key else row_for(today_ymd)
    return on_row, next_row, today_row


def _mml_birth_window_ctx(db: Session, enrollment_id: str):
    dob_ymd = None
    tob_hm = None
    birth = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )
    if birth:
        if birth.date_of_birth is not None:
            dob_ymd = birth.date_of_birth.isoformat()
        if birth.time_of_birth:
            tob_hm = str(birth.time_of_birth)[:5]
    return dob_ymd, tob_hm


def _mml_helper1_resp_b_autofill(db: Session, enrollment_id: str, calendar_ymd: str) -> dict:
    """5.2.B blood gas aggregates for Helper 2 #8–#10 on a calendar date."""
    dob_ymd, tob_hm = _mml_birth_window_ctx(db, enrollment_id)
    on_row, next_row, today_row = _mml_on_and_today(db, enrollment_id, calendar_ymd)
    return autofill_resp_b_from_mml_rows(
        on_row,
        next_row,
        today_row,
        helper_calendar_date=calendar_ymd,
        dob_ymd=dob_ymd,
        tob_hm=tob_hm,
    )


def _mml_helper1_resp_c_autofill(db: Session, enrollment_id: str, calendar_ymd: str) -> dict:
    """5.2.C episode sums for Helper 2 #13–#15 on a calendar date."""
    dob_ymd, tob_hm = _mml_birth_window_ctx(db, enrollment_id)
    on_row, next_row, today_row = _mml_on_and_today(db, enrollment_id, calendar_ymd)
    return autofill_resp_c_from_mml_rows(
        on_row,
        next_row,
        today_row,
        helper_calendar_date=calendar_ymd,
        dob_ymd=dob_ymd,
        tob_hm=tob_hm,
    )


def _mml_helper1_resp_autofill(db: Session, enrollment_id: str, calendar_ymd: str) -> dict:
    """5.2.A aggregates for Helper 2 #3–#5 on a calendar date."""
    dob_ymd, tob_hm = _mml_birth_window_ctx(db, enrollment_id)
    on_row, next_row, today_row = _mml_on_and_today(db, enrollment_id, calendar_ymd)
    return autofill_from_mml_rows(
        on_row,
        next_row,
        today_row,
        helper_calendar_date=calendar_ymd,
        dob_ymd=dob_ymd,
        tob_hm=tob_hm,
    )


def _helper1_oxygen_days(db: Session, enrollment_id: str) -> dict:
    """Sheet days from Helper 1 (DMS) that have respiratory readings.

    supp_o2 is True when any FiO₂ in that 08:00–08:00 window is above 21.
    A sheet with readings at 21% or below is False (room air). Sheets with
    no 5.2.A readings are omitted.
    """
    from datetime import date as date_type, timedelta
    from sheet_day import first_sheet_date

    owned_cache = not isinstance(getattr(db, "info", {}).get("portal_mml_cache"), dict)
    if owned_cache:
        rows = (
            db.query(MinimalMonitoringDayLog)
            .filter(MinimalMonitoringDayLog.enrollment_id == enrollment_id)
            .all()
        )
        db.info["portal_mml_cache"] = {
            str(r.record_date)[:10]: r for r in rows if r.record_date
        }
    cache = db.info.get("portal_mml_cache") or {}
    dates = set(cache.keys())
    for ymd in list(dates):
        try:
            dates.add((date_type.fromisoformat(ymd) - timedelta(days=1)).isoformat())
        except ValueError:
            continue

    birth = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )
    dob = birth.date_of_birth if birth else None
    first = first_sheet_date(dob, birth.time_of_birth if birth else None) if dob else None
    dob_ymd, tob_hm = _mml_birth_window_ctx(db, enrollment_id)
    out = []
    try:
        with db.no_autoflush:
            for ymd in sorted(dates):
                on_row, next_row, today_row = _mml_on_and_today(db, enrollment_id, ymd)
                af = autofill_from_mml_rows(
                    on_row,
                    next_row,
                    today_row,
                    helper_calendar_date=ymd,
                    dob_ymd=dob_ymd,
                    tob_hm=tob_hm,
                )
                if not af.get("has_rows") and af.get("supp_o2") is not True:
                    continue
                if first is None:
                    continue
                try:
                    nicu = (date_type.fromisoformat(ymd) - first).days + 1
                except ValueError:
                    continue
                if nicu < 1:
                    continue
                out.append({
                    "nicu_day": nicu,
                    "date": ymd,
                    "supp_o2": af.get("supp_o2") is True,
                })
    finally:
        if owned_cache:
            db.info.pop("portal_mml_cache", None)
    return {"days": out, "needs_birth": first is None}


def _mml_helper1_list_field_autofill(
    db: Session, enrollment_id: str, calendar_ymd: str, block_key: str, list_key: str,
    value_map: Optional[dict] = None,
) -> dict:
    """Presence of a DMS list-type field (5.1.C Vasoactive Drugs, 5.1.D PDA
    Medical Rx, 5.2.D Postnatal Steroids) on a calendar date -- these 3
    blocks were captured but had zero downstream consumer (2026-09 audit)."""
    dob_ymd, tob_hm = _mml_birth_window_ctx(db, enrollment_id)
    on_row, next_row, today_row = _mml_on_and_today(db, enrollment_id, calendar_ymd)
    return autofill_list_field_from_mml_rows(
        on_row,
        next_row,
        today_row,
        block_key=block_key,
        list_key=list_key,
        helper_calendar_date=calendar_ymd,
        value_map=value_map,
        dob_ymd=dob_ymd,
        tob_hm=tob_hm,
    )


def helper_day_changes(record, changes: dict) -> dict:
    """A correction saved on a LOCKED day during Override & Unlock keeps the
    day locked: the client's submission_status ("draft" / "complete") is
    dropped, so the day locks again when the override window ends instead of
    staying open to everyone (audit 2026-12-07). Re-locking still clears the
    override at once (the submit route)."""
    if (record.submission_status or "") != "submitted":
        return changes
    return {k: v for k, v in changes.items()
            if k not in ("submission_status", "submitted_at", "submitted_by")}


def refuse_locked_helper_day(record) -> None:
    """403 for a submitted (locked) Helper day unless an Override & Unlock is
    active. The PUT routes had this; the POST routes upsert into an existing
    day and did not, so a locked day could be changed with no override
    (audit 2026-12-07: Helper 2 weight 1.2 -> 1.4 on a locked day)."""
    override_active = record.override_unlocked_until and record.override_unlocked_until > datetime.utcnow()
    if record.submission_status == "submitted" and not override_active:
        raise HTTPException(status_code=403, detail="Day is submitted and locked")


#  -  POST create day  -
@app.post("/resp-cv-neuro/")
def create_resp_cv_neuro_day(
    data:         RespCVNeuroDayCreate,
    expected_updated_at: Optional[str] = Query(None),
    db:           Session = Depends(get_db),
    current_user: User    = Depends(get_current_user),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    refuse_after_stay(db, data.enrollment_id, nicu_day=data.nicu_day)

    # Prevent duplicate  -  upsert pattern
    existing = (
        db.query(RespCVNeuroDayLog)
        .filter(
            RespCVNeuroDayLog.enrollment_id == data.enrollment_id,
            RespCVNeuroDayLog.nicu_day      == data.nicu_day,
        )
        .first()
    )
    if existing:
        refuse_locked_helper_day(existing)
        assert_fresh_write(existing.updated_at, expected_updated_at)
        # Update instead of creating duplicate
        for key, value in helper_day_changes(existing, data.model_dump(exclude_unset=True)).items():
            if hasattr(existing, key):
                setattr(existing, key, value)
        db.commit()
        db.refresh(existing)
        return existing

    refuse_blank_helper_day(data.model_dump())
    record = RespCVNeuroDayLog(**data.model_dump())
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


#  -  PUT update day  - 
@app.put("/resp-cv-neuro/{enrollment_id}/{nicu_day}")
def update_resp_cv_neuro_day(
    enrollment_id: str,
    nicu_day:      int,
    data:          RespCVNeuroDayCreate,
    expected_updated_at: Optional[str] = Query(None),
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    refuse_after_stay(db, enrollment_id, nicu_day=nicu_day)
    record = (
        db.query(RespCVNeuroDayLog)
        .filter(
            RespCVNeuroDayLog.enrollment_id == enrollment_id,
            RespCVNeuroDayLog.nicu_day      == nicu_day,
        )
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Record not found  -  use POST to create")

    # Block edits on submitted days, unless a superadmin override is
    # currently active (see /override-unlock) — a stale/expired override
    # doesn't count, so this is re-checked on every write, not just once.
    override_active = record.override_unlocked_until and record.override_unlocked_until > datetime.utcnow()
    if record.submission_status == "submitted" and not override_active:
        raise HTTPException(status_code=403, detail="Day is submitted and locked")

    assert_fresh_write(record.updated_at, expected_updated_at)

    for key, value in helper_day_changes(record, data.model_dump(exclude_unset=True)).items():
        if hasattr(record, key) and key not in ("enrollment_id", "nicu_day"):
            setattr(record, key, value)

    db.commit()
    db.refresh(record)
    return record


#  -  PATCH submit day  - 
@app.patch("/resp-cv-neuro/{enrollment_id}/{nicu_day}/submit")
def submit_resp_cv_neuro_day(
    enrollment_id: str,
    nicu_day:      int,
    data:          RespCVNeuroDaySubmit,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(RespCVNeuroDayLog)
        .filter(
            RespCVNeuroDayLog.enrollment_id == enrollment_id,
            RespCVNeuroDayLog.nicu_day      == nicu_day,
        )
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Day record not found")

    refuse_lock_if_awaited(resp_cv_neuro_awaited_labels(record))

    record.submission_status = "submitted"
    record.submitted_at      = data.submitted_at
    record.submitted_by      = data.submitted_by
    # Re-locking during an active override must end that override
    # immediately -- otherwise override_unlocked_until stays in the
    # future, the day still reads as "Reopened (Override)", and the PUT
    # endpoint above keeps accepting edits until the 2-hour window
    # expires on its own, even though the user just explicitly re-locked
    # it. The permanent record of the override (who, when, why) already
    # lives in the audit trail via record_audit in _override_unlock_day,
    # so clearing these row fields here doesn't lose anything.
    record.override_unlocked_until = None
    record.override_reason = None
    record.override_by = None
    db.commit()
    db.refresh(record)
    return {"message": f"Day {nicu_day} submitted and locked", "status": "submitted"}


class OverrideUnlockRequest(BaseModel):
    reason: str
    hours: int = 2


def _override_unlock_day(
    db: Session,
    model,
    table_name: str,
    enrollment_id: str,
    nicu_day: int,
    data: OverrideUnlockRequest,
    current_user: User,
):
    """Shared logic behind the /override-unlock endpoints on Helper Forms
    2/3/4 (Resp-CV-Neuro, Infect-GI-Hema, Metab-Renal-Vasc-Eye) —
    Global PI or site PI (own site; PI 2026-11-12), time-boxed reopen of a locked day (past-calendar OR
    submitted), with a mandatory reason recorded both on the row
    (override_reason/override_by/override_unlocked_until) and in the audit
    trail. The matching PUT endpoint for each form checks
    override_unlocked_until as an alternative to "not submitted" before
    accepting an edit while this window is open — see its "Block edits"
    guard. Frontend modals for all three forms already called this
    endpoint before it existed; only the backend side and the trigger
    button for a *submitted* (not just past-calendar-locked) day were
    missing until 2026-08-23."""
    from deps import can_override_helper_day
    if not can_override_helper_day(current_user):
        raise HTTPException(status_code=403, detail="Only the site PI or the Global PI can unlock a locked day")
    reason = (data.reason or "").strip()
    if len(reason) < 5:
        raise HTTPException(status_code=400, detail="A reason (at least 5 characters) is required")
    if not (1 <= data.hours <= 24):
        raise HTTPException(status_code=400, detail="hours must be between 1 and 24")

    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(model)
        .filter(model.enrollment_id == enrollment_id, model.nicu_day == nicu_day)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Day record not found")

    old_values = row_snapshot(record)
    until = datetime.utcnow() + timedelta(hours=data.hours)
    record.override_unlocked_until = until
    record.override_reason = reason
    record.override_by = current_user.username
    db.flush()
    record_audit(
        db,
        user_id=current_user.id,
        username=current_user.username,
        action="OVERRIDE_UNLOCK",
        table_name=table_name,
        record_id=record.id,
        enrollment_id=enrollment_id,
        old_values=old_values,
        new_values={**row_snapshot(record), "reason": reason, "hours": data.hours},
    )
    db.commit()
    return {"override_unlocked_until": until.isoformat()}


@app.patch("/resp-cv-neuro/{enrollment_id}/{nicu_day}/override-unlock")
def override_unlock_resp_cv_neuro_day(
    enrollment_id: str,
    nicu_day: int,
    data: OverrideUnlockRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return _override_unlock_day(
        db, RespCVNeuroDayLog, "resp_cv_neuro_day_logs",
        enrollment_id, nicu_day, data, current_user,
    )


#  -  PATCH discharge  -
def refuse_blank_helper_day(values: dict) -> None:
    """No row for a day with nothing entered: it looks like a started day."""
    if is_blank_helper_day(values):
        raise HTTPException(status_code=422, detail="Nothing entered for this day yet.")


END_OF_STAY_OUTCOMES = ("Died", "Discharged", "Back referred", "Discharged home on request",
                        "Left Against Medical Advice")


@app.get("/enrollment/{enrollment_id}/date-limits")
def get_date_limits(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Date of birth, end of stay and today (India) for the safety forms'
    calendars and checks (safety_dates.py, utils/safetyDates.js)."""
    require_enrollment_access(enrollment_id, db, current_user)
    import safety_dates
    lim = safety_dates.limits(db, enrollment_id)
    iso = lambda d: d.isoformat() if d else None
    return {"dob": iso(lim["dob"]), "end": iso(lim["end"]), "died": lim["died"], "today": iso(lim["today"])}


@app.get("/enrollment/{enrollment_id}/death-status")
def get_death_status(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Has this baby died, and are the SAE report and AE row done (death_alert.py)."""
    require_enrollment_access(enrollment_id, db, current_user)
    import death_alert
    return death_alert.status(db, enrollment_id)


@app.get("/enrollment/{enrollment_id}/sae-alerts")
def get_sae_alerts(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """What the form banner shows: 14-day reports due, and SAEs with no report."""
    require_enrollment_access(enrollment_id, db, current_user)
    import sae_rules
    listing = db.query(SAEList).filter(SAEList.enrollment_id == enrollment_id).first()
    ae = db.query(AdverseEvents).filter(AdverseEvents.enrollment_id == enrollment_id).first()
    reports = db.query(SAEReport).filter(SAEReport.enrollment_id == enrollment_id,
                                         SAEReport.withdrawn_at.is_(None)).all()
    due = sae_rules.fourteen_day_items(listing.rows if listing else None, clinical_now().date())
    return {"fourteen_day": [{**d, "due": d["due"].isoformat()} for d in due],
            "unreported": sae_rules.unreported_sae(ae.events if ae else None, reports)}


@app.get("/enrollment/{enrollment_id}/cranial-usg-due")
def get_cranial_usg_due(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Form banner: a Form F surveillance window is open today and has no scan."""
    require_enrollment_access(enrollment_id, db, current_user)
    from site_summary import _iso, open_cranial_windows
    birth = db.query(BirthResuscitation).filter(
        BirthResuscitation.enrollment_id == enrollment_id
    ).first()
    if not birth or not birth.date_of_birth:
        return {"due": []}
    usg = db.query(CranialUSGRecord).filter(
        CranialUSGRecord.enrollment_id == enrollment_id
    ).first()
    form_h = (
        db.query(NeonatalMorbidities)
        .filter(NeonatalMorbidities.enrollment_id == enrollment_id)
        .order_by(NeonatalMorbidities.id.desc())
        .first()
    )
    end = _iso(form_h.discharge_date) if form_h else None
    from gestation_at_birth import ga_at_birth_days

    form_d = (
        db.query(PostnatalDay1)
        .filter(PostnatalDay1.enrollment_id == enrollment_id)
        .first()
    )
    ga_days = ga_at_birth_days(birth, form_d)
    scans = [
        _iso((s or {}).get("scanDate"))
        for s in ((usg.scan_entries if usg else None) or [])
    ]
    return {
        "due": open_cranial_windows(
            ga_days, birth.birth_weight, birth.date_of_birth,
            clinical_today(), scans, end,
        )
    }


@app.post("/enrollment/{enrollment_id}/end-of-stay")
def record_end_of_stay(
    enrollment_id: str,
    data: EndOfStayRecord,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The DMS's Record death / discharge (PI 2026-10-31): writes Form H's
    outcome, date and time at once, so the logs close without waiting for
    Helper 5. Any site staff; a wrong entry is corrected on Form H."""
    require_enrollment_access(enrollment_id, db, current_user)
    if data.outcome not in END_OF_STAY_OUTCOMES:
        raise HTTPException(status_code=422, detail="Choose an outcome.")
    try:
        when = date.fromisoformat(data.date)
    except (TypeError, ValueError):
        raise HTTPException(status_code=422, detail="Enter the date.")
    time_text = (data.time or "").strip()[:5]
    if data.outcome == "Died" and not re.match(r"^([01]\d|2[0-3]):[0-5]\d$", time_text):
        raise HTTPException(status_code=422, detail="Enter the time of death.")
    now = clinical_now()
    if when > now.date() or (data.outcome == "Died" and f"{when}T{time_text}" > now.strftime("%Y-%m-%dT%H:%M")):
        raise HTTPException(status_code=422, detail="This date and time is in the future.")
    birth = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == enrollment_id).first()
    if birth and birth.date_of_birth and when < birth.date_of_birth:
        raise HTTPException(status_code=422, detail="This date is before the date of birth.")
    form_h = (
        db.query(NeonatalMorbidities)
        .filter(NeonatalMorbidities.enrollment_id == enrollment_id)
        .order_by(NeonatalMorbidities.id.desc())
        .first()
    )
    if form_h and (form_h.outcome or form_h.discharge_date):
        raise HTTPException(status_code=409, detail="Form H already has an outcome. Correct it on Form H.")
    if not form_h:
        form_h = NeonatalMorbidities(enrollment_id=enrollment_id)
        db.add(form_h)
    form_h.outcome = data.outcome
    form_h.discharge_date = when
    form_h.death_time = time_text if data.outcome == "Died" else None
    db.flush()
    record_audit(db, user_id=current_user.id, username=current_user.username, action="UPDATE",
                 table_name="neonatal_morbidities", record_id=form_h.id, enrollment_id=enrollment_id,
                 new_values={"outcome": data.outcome, "discharge_date": data.date,
                             "death_time": form_h.death_time, "source": "end-of-stay"})
    db.commit()
    return {"outcome": data.outcome, "date": when.isoformat(), "time": form_h.death_time}


@app.get("/enrollment/{enrollment_id}/death-facts")
def get_death_facts(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """The death / end of stay as the Daily Monitoring Sheet (Form H) and
    Helper 4 record it, for the forms that must agree with it (death_carry.py,
    gap list 2026-12-11, A2). Read only."""
    require_enrollment_access(enrollment_id, db, current_user)
    import death_carry
    return death_carry.facts(db, enrollment_id)


@app.patch("/enrollment/{enrollment_id}/discharge")
def discharge_enrollment(
    enrollment_id: str,
    data:          DischargeUpdate,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)

    # Validate discharge_date up front so an invalid value is reported to the
    # caller instead of being silently swallowed while still returning success.
    try:
        parsed_discharge_date = date.fromisoformat(data.discharge_date)
    except (ValueError, TypeError):
        raise HTTPException(
            status_code=400,
            detail=f"Invalid discharge_date '{data.discharge_date}'; expected YYYY-MM-DD",
        )

    # Form H may not exist yet: without it the discharge used to be lost.
    morbidity = (
        db.query(NeonatalMorbidities)
        .filter(NeonatalMorbidities.enrollment_id == enrollment_id)
        .order_by(NeonatalMorbidities.id.desc())
        .first()
    )
    try:
        if not morbidity:
            morbidity = NeonatalMorbidities(enrollment_id=enrollment_id)
            db.add(morbidity)
        morbidity.discharge_date = parsed_discharge_date
        db.commit()
    except Exception as e:
        db.rollback()
        logger.error("Failed to persist discharge_date for %s: %s", enrollment_id, e)
        raise HTTPException(status_code=400, detail=f"Error saving discharge date: {str(e)}")

    # Also store on BirthResuscitation for date_of_birth reference
    # (frontend reads b.discharge_date from birth-resuscitation)
    birth = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )

    # Since BirthResuscitation has no discharge_date column,
    # we store it in the Screening record's notes or use a
    # separate approach. For now return success  -  add a
    # discharge_date column to BirthResuscitation if needed.

    return {
        "message":        f"Patient discharged on Day {data.discharge_day}",
        "discharge_date": data.discharge_date,
        "discharge_day":  data.discharge_day,
    }
#  - 
# Paste into main.py after the Resp-CV-Neuro routes section
#
# Add to main.py imports:
#   from models import InfectGIHemaDayLog
#   from schemas import InfectGIHemaDayCreate, InfectGIHemaDaySubmit
#  - 

# ============================================================================
# INFECT / GI / HEMA DAILY LOG  -  STRUCTURED PER-DAY ENDPOINTS
# ============================================================================

def _infect_completion_pct(r) -> int:
    """Compute completion % for all 30 fields with proper conditional logic."""

    def ans(v):
        """Check if value is answered (handles arrays/strings/None)."""
        if v is None or v == "":
            return False
        if isinstance(v, list):
            return len(v) > 0
        return True

    #  -  INFECTION (Fields 1-9)  - ?
    # Base fields (always visible): 6 fields
    INF_BASE = ["sepsis_suspected", "antibiotics", "lp_done", "clabsi", "vap"]  # 1,4,5,8,9
    # Sepsis conditional fields: blood culture sent + result/status.
    INF_SEPSIS = ["blood_culture_sent"]  # 2
    # Meningitis field: 1 field (visible when meningitis = Yes)
    INF_MENING = ["meningitis_type"]  # 7

    sepsis_yes = getattr(r, "sepsis_suspected", None) is True
    blood_culture_sent_yes = getattr(r, "blood_culture_sent", None) is True
    meningitis_yes = getattr(r, "meningitis", None) is True

    inf_total = (
        len(INF_BASE)
        + 1  # meningitis Y/N (#6)
        + (len(INF_SEPSIS) if sepsis_yes else 0)
        + (1 if sepsis_yes and blood_culture_sent_yes else 0)
        + (len(INF_MENING) if meningitis_yes else 0)
    )
    inf_done = (
        sum(1 for k in INF_BASE if ans(getattr(r, k, None)))
        + (1 if ans(getattr(r, "meningitis", None)) else 0)
        + (sum(1 for k in INF_SEPSIS if ans(getattr(r, k, None))) if sepsis_yes else 0)
        + (1 if sepsis_yes and blood_culture_sent_yes and (
            ans(getattr(r, "blood_culture_positive", None))
            or ans(getattr(r, "blood_culture_status", None))
        ) else 0)
        + (sum(1 for k in INF_MENING if ans(getattr(r, k, None))) if meningitis_yes else 0)
    )

    #  -  GASTROINTESTINAL (Fields 10-22)  -
    # Mirrors InfectGIHemaLog.jsx exactly (2026-09-26): MEN, enteral feeds,
    # cumulative feed volume and feed volume are only asked when NPO = No;
    # feed type only when NPO = No AND enteral feeds = Yes. Before, all were
    # always required here, so an NPO baby's day could never reach 100% on the
    # summary/badge even when the page showed 100%.
    enteral_feeds_field = "enteral_feeds_received" if hasattr(r, "enteral_feeds_received") else "enteral_feeds_started"
    GI_ALWAYS = ["npo", "iv_fluids", "parenteral_nutrition", "probiotic",
                 "feed_intolerance", "nec_suspected", "cholestasis"]
    npo_no = getattr(r, "npo", None) is False
    enteral_yes = getattr(r, enteral_feeds_field, None) is True
    nec_yes = getattr(r, "nec_suspected", None) is True

    def value_or_status(field):
        return ans(getattr(r, field, None)) or ans(getattr(r, f"{field}_status", None))

    gi_total = (len(GI_ALWAYS)
                + (4 if npo_no else 0)
                + (1 if npo_no and enteral_yes else 0)
                + (1 if nec_yes else 0))
    gi_done = min(gi_total, (
        sum(1 for k in GI_ALWAYS if ans(getattr(r, k, None)))
        + ((
            (1 if ans(getattr(r, "men", None)) else 0)
            + (1 if ans(getattr(r, enteral_feeds_field, None)) else 0)
            + (1 if value_or_status("cumulative_feed_volume") else 0)
            + (1 if value_or_status("feed_volume") else 0)
        ) if npo_no else 0)
        + (1 if npo_no and enteral_yes and ans(getattr(r, "feed_type", None)) else 0)
        + (1 if nec_yes and ans(getattr(r, "nec_confirmed_stage", None)) else 0)
    ))

    #  -  HEMATOLOGY (Fields 23-30)  - 
    # Base fields (always visible): 7 fields
    HEMA_BASE = [
        "hb_value", "jaundice", "peak_tsb", "exchange_transfusion",
        "prbc_transfusion", "platelet_transfusion", "ffp_cryo"
    ]  # 23,24,26-30
    # Jaundice conditional field: 1 field (visible when jaundice = Yes)
    HEMA_JAUNDICE = ["phototherapy"]  # 25

    jaundice_yes = getattr(r, "jaundice", None) is True
    hema_total = len(HEMA_BASE) + (len(HEMA_JAUNDICE) if jaundice_yes else 0)
    hema_done = (
        sum(1 for k in HEMA_BASE if ans(getattr(r, k, None)))
        + (1 if not ans(getattr(r, "hb_value", None)) and ans(getattr(r, "hb_value_status", None)) else 0)
        + (1 if not ans(getattr(r, "peak_tsb", None)) and ans(getattr(r, "peak_tsb_status", None)) else 0)
        + (sum(1 for k in HEMA_JAUNDICE if ans(getattr(r, k, None))) if jaundice_yes else 0)
    )

    total_fields = inf_total + gi_total + hema_total
    total_done = inf_done + gi_done + hema_done

    return min(100, round((total_done / total_fields) * 100)) if total_fields else 0


#  -  GET summary (all days  -  for timeline status indicators)  - 
# NOTE: this must be declared BEFORE the "/{nicu_day}" route below, otherwise
# FastAPI matches "summary" against the int path param first and returns 422.
# Helper Form Records list for this helper (didn't exist before 2026-09-26).
_records_route("/infect-gi-hema", InfectGIHemaDayLog,
               lambda r: _infect_completion_pct(r),
               None,
               "infect_gi_hema")


@app.get("/infect-gi-hema/{enrollment_id}/summary")
def get_infect_gi_hema_summary(
    enrollment_id: str,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    records = (
        db.query(InfectGIHemaDayLog)
        .filter(InfectGIHemaDayLog.enrollment_id == enrollment_id)
        .order_by(InfectGIHemaDayLog.nicu_day)
        .all()
    )
    
    print(f"DEBUG: Found {len(records)} records for enrollment {enrollment_id}")
    
    result = []
    for r in records:
        try:
            print(f"DEBUG: Processing day {r.nicu_day}")
            print(f"  - nicu_day type: {type(r.nicu_day)}, value: {r.nicu_day}")
            print(f"  - submission_status type: {type(r.submission_status)}, value: {r.submission_status}")
            
            completion_pct = _infect_completion_pct(r)
            print(f"  - completion_pct: {completion_pct}")
            
            item = {
                "nicu_day":          r.nicu_day,
                "submission_status": r.submission_status or "empty",
                "completion_pct":    completion_pct,
                "saved_at":          r.saved_at,
                "submitted_at":      r.submitted_at,
            }
            print(f"  - item created successfully: {item}")
            result.append(item)
        except Exception as e:
            import traceback
            print(f"ERROR processing day {r.nicu_day}: {e}")
            print(traceback.format_exc())
            raise
    
    print(f"DEBUG: Returning result with {len(result)} items")
    return result


#  -  GET single day  - 
@app.get("/infect-gi-hema/{enrollment_id}/{nicu_day}")
def get_infect_gi_hema_day(
    enrollment_id: str,
    nicu_day:      int,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(InfectGIHemaDayLog)
        .filter(
            InfectGIHemaDayLog.enrollment_id == enrollment_id,
            InfectGIHemaDayLog.nicu_day      == nicu_day,
        )
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="No data for this day")
    return record


#  -  POST create day (upsert)  - 
@app.post("/infect-gi-hema/")
def create_infect_gi_hema_day(
    data:         InfectGIHemaDayCreate,
    expected_updated_at: Optional[str] = Query(None),
    db:           Session = Depends(get_db),
    current_user: User    = Depends(get_current_user),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    refuse_after_stay(db, data.enrollment_id, nicu_day=data.nicu_day)

    existing = (
        db.query(InfectGIHemaDayLog)
        .filter(
            InfectGIHemaDayLog.enrollment_id == data.enrollment_id,
            InfectGIHemaDayLog.nicu_day      == data.nicu_day,
        )
        .first()
    )
    if existing:
        refuse_locked_helper_day(existing)
        assert_fresh_write(existing.updated_at, expected_updated_at)
        for key, value in helper_day_changes(existing, data.model_dump(exclude_unset=True)).items():
            if hasattr(existing, key):
                setattr(existing, key, value)
        db.commit()
        db.refresh(existing)
        return existing

    refuse_blank_helper_day(data.model_dump())
    record = InfectGIHemaDayLog(**data.model_dump())
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


#  -  PUT update day  - 
@app.put("/infect-gi-hema/{enrollment_id}/{nicu_day}")
def update_infect_gi_hema_day(
    enrollment_id: str,
    nicu_day:      int,
    data:          InfectGIHemaDayCreate,
    expected_updated_at: Optional[str] = Query(None),
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    refuse_after_stay(db, enrollment_id, nicu_day=nicu_day)
    record = (
        db.query(InfectGIHemaDayLog)
        .filter(
            InfectGIHemaDayLog.enrollment_id == enrollment_id,
            InfectGIHemaDayLog.nicu_day      == nicu_day,
        )
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Record not found  -  use POST to create")
    # Block edits on submitted days, unless a superadmin override is
    # currently active (see /override-unlock).
    override_active = record.override_unlocked_until and record.override_unlocked_until > datetime.utcnow()
    if record.submission_status == "submitted" and not override_active:
        raise HTTPException(status_code=403, detail="Day is submitted and locked")

    assert_fresh_write(record.updated_at, expected_updated_at)

    for key, value in helper_day_changes(record, data.model_dump(exclude_unset=True)).items():
        if hasattr(record, key) and key not in ("enrollment_id", "nicu_day"):
            setattr(record, key, value)

    db.commit()
    db.refresh(record)
    return record


#  -  PATCH submit day  -
@app.patch("/infect-gi-hema/{enrollment_id}/{nicu_day}/submit")
def submit_infect_gi_hema_day(
    enrollment_id: str,
    nicu_day:      int,
    data:          InfectGIHemaDaySubmit,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(InfectGIHemaDayLog)
        .filter(
            InfectGIHemaDayLog.enrollment_id == enrollment_id,
            InfectGIHemaDayLog.nicu_day      == nicu_day,
        )
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Day record not found")

    refuse_lock_if_awaited(infect_gi_hema_awaited_labels(record))

    record.submission_status = "submitted"
    record.submitted_at      = data.submitted_at
    record.submitted_by      = data.submitted_by
    # Re-locking during an active override must end that override
    # immediately -- otherwise override_unlocked_until stays in the
    # future, the day still reads as "Reopened (Override)", and the PUT
    # endpoint above keeps accepting edits until the 2-hour window
    # expires on its own, even though the user just explicitly re-locked
    # it. The permanent record of the override (who, when, why) already
    # lives in the audit trail via record_audit in _override_unlock_day,
    # so clearing these row fields here doesn't lose anything.
    record.override_unlocked_until = None
    record.override_reason = None
    record.override_by = None
    db.commit()
    db.refresh(record)
    return {"message": f"Day {nicu_day} submitted and locked", "status": "submitted"}


@app.patch("/infect-gi-hema/{enrollment_id}/{nicu_day}/override-unlock")
def override_unlock_infect_gi_hema_day(
    enrollment_id: str,
    nicu_day: int,
    data: OverrideUnlockRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return _override_unlock_day(
        db, InfectGIHemaDayLog, "infect_gi_hema_day_logs",
        enrollment_id, nicu_day, data, current_user,
    )


#  - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
# 3. ADD TO main.py  (imports + routes)
#
# Add to imports:
#   from models import MetabRenalVascEyeDayLog
#   from schemas import MetabRenalVascEyeDayCreate, MetabRenalVascEyeDaySubmit
#  - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -
 
def _metab_completion_pct(r) -> int:
    """Compute completion % for Helper Form 5 (items 1-25), with gated fields."""
    def ans(v): return v is not None and v != "" and not (isinstance(v, list) and len(v)==0)

    def _is_numeric_high(v):
        if v is None or v == "" or v in ("Not Tested", "Not High", "Not Low", "Result Awaited", "Not Recorded / Not Done"):
            return False
        try:
            return float(v) > 125
        except (TypeError, ValueError):
            return False

    hypo_eps = getattr(r, "hypoglycemia_episodes", None)
    try:
        hypo_n = int(float(hypo_eps)) if hypo_eps not in (None, "") else 0
    except (TypeError, ValueError):
        hypo_n = 0
    hypo_rx_needed = hypo_n > 0
    hyper_rx_needed = _is_numeric_high(getattr(r, "highest_glucose", None))

    metab_fields = [
        "lowest_glucose", "hypoglycemia_episodes",
        *(["hypoglycemia_rx"] if hypo_rx_needed else []),
        "highest_glucose",
        *(["insulin"] if hyper_rx_needed else []),
        "metabolic_acidosis",
        "sodium_value", "potassium_value", "ionized_calcium_value",
        "osteopenia_suspected",
    ]
    metab_done  = sum(
        1 for k in metab_fields
        if ans(getattr(r, k, None)) or (
            k == "metabolic_acidosis"
            and ans(getattr(r, "metabolic_acidosis_status", None))
        )
    )
    metab_total = len(metab_fields)

    # #11 Yes/No in aki_suspected; stage only when Yes. Creatinine prefers string col.
    creat = getattr(r, "creatinine_value", None)
    if not ans(creat):
        creat = getattr(r, "creatinine", None)
    # Mirrors MetabRenalVascEyeLog.jsx (2026-09-26): the page counts #11-#14
    # only — AKI stage is recorded but never counted there, so it must not
    # hold the summary/badge below the page's 100% either.
    renal_fields = ["aki_suspected"]
    renal_done = sum(1 for k in renal_fields if ans(getattr(r, k, None)))
    renal_done += 1 if ans(creat) else 0
    renal_done += 1 if (
        ans(getattr(r, "urine_output_8am_2pm", None))
        or ans(getattr(r, "urine_output_8am_2pm_status", None))
        or ans(getattr(r, "urine_output_2pm_8pm", None))
        or ans(getattr(r, "urine_output_2pm_8pm_status", None))
        or ans(getattr(r, "urine_output_8pm_8am", None))
        or ans(getattr(r, "urine_output_8pm_8am_status", None))
        or ans(getattr(r, "urine_output_total", None))
    ) else 0
    renal_done += 1 if ans(getattr(r, "dialysis_crrt", None)) else 0
    renal_total = len(renal_fields) + 3  # creat + urine + dialysis

    thermo_fields = ["axillary_temperature"]
    thermo_done   = sum(1 for k in thermo_fields if ans(getattr(r, k, None)))

    extravasation_needed = (
        getattr(r, "peripheral_iv", None) is True
        or getattr(r, "peripheral_arterial", None) is True
    )
    vasc_keys = [
        "picc_in_situ", "uvc_in_situ", "uac_in_situ",
        "peripheral_iv", "peripheral_arterial",
        *(["extravasation_injury"] if extravasation_needed else []),
        "line_complication",
    ]
    vasc_done = sum(1 for k in vasc_keys if ans(getattr(r, k, None)))

    screened = getattr(r, "rop_screened", None) is True
    eye_keys = [
        "rop_screening_due",
        "rop_screened",
        *(["rop_detected"] if screened else []),
    ]
    # Mirrors the page: #23 and #24 always asked, whether or not the screen
    # was due (PI 2026-10-20); #25 only if screened. #23-#25 only (2026-09-26). ROP stage / plus / treatment
    # are recorded per eye in Form G, not counted toward this day's completion.
    eye_total = len(eye_keys)
    eye_done = sum(1 for k in eye_keys if ans(getattr(r, k, None)))

    tail_fields = ["location", "survived_the_day"]
    tail_done   = sum(1 for k in tail_fields if ans(getattr(r, k, None)))

    total_fields = (
        metab_total + renal_total + len(thermo_fields) + len(vasc_keys)
        + eye_total + len(tail_fields)
    )
    total_done = metab_done + renal_done + thermo_done + vasc_done + eye_done + tail_done
    return min(100, round((total_done / total_fields) * 100)) if total_fields else 0
 
 
# Helper Form Records list for this helper (didn't exist before 2026-09-26).
_records_route("/metab-renal-vasc-eye", MetabRenalVascEyeDayLog,
               lambda r: _metab_completion_pct(r),
               lambda db, eid, rec, cal: _overlay_helper5_from_mml(db, eid, rec, cal),
               "metab_renal_vasc_eye")


@app.get("/metab-renal-vasc-eye/{enrollment_id}/summary")
def get_metab_renal_vasc_eye_summary(
    enrollment_id: str,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    records = (
        db.query(MetabRenalVascEyeDayLog)
        .filter(MetabRenalVascEyeDayLog.enrollment_id == enrollment_id)
        .order_by(MetabRenalVascEyeDayLog.nicu_day)
        .all()
    )
    # Score on what the page shows (the day GET overlays DMS glucose/temp at
    # read time) — see the Helper 2 summary. In-memory only; no_autoflush.
    birth = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )
    dob = birth.date_of_birth if birth else None
    pct_by_day = {}
    with db.no_autoflush:
        for r in records:
            cal = calendar_date_for_nicu_day_from_birth(dob, r.nicu_day, birth.time_of_birth if birth else None)
            if cal:
                _overlay_helper5_from_mml(db, enrollment_id, r, cal)
            pct_by_day[r.nicu_day] = _metab_completion_pct(r)
    return [{"nicu_day": r.nicu_day, "submission_status": r.submission_status or "empty",
             "completion_pct": pct_by_day[r.nicu_day], "saved_at": r.saved_at,
             "submitted_at": r.submitted_at} for r in records]
 
 
def _overlay_helper5_from_mml(db, enrollment_id, record, cal):
    """Read-time DMS overlay for a Helper 5 day (in-memory only, never
    committed). Shared by the day GET and /summary so the summary's
    completion % is computed on exactly what the page shows."""
    on_row, next_row, today_row = _mml_on_and_today(db, enrollment_id, cal)
    dob_ymd, tob_hm = _mml_birth_window_ctx(db, enrollment_id)
    autofill = compute_helper5_day_autofill(
        on_row,
        next_row,
        today_row,
        helper_calendar_date=cal,
        dob_ymd=dob_ymd,
        tob_hm=tob_hm,
    )
    overlay_helper5_day_from_mml(record, autofill)


@app.get("/metab-renal-vasc-eye/{enrollment_id}/{nicu_day}")
def get_metab_renal_vasc_eye_day(
    enrollment_id: str, nicu_day: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = db.query(MetabRenalVascEyeDayLog).filter(
        MetabRenalVascEyeDayLog.enrollment_id == enrollment_id,
        MetabRenalVascEyeDayLog.nicu_day      == nicu_day,
    ).first()
    # Empty day is normal ? return null (200) so the client can show a blank
    # sheet without treating "not started yet" as an error.
    if not record:
        return None
    # Minimal Monitoring linkage step 2 -- see mml_helper5_autofill.py.
    # Fills lowest_glucose/highest_glucose/axillary_temperature only when
    # Helper 5's own field is still blank; never touches an already-
    # answered field. In-memory only, not committed.
    birth = (
        db.query(BirthResuscitation)
        .filter(BirthResuscitation.enrollment_id == enrollment_id)
        .first()
    )
    cal = calendar_date_for_nicu_day_from_birth(
        birth.date_of_birth if birth else None,
        birth_time=birth.time_of_birth if birth else None,
        nicu_day=nicu_day,
    )
    if cal:
        _overlay_helper5_from_mml(db, enrollment_id, record, cal)
    return record
 
 
def _urine_range_rules(db, enrollment_id, nicu_day, sent: dict, prior) -> dict:
    """value_ranges.py: refuse an impossible urine value (422), store the
    total as ml/kg/hr worked out on the server."""
    import value_ranges
    try:
        return value_ranges.check_urine_save(db, enrollment_id, nicu_day, sent, prior)
    except value_ranges.RangeError as e:
        raise HTTPException(status_code=422, detail=str(e))


@app.post("/metab-renal-vasc-eye/")
def create_metab_renal_vasc_eye_day(
    data: MetabRenalVascEyeDayCreate,
    expected_updated_at: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    refuse_after_stay(db, data.enrollment_id, nicu_day=data.nicu_day)
    existing = db.query(MetabRenalVascEyeDayLog).filter(
        MetabRenalVascEyeDayLog.enrollment_id == data.enrollment_id,
        MetabRenalVascEyeDayLog.nicu_day      == data.nicu_day,
    ).first()
    if existing:
        refuse_locked_helper_day(existing)
        assert_fresh_write(existing.updated_at, expected_updated_at)
        sent = _urine_range_rules(db, data.enrollment_id, data.nicu_day, data.model_dump(exclude_unset=True), existing)
        for key, value in helper_day_changes(existing, sent).items():
            if hasattr(existing, key): setattr(existing, key, value)
        sync_rop_screening_from_metab_log(
            db, existing.enrollment_id, existing.nicu_day, existing.rop_detected
        )
        db.commit(); db.refresh(existing); return existing
    refuse_blank_helper_day(data.model_dump())
    sent = _urine_range_rules(db, data.enrollment_id, data.nicu_day, data.model_dump(exclude_unset=True), None)
    record = MetabRenalVascEyeDayLog(**{**data.model_dump(), **sent})
    db.add(record)
    db.flush()
    sync_rop_screening_from_metab_log(
        db, record.enrollment_id, record.nicu_day, record.rop_detected
    )
    db.commit(); db.refresh(record); return record
 
 
@app.put("/metab-renal-vasc-eye/{enrollment_id}/{nicu_day}")
def update_metab_renal_vasc_eye_day(
    enrollment_id: str, nicu_day: int,
    data: MetabRenalVascEyeDayCreate,
    expected_updated_at: Optional[str] = Query(None),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    refuse_after_stay(db, enrollment_id, nicu_day=nicu_day)
    record = db.query(MetabRenalVascEyeDayLog).filter(
        MetabRenalVascEyeDayLog.enrollment_id == enrollment_id,
        MetabRenalVascEyeDayLog.nicu_day      == nicu_day,
    ).first()
    if not record:
        raise HTTPException(status_code=404, detail="Record not found  -  use POST to create")
    # Block edits on submitted days, unless a superadmin override is
    # currently active (see /override-unlock).
    override_active = record.override_unlocked_until and record.override_unlocked_until > datetime.utcnow()
    if record.submission_status == "submitted" and not override_active:
        raise HTTPException(status_code=403, detail="Day is submitted and locked")
    assert_fresh_write(record.updated_at, expected_updated_at)
    sent = _urine_range_rules(db, enrollment_id, nicu_day, data.model_dump(exclude_unset=True), record)
    for key, value in helper_day_changes(record, sent).items():
        if hasattr(record, key) and key not in ("enrollment_id","nicu_day"):
            setattr(record, key, value)
    sync_rop_screening_from_metab_log(
        db, record.enrollment_id, record.nicu_day, record.rop_detected
    )
    db.commit(); db.refresh(record); return record


@app.patch("/metab-renal-vasc-eye/{enrollment_id}/{nicu_day}/submit")
def submit_metab_renal_vasc_eye_day(
    enrollment_id: str, nicu_day: int,
    data: MetabRenalVascEyeDaySubmit,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = db.query(MetabRenalVascEyeDayLog).filter(
        MetabRenalVascEyeDayLog.enrollment_id == enrollment_id,
        MetabRenalVascEyeDayLog.nicu_day      == nicu_day,
    ).first()
    if not record:
        raise HTTPException(status_code=404, detail="Day record not found")
    refuse_lock_if_awaited(metab_renal_vasc_eye_awaited_labels(record))
    record.submission_status = "submitted"
    record.submitted_at      = data.submitted_at
    record.submitted_by      = data.submitted_by
    # Re-locking during an active override must end that override
    # immediately -- otherwise override_unlocked_until stays in the
    # future, the day still reads as "Reopened (Override)", and the PUT
    # endpoint above keeps accepting edits until the 2-hour window
    # expires on its own, even though the user just explicitly re-locked
    # it. The permanent record of the override (who, when, why) already
    # lives in the audit trail via record_audit in _override_unlock_day,
    # so clearing these row fields here doesn't lose anything.
    record.override_unlocked_until = None
    record.override_reason = None
    record.override_by = None
    db.commit(); db.refresh(record)
    return {"message": f"Day {nicu_day} submitted and locked", "status": "submitted"}


@app.patch("/metab-renal-vasc-eye/{enrollment_id}/{nicu_day}/override-unlock")
def override_unlock_metab_renal_vasc_eye_day(
    enrollment_id: str,
    nicu_day: int,
    data: OverrideUnlockRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return _override_unlock_day(
        db, MetabRenalVascEyeDayLog, "metab_renal_vasc_eye_day_logs",
        enrollment_id, nicu_day, data, current_user,
    )


MINIMAL_MONITORING_CORE_FIELDS = [
    "record_date", "shift",
]

# Soft progress fields ? filled when values are available (not all required to submit)
MINIMAL_MONITORING_FIELDS = [
    "record_date", "shift", "axillary_temp", "sbp", "dbp", "map_value",
    "fluid_bolus_given", "vasoactive_drugs", "vasoactive_dose",
    "vasoactive_unit", "pda_agent", "pda_dose", "respiratory_time",
    "respiratory_modes", "max_map_cpap", "max_map_cpap_secondary", "max_fio2", "ph", "pao2",
    "paco2", "apnea_shift", "apnea_episodes", "desaturation_episodes",
    "severe_desaturation_episodes", "postnatal_steroids", "steroid_dose",
    "glucose", "alp", "total_calcium", "phosphorus",
    "cumulative_feed_volume", "feed_shift",
    "direct_bilirubin", "imaging_date", "ventriculomegaly_severity",
    "vi", "ahw", "tod", "aca_ri", "mca_ri", "transfusion_products",
    "transfusion_count", "prbc_volume",
]


# Nurse-friendly day boundary: before this local hour, "today" still means
# the previous calendar date. Same value as NICU_DAY_GRACE_HOUR / the
# helper-form RCN/IGH/MRVE constants — do not drift this back to 8.
MML_LATE_GRACE_HOUR = NICU_DAY_GRACE_HOUR

# Manual Minimal Monitoring sheet dates (PUT .../on/{date}) are checked in
# dms_sheets.py (its CUTOFF_HOUR = 8). Unrelated to MML_LATE_GRACE_HOUR used by /today.


def _mml_sheet_date(boundary_hour: int = MML_LATE_GRACE_HOUR) -> str:
    now = clinical_now()
    sheet = now.date()
    if now.hour < max(0, min(23, int(boundary_hour))):
        sheet = sheet - timedelta(days=1)
    return sheet.isoformat()


def _mml_empty_payload(enrollment_id: str, record_date: str) -> dict:
    return {
        "id": None,
        "enrollment_id": enrollment_id,
        "nicu_day": None,
        "record_date": record_date,
        "submission_status": "empty",
        "entries_json": None,
    }


@app.get("/minimal-monitoring/{enrollment_id}/today", response_model=MinimalMonitoringDayOut)
def get_minimal_monitoring_today(
    enrollment_id: str,
    boundary_hour: int = MML_LATE_GRACE_HOUR,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Load today's scratchpad sheet. Does not create a row if none exists."""
    require_enrollment_access(enrollment_id, db, current_user)
    record_date = _mml_sheet_date(boundary_hour)
    record = (
        db.query(MinimalMonitoringDayLog)
        .filter(
            MinimalMonitoringDayLog.enrollment_id == enrollment_id,
            MinimalMonitoringDayLog.record_date == record_date,
        )
        .first()
    )
    if not record:
        return _mml_empty_payload(enrollment_id, record_date)
    return record


@app.get("/minimal-monitoring/{enrollment_id}/helper1-resp-autofill/{on_date}")
def get_minimal_monitoring_helper1_resp_autofill(
    enrollment_id: str,
    on_date: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Daily 5.2.A union/maxima for Helper 2 respiratory #3–#5 (calendar date)."""
    require_enrollment_access(enrollment_id, db, current_user)
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", on_date or ""):
        raise HTTPException(status_code=400, detail="on_date must be YYYY-MM-DD")
    return _mml_helper1_resp_autofill(db, enrollment_id, on_date)


@app.get("/minimal-monitoring/{enrollment_id}/latest-weight-kg/{as_of_date}")
def get_minimal_monitoring_latest_weight_kg(
    enrollment_id: str,
    as_of_date: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Most recent DMS 5.7.A Weight (growth_a) reading on or before
    as_of_date, scanning every day's entries_json admission-wide -- weight
    is logged on a 12h/24h cadence, not necessarily every single NICU day,
    so "today's own row" alone isn't enough (same reasoning as Form H's
    admission-wide lowest-vital/highest-value prefills, just parameterized
    by a caller-supplied cutoff date here instead of scanning to the
    present). Used by Helper 4's ml/kg/day feed-volume calculation, which
    needs "the baby's weight as of this NICU day," not "as of today."

    DMS itself stores the entered value as GRAMS (`weight_g` in
    entries_json -- matches how weight is actually charted at the
    bedside, e.g. "1250", not a decimal-kg entry), converted to kg here
    before returning, so every downstream consumer of this endpoint
    keeps working in kg without needing to know DMS's own storage unit.
    """
    require_enrollment_access(enrollment_id, db, current_user)
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", as_of_date or ""):
        raise HTTPException(status_code=400, detail="as_of_date must be YYYY-MM-DD")
    rows = (
        db.query(MinimalMonitoringDayLog)
        .filter(MinimalMonitoringDayLog.enrollment_id == enrollment_id)
        .all()
    )
    best_key = None
    best_value = None
    for row in rows:
        if not row.entries_json:
            continue
        try:
            parsed = json.loads(row.entries_json) if isinstance(row.entries_json, str) else row.entries_json
        except (TypeError, ValueError):
            continue
        block = (parsed or {}).get("growth_a")
        if not isinstance(block, list):
            continue
        for entry in block:
            if not isinstance(entry, dict):
                continue
            raw_date = entry.get("date") or row.record_date
            entry_date = str(raw_date)[:10] if raw_date else None
            if not entry_date or entry_date > as_of_date:
                continue
            raw_val = entry.get("weight_g")
            if raw_val in (None, ""):
                continue
            try:
                val = float(raw_val) / 1000.0
            except (TypeError, ValueError):
                continue
            key = (entry_date, entry.get("time") or "")
            if best_key is None or key > best_key:
                best_key = key
                best_value = val
    return {"weight_kg": best_value, "date": best_key[0] if best_key else None}


@app.get("/minimal-monitoring/{enrollment_id}/helper1-oxygen-days")
def get_minimal_monitoring_helper1_oxygen_days(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Form J day list: Helper 1 (DMS) sheets with respiratory readings.

    supp_o2 is true when FiO₂ in that sheet window is above 21%.
    """
    require_enrollment_access(enrollment_id, db, current_user)
    return _helper1_oxygen_days(db, enrollment_id)


@app.get("/minimal-monitoring/{enrollment_id}/sheet-dates")
def get_minimal_monitoring_sheet_dates(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """DMS date list: open (new readings), correction (edit / remove only) or
    closed, with the reason (dms_sheets.py)."""
    require_enrollment_access(enrollment_id, db, current_user)
    return {"dates": dms_sheets.sheet_dates(db, enrollment_id, clinical_now())}


@app.get("/minimal-monitoring/{enrollment_id}/on/{on_date}", response_model=MinimalMonitoringDayOut)
def get_minimal_monitoring_on_date(
    enrollment_id: str,
    on_date: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Load the Minimal Monitoring sheet for a specific calendar date
    (YYYY-MM-DD). Used by Helper Form 2 to see whether that NICU day had
    any 5.1.B fluid-bolus entries. Does not create a row if none exists."""
    require_enrollment_access(enrollment_id, db, current_user)
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", on_date or ""):
        raise HTTPException(status_code=400, detail="on_date must be YYYY-MM-DD")
    record = (
        db.query(MinimalMonitoringDayLog)
        .filter(
            MinimalMonitoringDayLog.enrollment_id == enrollment_id,
            MinimalMonitoringDayLog.record_date == on_date,
        )
        .first()
    )
    if not record:
        return _mml_empty_payload(enrollment_id, on_date)
    return record


# DMS entry blocks (MinimalMonitoringLog.jsx BLOCK_TO_SECTION) that can be
# marked "Not required today".
DMS_BLOCK_KEYS = frozenset({
    "cv_a", "cv_a_temp", "cv_b", "cv_c", "cv_d", "resp_a", "resp_b", "resp_c", "resp_d",
    "met_a", "met_b", "gi_a", "gi_b", "neuro_a", "neuro_b", "heme_a", "growth_a",
})


def _upsert_minimal_monitoring_for_date(
    enrollment_id: str,
    record_date: str,
    data: MinimalMonitoringDayCreate,
    db: Session,
    corrections_only: bool = False,
) -> MinimalMonitoringDayLog:
    """Upsert one calendar-date scratchpad row (shared by /today and /on/{date}).
    corrections_only: an earlier sheet, where a save may not add readings."""
    refuse_after_stay(db, enrollment_id, on_date=record_date)
    payload = data.model_dump(exclude_unset=True)
    deleted_entry_ids = payload.pop("deleted_entry_ids", None)
    payload["enrollment_id"] = enrollment_id
    payload["record_date"] = record_date
    if "not_required_blocks" in payload:
        payload["not_required_blocks"] = sorted(
            {b for b in payload["not_required_blocks"] or [] if b in DMS_BLOCK_KEYS}
        ) or None
    if not payload.get("submission_status") or payload.get("submission_status") == "empty":
        payload["submission_status"] = "draft"
    if "saved_at" not in payload or payload.get("saved_at") is None:
        payload["saved_at"] = datetime.utcnow()

    record = (
        db.query(MinimalMonitoringDayLog)
        .filter(
            MinimalMonitoringDayLog.enrollment_id == enrollment_id,
            MinimalMonitoringDayLog.record_date == record_date,
        )
        .first()
    )
    # What this sheet already holds = its own record + the next date's record:
    # older builds stored the 00:00-07:59 readings under the next calendar date,
    # and the web sends them back with this sheet's save. Without the next
    # record, a correction on an older sheet was refused as a "new reading"
    # and the page stayed "unsaved" (PI 2026-12-06, B/O Meena 29/11).
    try:
        next_ymd = (datetime.strptime(record_date, "%Y-%m-%d") + timedelta(days=1)).strftime("%Y-%m-%d")
    except (TypeError, ValueError):
        next_ymd = None
    next_record = (
        db.query(MinimalMonitoringDayLog)
        .filter(
            MinimalMonitoringDayLog.enrollment_id == enrollment_id,
            MinimalMonitoringDayLog.record_date == next_ymd,
        )
        .first()
    ) if next_ymd and "entries_json" in payload else None
    sheet_saved = dms_sheets.combine_stored(record.entries_json if record else None,
                                            next_record.entries_json if next_record else None)
    late = entries_after_death(stay_end(db, enrollment_id), record_date, payload.get("entries_json"),
                               record.entries_json if record else None)
    if late:
        raise HTTPException(status_code=422, detail=f"A reading at {late[0]} is after the time of death. "
                                                    "Correct its time or remove it.")
    if "entries_json" in payload:
        _br = db.query(BirthResuscitation).filter(BirthResuscitation.enrollment_id == enrollment_id).first()
        wrong = dms_sheets.misplaced_readings(record_date, payload["entries_json"], sheet_saved,
                                              _br.date_of_birth if _br else None,
                                              _br.time_of_birth if _br else None)
        if wrong:
            raise HTTPException(status_code=422, detail=" ".join(wrong))
        ahead = dms_sheets.future_readings(record_date, payload["entries_json"], sheet_saved, clinical_now())
        if ahead:
            raise HTTPException(status_code=422, detail=(
                f"A reading at {ahead[0]} has not happened yet. Enter it when that time comes, "
                "or correct its time."))
    if corrections_only and "entries_json" in payload:
        added = dms_sheets.new_readings(sheet_saved, payload["entries_json"])
        if added:
            raise HTTPException(status_code=422, detail=(
                "An earlier sheet takes corrections only: edit or remove a saved reading. "
                "Enter a new reading on today's sheet."))
    if record:
        if "entries_json" in payload:
            payload["entries_json"] = merge_mml_entries_json(
                record.entries_json, payload.get("entries_json"), deleted_entry_ids,
            )
        for key, value in payload.items():
            if key == "enrollment_id":
                continue
            if hasattr(record, key):
                setattr(record, key, value)
        _sync_helper3_transfusions_from_minimal_monitoring(
            db, enrollment_id, record_date, record.entries_json
        )
        sync_fio2_auc_from_minimal_monitoring(
            db, enrollment_id, record_date, record.entries_json
        )
        db.commit()
        db.refresh(record)
        return record

    col_keys = {c.name for c in MinimalMonitoringDayLog.__table__.columns}
    create_data = {k: v for k, v in payload.items() if k in col_keys}
    record = MinimalMonitoringDayLog(**create_data)
    db.add(record)
    _sync_helper3_transfusions_from_minimal_monitoring(
        db, enrollment_id, record_date, record.entries_json
    )
    sync_fio2_auc_from_minimal_monitoring(
        db, enrollment_id, record_date, record.entries_json
    )
    db.commit()
    db.refresh(record)
    return record


@app.put("/minimal-monitoring/{enrollment_id}/today", response_model=MinimalMonitoringDayOut)
def upsert_minimal_monitoring_today(
    enrollment_id: str,
    data: MinimalMonitoringDayCreate,
    boundary_hour: int = MML_LATE_GRACE_HOUR,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Upsert today's scratchpad (legacy /today clients). Always editable."""
    require_enrollment_access(enrollment_id, db, current_user)
    record_date = _mml_sheet_date(boundary_hour)
    return _upsert_minimal_monitoring_for_date(enrollment_id, record_date, data, db)


@app.put("/minimal-monitoring/{enrollment_id}/on/{on_date}", response_model=MinimalMonitoringDayOut)
def upsert_minimal_monitoring_on_date(
    enrollment_id: str,
    on_date: str,
    data: MinimalMonitoringDayCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Upsert the nurse-selected calendar sheet (DMS date dropdown). Earlier
    sheets take corrections only (dms_sheets.py)."""
    require_enrollment_access(enrollment_id, db, current_user)
    if not re.match(r"^\d{4}-\d{2}-\d{2}$", on_date or ""):
        raise HTTPException(status_code=400, detail="on_date must be YYYY-MM-DD")
    mode = dms_sheets.check_sheet(db, enrollment_id, on_date, clinical_now())
    return _upsert_minimal_monitoring_for_date(enrollment_id, on_date, data, db,
                                               corrections_only=mode == "correction")
# ============================================================================
# FORM H  -  CRANIAL USG ENDPOINTS
# Add these to main.py
#
# REQUIRED IMPORTS (add to top of main.py):
#   from models import CranialUSGRecord
#   from schemas import CranialUSGCreate, CranialUSGSubmit
# ============================================================================

@app.get("/form-h/{enrollment_id}/helper2-neuro-flags")
def get_form_h_helper2_neuro_flags(
    enrollment_id: str,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Read-only: has Helper 2 (the Resp/CV/Neuro daily log) ever flagged
    IVH or cPVL for this baby? Used by Form F (Cranial USG, routes below
    are literally named "/form-h/" for historical reasons — this IS Form F,
    not the real Form H/NeonatalMorbidities) to gate its own completion
    status: once Helper 2 flags either finding, Form F should not count
    as complete until at least one scan entry is on record — that's the
    whole point of the daily-log flag existing (2026-09 workflow fix).

    This is a display/gating signal only, never written anywhere. It is
    NOT the same mechanism as get_neuro_prefill, which used to also feed
    Form H's own ivh_present/pvl_present fields from this same day log —
    that was retired 2026-09 in favour of Form F being the sole source
    for those two Form H fields (see get_neuro_prefill's docstring)."""
    require_enrollment_access(enrollment_id, db, current_user)

    logs = (
        db.query(RespCVNeuroDayLog)
        .filter(RespCVNeuroDayLog.enrollment_id == enrollment_id)
        .all()
    )

    def any_day(attr):
        return any(getattr(l, attr) is True for l in logs)

    return {
        "ivh_flagged": "Yes" if any_day("ivh") else "No",
        "cpvl_flagged": "Yes" if any_day("cpvl_confirmed") else "No",
    }


# Form F saves send the page's whole scan list, which replaces the saved one.
# A page that never got the saved scans (load failed, still loading, opened
# before a colleague or another tab saved) used to wipe them without a word
# (01-B-001 / 01-B-006, 2026-12-15). These two fields come from the page and
# are not columns: base_updated_at = updated_at of the record the page loaded,
# allow_clear_scans = the user deleted the last scan on purpose.
FORM_F_CLIENT_ONLY = {"base_updated_at", "allow_clear_scans"}


def _naive(dt):
    return dt.replace(tzinfo=None) if dt is not None and dt.tzinfo else dt


def form_f_write_conflict(record, sent: dict, is_post: bool):
    """Reason to refuse this Form F save with 409, or None."""
    if record is None:
        return None
    saved = record.scan_entries or []
    base = sent.get("base_updated_at")
    if base and record.updated_at is not None:
        try:
            b = datetime.fromisoformat(str(base).replace("Z", "+00:00"))
        except ValueError:
            b = None
        if b is not None and _naive(b) != _naive(record.updated_at):
            return ("Form F was changed on another screen since this page was opened. "
                    "Reload the page to see the latest scans, then make your change again.")
    if is_post and not base and saved and sent.get("scan_entries") != saved:
        # The page believed there was no Form F yet, so it never saw these scans.
        return ("Form F already has saved scans that this page has not loaded. "
                "Reload the page, then make your change again.")
    if ("scan_entries" in sent and saved and not (sent.get("scan_entries") or [])
            and not sent.get("allow_clear_scans")):
        return (f"This save would remove all {len(saved)} saved scans. Reload Form F; "
                "to remove scans, delete them one by one.")
    return None


#  -  POST  -  create or upsert  -
@app.post("/form-h/")
def create_form_h(
    data:         CranialUSGCreate,
    db:           Session = Depends(get_db),
    current_user: User    = Depends(get_current_user),
):
    require_enrollment_access(data.enrollment_id, db, current_user)

    existing = (
        db.query(CranialUSGRecord)
        .filter(CranialUSGRecord.enrollment_id == data.enrollment_id)
        .first()
    )
    if existing:
        sent = data.model_dump(exclude_unset=True)
        conflict = form_f_write_conflict(existing, sent, is_post=True)
        if conflict:
            raise HTTPException(status_code=409, detail=conflict)
        for key, value in sent.items():
            if hasattr(existing, key) and key not in FORM_F_CLIENT_ONLY:
                setattr(existing, key, value)
        db.commit()
        db.refresh(existing)
        return existing

    record = CranialUSGRecord(**data.model_dump(exclude=FORM_F_CLIENT_ONLY))
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


#  -  GET  -  load by enrollment_id  - 
@app.get("/form-h/{enrollment_id}")
def get_form_h(
    enrollment_id: str,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(CranialUSGRecord)
        .filter(CranialUSGRecord.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Form H not found")
    return record


#  -  PUT  -  full update  - 
@app.put("/form-h/{enrollment_id}")
def update_form_h(
    enrollment_id: str,
    data:          CranialUSGCreate,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(CranialUSGRecord)
        .filter(CranialUSGRecord.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Form H not found  -  use POST to create")

    sent = data.model_dump(exclude_unset=True)
    conflict = form_f_write_conflict(record, sent, is_post=False)
    if conflict:
        raise HTTPException(status_code=409, detail=conflict)
    for key, value in sent.items():
        if hasattr(record, key) and key != "enrollment_id" and key not in FORM_F_CLIENT_ONLY:
            setattr(record, key, value)

    db.commit()
    db.refresh(record)
    return record


#  -  PATCH  -  submit and lock  - 
@app.patch("/form-h/{enrollment_id}/submit")
def submit_form_h(
    enrollment_id: str,
    data:          CranialUSGSubmit,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(CranialUSGRecord)
        .filter(CranialUSGRecord.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Form H not found")

    # Update all fields from payload, then lock
    for key, value in data.model_dump(exclude_unset=True).items():
        if hasattr(record, key) and key != "enrollment_id":
            setattr(record, key, value)

    record.submission_status = "submitted"
    db.commit()
    db.refresh(record)
    return {"message": "Form H submitted and locked", "status": "submitted"}


# ============================================================================
# FORM K  -  MRI Brain Assessment Endpoints
# ============================================================================

def _mri_item1_from_allocation(db, enrollment_id: str, payload: dict) -> dict:
    """Form L item 1 is set by the MRI allocation at 34 weeks PMA (PI 2026-12-22): a
    save never changes it (before allocation it stays empty)."""
    from mri_allocation import allocation_for
    a = allocation_for(db, enrollment_id)
    if "selected_for_mri" in payload or a is not None:
        payload["selected_for_mri"] = bool(a.selected) if a is not None else None
    return payload


@app.post("/form-k", response_model=MRIBrainOut)
@versioned
def create_form_k(
    data:         MRIBrainCreate,
    db:           Session = Depends(get_db),
    current_user: User    = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(data.enrollment_id, db, current_user)
    guard_form_save(db, MRIBrainAssessment, data.enrollment_id, row_base, "Form K", data=data, user=current_user)

    allowed = set(MRIBrainAssessment.__table__.columns.keys()) - {
        "id", "created_at", "updated_at", "submitted_at", "submitted_by",
    }
    # Full dump (not exclude_unset) so empty/cleared fields overwrite stale DB values
    payload = {k: v for k, v in data.model_dump().items() if k in allowed}
    payload = _mri_item1_from_allocation(db, data.enrollment_id, payload)

    existing = (
        db.query(MRIBrainAssessment)
        .filter(MRIBrainAssessment.enrollment_id == data.enrollment_id)
        .first()
    )
    if existing:
        for key, value in payload.items():
            if key == "enrollment_id":
                continue
            setattr(existing, key, value)
        db.commit()
        db.refresh(existing)
        return existing

    record = MRIBrainAssessment(**payload)
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


@app.get("/form-k/{enrollment_id}", response_model=MRIBrainOut)
@versioned
def get_form_k(
    enrollment_id: str,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(MRIBrainAssessment)
        .filter(MRIBrainAssessment.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Form L not found")
    return record


@app.put("/form-k/{enrollment_id}", response_model=MRIBrainOut)
@versioned
def update_form_k(
    enrollment_id: str,
    data:          MRIBrainCreate,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    require_enrollment_access(enrollment_id, db, current_user)
    guard_form_save(db, MRIBrainAssessment, enrollment_id, row_base, "Form K", data=data, user=current_user)
    record = (
        db.query(MRIBrainAssessment)
        .filter(MRIBrainAssessment.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Form L not found ? use POST to create")

    allowed = set(MRIBrainAssessment.__table__.columns.keys()) - {
        "id", "created_at", "updated_at", "submitted_at", "submitted_by", "enrollment_id",
    }
    payload = {k: v for k, v in data.model_dump().items() if k in allowed}
    payload = _mri_item1_from_allocation(db, enrollment_id, payload)
    for key, value in payload.items():
        setattr(record, key, value)

    db.commit()
    db.refresh(record)
    return record


@app.patch("/form-k/{enrollment_id}/submit")
def submit_form_k(
    enrollment_id: str,
    data:          MRIBrainSubmit,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(MRIBrainAssessment)
        .filter(MRIBrainAssessment.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Form L not found")

    for key, value in _mri_item1_from_allocation(db, enrollment_id, data.model_dump(exclude_unset=True)).items():
        if hasattr(record, key) and key != "enrollment_id":
            setattr(record, key, value)

    record.submission_status = "submitted"
    db.commit()
    db.refresh(record)
    return {"message": "Form L submitted and locked", "status": "submitted"}


# ============================================================================
# FORM L  -  Blender Data & Study Summary Endpoints
# ============================================================================

_FORM_M_FROZEN = "Form M is frozen. Blender Data is not filled by any site."


def _reject_frozen_form_m():
    raise HTTPException(status_code=403, detail=_FORM_M_FROZEN)


@app.post("/form-l", response_model=BlenderSummaryOut)
@versioned
def create_form_l(
    data:         BlenderSummaryCreate,
    db:           Session = Depends(get_db),
    current_user: User    = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    _reject_frozen_form_m()
    require_enrollment_access(data.enrollment_id, db, current_user)
    guard_form_save(db, BlenderStudySummary, data.enrollment_id, row_base, "Form L", data=data, user=current_user)

    allowed = set(BlenderStudySummary.__table__.columns.keys()) - {
        "id", "created_at", "updated_at", "submitted_at", "submitted_by",
    }
    payload = {k: v for k, v in data.model_dump().items() if k in allowed}
    # Normalize minute list length to 11 slots
    mins = payload.get("fio2_per_minute")
    if mins is None:
        payload["fio2_per_minute"] = [None] * 11
    elif isinstance(mins, list):
        padded = list(mins[:11]) + [None] * max(0, 11 - len(mins))
        payload["fio2_per_minute"] = padded

    existing = (
        db.query(BlenderStudySummary)
        .filter(BlenderStudySummary.enrollment_id == data.enrollment_id)
        .first()
    )
    if existing:
        for key, value in payload.items():
            if key == "enrollment_id":
                continue
            setattr(existing, key, value)
        db.commit()
        db.refresh(existing)
        return existing

    record = BlenderStudySummary(**payload)
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


@app.get("/form-l/{enrollment_id}", response_model=BlenderSummaryOut)
@versioned
def get_form_l(
    enrollment_id: str,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(BlenderStudySummary)
        .filter(BlenderStudySummary.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Form M not found")
    return record


@app.put("/form-l/{enrollment_id}", response_model=BlenderSummaryOut)
@versioned
def update_form_l(
    enrollment_id: str,
    data:          BlenderSummaryCreate,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
    row_base: Optional[str] = Depends(base_row_version),
):
    _reject_frozen_form_m()
    require_enrollment_access(enrollment_id, db, current_user)
    guard_form_save(db, BlenderStudySummary, enrollment_id, row_base, "Form L", data=data, user=current_user)
    record = (
        db.query(BlenderStudySummary)
        .filter(BlenderStudySummary.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Form M not found ? use POST to create")

    allowed = set(BlenderStudySummary.__table__.columns.keys()) - {
        "id", "created_at", "updated_at", "submitted_at", "submitted_by", "enrollment_id",
    }
    payload = {k: v for k, v in data.model_dump().items() if k in allowed}
    mins = payload.get("fio2_per_minute")
    if mins is None:
        payload["fio2_per_minute"] = [None] * 11
    elif isinstance(mins, list):
        payload["fio2_per_minute"] = list(mins[:11]) + [None] * max(0, 11 - len(mins))

    for key, value in payload.items():
        setattr(record, key, value)

    db.commit()
    db.refresh(record)
    return record


@app.patch("/form-l/{enrollment_id}/submit")
def submit_form_l(
    enrollment_id: str,
    data:          BlenderSummarySubmit,
    db:            Session = Depends(get_db),
    current_user:  User    = Depends(get_current_user),
):
    _reject_frozen_form_m()
    require_enrollment_access(enrollment_id, db, current_user)
    record = (
        db.query(BlenderStudySummary)
        .filter(BlenderStudySummary.enrollment_id == enrollment_id)
        .first()
    )
    if not record:
        raise HTTPException(status_code=404, detail="Form M not found")

    for key, value in data.model_dump(exclude_unset=True).items():
        if hasattr(record, key) and key != "enrollment_id":
            setattr(record, key, value)

    record.submission_status = "submitted"
    db.commit()
    db.refresh(record)
    return {"message": "Form M submitted and locked", "status": "submitted"}


# ============================================================================
# LOG OF ALL BIRTHS — completeness cross-check (see birth_log_matching.py)
# ============================================================================
from ga_log_link import birth_link_error
from birth_log_matching import added_from_log, match_birth_log_entry, refresh_birth_log_matches
from trial_dates import is_pre_trial, trial_start
from ga_log_status import attach_live_status as ga_attach_live_status

BIRTH_LOG_WRITE_FIELDS = set(BirthLogEntryCreate.model_fields.keys()) - {
    "site_name", "allow_duplicate_cr", "ga_check_id", "confirm_ga_mismatch"}
BIRTH_OUTCOMES = ("Live birth", "Stillbirth")   # PI 2026-12-01; blank = live birth


def _no_ppv_without_resuscitation(payload: dict) -> None:
    """Resuscitation required No means PPV required No (2026-12-28)."""
    if payload.get("resuscitation_required") is False:
        payload["ppv_required"] = False


def _require_birth_outcome(value) -> None:
    if value not in (None, "") and value not in BIRTH_OUTCOMES:
        raise HTTPException(status_code=422, detail="Birth outcome must be Live birth or Stillbirth.")


def _refuse_duplicate_cr(db, model, site_name, mother_uid, *, exclude_id=None,
                         date_of_birth=None, match_dob=False, birth_order=None,
                         allow=False, override_hint=""):
    """CR number is optional, but one already logged at this site is refused
    with a 409 unless the user confirmed a separate record (PI 2026-09-28).
    mother_uid is encrypted, so the site's rows are compared in Python."""
    if allow or not normalize_cr(mother_uid) or not site_name:
        return
    rows = db.query(model).filter(model.site_name == site_name).all()
    dup = find_duplicate(rows, mother_uid, exclude_id=exclude_id,
                         date_of_birth=date_of_birth, match_dob=match_dob,
                         birth_order=birth_order)
    if dup:
        when = getattr(dup, "check_date", None) or getattr(dup, "date_of_birth", None)
        when_txt = f" on {when.strftime('%d-%m-%Y')}" if when else ""
        raise HTTPException(
            status_code=409,
            detail=f"Duplicate: CR number {mother_uid} is already logged at {site_name}{when_txt} "
                   f"(entry #{dup.id}). Edit that entry instead{override_hint}.",
        )


def _ga_entry_for_birth(db, ga_check_id, site_name, birth_order):
    """The Gestation Log row a new birth is added from (ga_log_link.birth_link_error)."""
    entry = db.query(GACheckEntry).filter(GACheckEntry.id == ga_check_id).first()
    others = db.query(BirthLogEntry.id, BirthLogEntry.birth_order).filter(
        BirthLogEntry.ga_check_id == ga_check_id).all() if entry else []
    err = birth_link_error(ga_check_id, entry, site_name, birth_order, others)
    if err:
        raise HTTPException(status_code=err[0], detail=err[1])
    return entry


GA_REASON_FIELDS = ("gestation_weeks", "gestation_days", "date_of_birth", "mother_uid")


def _require_ga_mismatch_reason(db, site_name, values: dict, ga_check_id, before: dict | None = None):
    """Gestation at birth typed in the Log of All Births vs the Gestation Log check
    plus one day per calendar day since (PI 2026-12-17). A difference either way
    needs a reason to save (422 otherwise); the BIRTH_GA_MISMATCH data query is
    raised anyway so the scientist can check the reason. A reason is cleared when
    the gestation agrees. An edit that changes none of the fields the check uses
    keeps an older entry's state (entries saved before reasons were asked)."""
    from ga_birth_check import ga_mismatch, log_rows
    m = ga_mismatch(log_rows(db, site_name), site_name, values.get("mother_uid"), values.get("date_of_birth"),
                    values.get("gestation_weeks"), values.get("gestation_days"), ga_check_id)
    reason = (values.get("ga_mismatch_reason") or "").strip()
    if not m:
        values["ga_mismatch_reason"] = None
        return
    values["ga_mismatch_reason"] = reason or None
    if reason:
        return
    if before is not None and all(_ga_same(before.get(k), values.get(k)) for k in GA_REASON_FIELDS):
        return
    raise HTTPException(status_code=422, detail=(
        f"{m['message']} Enter the reason in the box under the gestation to save; "
        "the scientist will be asked to check it."))


def _ga_same(a, b):
    from datetime import date as _date
    if isinstance(a, _date) and isinstance(b, str):
        return a.isoformat() == b[:10]
    if isinstance(b, _date) and isinstance(a, str):
        return b.isoformat() == a[:10]
    return (a if a not in ("",) else None) == (b if b not in ("",) else None)


def _mark_cr_pending(record):
    record.cr_pending = not normalize_cr(record.mother_uid)
    if isinstance(record, BirthLogEntry):
        record.pre_trial = is_pre_trial(record.date_of_birth, record.created_at)
        if not hasattr(record, "match_checked"):
            record.match_checked = None
    return record


@app.post("/birth-log/", response_model=BirthLogEntryOut)
def create_birth_log_entry(
    data: BirthLogEntryCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    site_name = data.site_name
    if not is_global(current_user):
        site_name = current_user.site_name
    if not site_name:
        raise HTTPException(status_code=422, detail="site_name is required")

    payload = {k: v for k, v in data.model_dump().items() if k in BIRTH_LOG_WRITE_FIELDS}
    _no_ppv_without_resuscitation(payload)
    _require_birth_outcome(payload.get("birth_outcome"))
    require_plausible_gestation(payload.get("gestation_weeks"), payload.get("gestation_days"))
    require_valid_identity(site_name, payload)
    _refuse_duplicate_cr(db, BirthLogEntry, site_name, payload.get("mother_uid"),
                         date_of_birth=payload.get("date_of_birth"), match_dob=True,
                         birth_order=payload.get("birth_order"),
                         allow=bool(data.allow_duplicate_cr),
                         override_hint=", set the Birth order for a twin/triplet/quadruplet, "
                                       "or tick 'This is a genuinely separate record'")
    if data.ga_check_id is not None:
        _ga_entry_for_birth(db, data.ga_check_id, site_name, payload.get("birth_order"))
    _require_ga_mismatch_reason(db, site_name, payload, data.ga_check_id)
    record = BirthLogEntry(**payload, site_name=site_name, entered_by=current_user.username,
                           ga_check_id=data.ga_check_id)

    match = match_birth_log_entry(
        db, site_name, record.mother_uid, record.mother_name,
        record.gestation_weeks, record.gestation_days,
        date_of_birth=record.date_of_birth,
        birth_order=record.birth_order,
    )
    added_from_log(match, record.ga_check_id)
    record.matched_screening_id = match["matched_screening_id"]
    record.matched_enrollment_id = match["matched_enrollment_id"]
    record.match_status = match["match_status"]
    record.ga_log_missing = match["ga_log_missing"]

    db.add(record)
    db.commit()
    db.refresh(record)
    return record


@app.put("/birth-log/{entry_id}", response_model=BirthLogEntryOut)
def update_birth_log_entry(
    entry_id: int,
    data: BirthLogEntryCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    record = db.query(BirthLogEntry).filter(BirthLogEntry.id == entry_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="Birth log entry not found")
    if not is_global(current_user) and record.site_name != current_user.site_name:
        raise HTTPException(status_code=403, detail="Not authorized for this site")

    payload = {k: v for k, v in data.model_dump().items() if k in BIRTH_LOG_WRITE_FIELDS}
    _no_ppv_without_resuscitation(payload)
    _require_birth_outcome(payload.get("birth_outcome"))
    require_plausible_gestation(payload.get("gestation_weeks"), payload.get("gestation_days"))
    require_valid_identity(record.site_name, payload,
                           stored_values(record, ("mother_uid", "mother_name", "husband_name")))
    _refuse_duplicate_cr(db, BirthLogEntry, record.site_name, payload.get("mother_uid"),
                         exclude_id=record.id, date_of_birth=payload.get("date_of_birth"), match_dob=True,
                         birth_order=payload.get("birth_order"),
                         allow=bool(data.allow_duplicate_cr),
                         override_hint=", set the Birth order for a twin/triplet/quadruplet, "
                                       "or tick 'This is a genuinely separate record'")
    if "ga_mismatch_reason" not in data.model_fields_set:   # older page / tablet: keep the saved reason
        payload.pop("ga_mismatch_reason", None)
    before = {k: getattr(record, k, None) for k in GA_REASON_FIELDS}
    merged = {**{k: getattr(record, k, None) for k in GA_REASON_FIELDS + ("ga_mismatch_reason",)}, **payload}
    _require_ga_mismatch_reason(db, record.site_name, merged, record.ga_check_id, before=before)
    payload["ga_mismatch_reason"] = merged["ga_mismatch_reason"]
    for key, value in payload.items():
        setattr(record, key, value)

    match = match_birth_log_entry(
        db, record.site_name, record.mother_uid, record.mother_name,
        record.gestation_weeks, record.gestation_days,
        date_of_birth=record.date_of_birth,
        birth_order=record.birth_order,
    )
    added_from_log(match, record.ga_check_id)
    record.matched_screening_id = match["matched_screening_id"]
    record.matched_enrollment_id = match["matched_enrollment_id"]
    record.match_status = match["match_status"]
    record.ga_log_missing = match["ga_log_missing"]

    db.commit()
    db.refresh(record)
    return record


def _birth_log_sites(db, current_user, site):
    """Sites whose birth-log matches a read should refresh."""
    if not is_global(current_user):
        return [current_user.site_name]
    if site:
        return [site]
    return [r[0] for r in db.query(BirthLogEntry.site_name).distinct().all()]


@app.get("/birth-log/", response_model=List[BirthLogEntryOut])
def list_birth_log_entries(
    site: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = db.query(BirthLogEntry)
    if not is_global(current_user):
        query = query.filter(BirthLogEntry.site_name == current_user.site_name)
    elif site:
        query = query.filter(BirthLogEntry.site_name == site)
    refresh_birth_log_matches(db, _birth_log_sites(db, current_user, site))
    records = query.order_by(BirthLogEntry.date_of_birth.desc().nulls_last(), BirthLogEntry.id.desc()).all()
    from birth_log_matching import checked_possible_matches
    checked = checked_possible_matches(db)

    out = []
    from site_hours import outside_hours, outside_hours_reason
    for r in records:
        _mark_cr_pending(r)
        r.match_checked = checked.get(r.id) if r.match_status == "possible_match" else None
        # Site enrolment hours (site_hours.py, PI 2026-12-01): shown, never stored
        r.outside_enrolment_hours = (r.birth_outcome != "Stillbirth"
                                     and outside_hours(r.site_name, r.time_of_birth))
        r.enrolment_hours_reason = outside_hours_reason(r.site_name) if r.outside_enrolment_hours else None
        if not can_view_pii_for_site(current_user, r.site_name):
            r.mother_uid = None
            r.mother_name = None
            r.husband_name = None
        out.append(r)
    return out


@app.get("/birth-log/alerts")
def get_birth_log_alerts(
    site: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """GA-eligible (25w0d-31w6d) births needing attention — the
    completeness cross-check the paper 'Log of All Births' CRF exists
    for, computed automatically instead of relying on a hand-ticked
    column. Includes any entry with EITHER badge condition: Form A
    missing (match_status='in_range_no_match'), a name-only link to verify
    (match_status='possible_match') OR no Gestation Log entry
    at all (ga_log_missing=True, which can also be true on an otherwise-
    matched entry — see birth_log_matching.py's module docstring)."""
    refresh_birth_log_matches(db, _birth_log_sites(db, current_user, site))
    query = db.query(BirthLogEntry).filter(
        (BirthLogEntry.match_status.in_(["in_range_no_match", "possible_match"]))
        | (BirthLogEntry.ga_log_missing.is_(True))
    )
    # Only births from the trial start count as alerts (PI 2026-10-14).
    query = query.filter(
        func.coalesce(BirthLogEntry.date_of_birth, func.date(BirthLogEntry.created_at)) >= trial_start()
    )
    if not is_global(current_user):
        query = query.filter(BirthLogEntry.site_name == current_user.site_name)
    elif site:
        query = query.filter(BirthLogEntry.site_name == site)
    records = query.order_by(BirthLogEntry.date_of_birth.desc().nulls_last()).all()
    # a possible match the site checked (different woman) is no longer an alert
    from birth_log_matching import checked_possible_matches
    checked = checked_possible_matches(db)
    records = [r for r in records if not (r.match_status == "possible_match" and r.id in checked
                                          and not r.ga_log_missing)]
    # A stillbirth is not a trial birth; a birth outside the site's enrolment
    # hours (site_hours.py) is not a missed Form A -- PI 2026-12-01.
    from site_hours import outside_hours
    records = [r for r in records if r.birth_outcome != "Stillbirth"]
    records = [r for r in records if not (r.match_status == "in_range_no_match" and not r.ga_log_missing
                                          and outside_hours(r.site_name, r.time_of_birth))]

    can_view = lambda r: can_view_pii_for_site(current_user, r.site_name)
    return [
        {
            "id": r.id,
            "site_name": r.site_name,
            "match_status": r.match_status,
            "ga_log_missing": r.ga_log_missing,
            "mother_uid": r.mother_uid if can_view(r) else None,
            "mother_name": r.mother_name if can_view(r) else None,
            "date_of_birth": r.date_of_birth.isoformat() if r.date_of_birth else None,
            "gestation_weeks": r.gestation_weeks,
            "gestation_days": r.gestation_days,
        }
        for r in records
    ]


# ============================================================================
# GA CHECK LOG — near-zero-friction live pre-screening capture (see ga_check.py)
# ============================================================================
from ga_check import classify_eligibility, ga_check_name_parts
from ga_log_link import link_screening_to_log, link_log_to_screening
from pregnancy_followup import consent_change_error, followup_errors, ga_today_days

GA_CHECK_WRITE_FIELDS = set(GACheckEntryCreate.model_fields.keys()) - {"site_name", "allow_duplicate_cr"}


def _normalize_ga_check_payload(payload: dict) -> dict:
    """Unknown/Unreliable and IUFD must not keep method or gestation."""
    ga_check_name_parts(payload)
    if payload.get("ga_source") != "Reliable":
        payload["gestation_method"] = None
        payload["gestation_weeks"] = None
        payload["gestation_days"] = None
    if payload.get("found_iufd"):
        payload["ga_source"] = None
        payload["gestation_method"] = None
        payload["gestation_weeks"] = None
        payload["gestation_days"] = None
    if not payload.get("identification_type"):
        payload["identification_type"] = "Checked at triage"
    return payload


@app.post("/ga-check/", response_model=GACheckEntryOut)
def create_ga_check_entry(
    data: GACheckEntryCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    site_name = data.site_name
    if not is_global(current_user):
        site_name = current_user.site_name
    if not site_name:
        raise HTTPException(status_code=422, detail="site_name is required")

    payload = _normalize_ga_check_payload(
        {k: v for k, v in data.model_dump().items() if k in GA_CHECK_WRITE_FIELDS}
    )
    require_plausible_gestation(payload.get("gestation_weeks"), payload.get("gestation_days"))
    require_valid_identity(site_name, payload)
    _refuse_duplicate_cr(db, GACheckEntry, site_name, payload.get("mother_uid"),
                         allow=bool(data.allow_duplicate_cr),
                         override_hint=", or tick 'New contact of the same woman' to log it again")
    record = GACheckEntry(
        **payload,
        site_name=site_name,
        entered_by=current_user.username,
        eligible=None if payload.get("found_iufd") else classify_eligibility(payload.get("gestation_weeks"), payload.get("ga_source")),
    )
    if not record.check_date:
        record.check_date = clinical_today()

    db.add(record)
    # Link an existing same-CR Form A (added before the log entry; ga_log_link.py)
    link_log_to_screening(db, record)
    db.commit()
    db.refresh(record)
    return record


@app.put("/ga-check/{entry_id}", response_model=GACheckEntryOut)
def update_ga_check_entry(
    entry_id: int,
    data: GACheckEntryCreate,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    record = db.query(GACheckEntry).filter(GACheckEntry.id == entry_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="GA check entry not found")
    if not is_global(current_user) and record.site_name != current_user.site_name:
        raise HTTPException(status_code=403, detail="Not authorized for this site")

    site_name = data.site_name
    if not is_global(current_user):
        site_name = current_user.site_name
    if not site_name:
        raise HTTPException(status_code=422, detail="site_name is required")

    payload = _normalize_ga_check_payload(
        {k: v for k, v in data.model_dump().items() if k in GA_CHECK_WRITE_FIELDS and k != "check_date"}
    )
    require_plausible_gestation(payload.get("gestation_weeks"), payload.get("gestation_days"))
    require_valid_identity(site_name, payload, stored_values(record, ("mother_uid", "mother_name")))
    _refuse_duplicate_cr(db, GACheckEntry, site_name, payload.get("mother_uid"), exclude_id=record.id,
                         allow=bool(data.allow_duplicate_cr),
                         override_hint=", or tick 'New contact of the same woman' to keep both")
    for key, value in payload.items():
        setattr(record, key, value)
    record.site_name = site_name
    record.eligible = None if payload.get("found_iufd") else classify_eligibility(
        payload.get("gestation_weeks"), payload.get("ga_source")
    )
    link_log_to_screening(db, record)
    db.commit()
    db.refresh(record)
    return record


def _attach_ga_live_status(db, records):
    """See ga_log_status.attach_live_status (must run before PII masking)."""
    ga_attach_live_status(db, records, clinical_today())
    # Pregnancy as now on the linked Form A (display only, PI 2026-10-29): twins
    # found after the triage check are corrected on Form A, never in the log.
    sids = {r.screening_id for r in records if r.screening_id}
    babies = dict(db.query(Screening.screening_id, Screening.number_of_fetuses)
                  .filter(Screening.screening_id.in_(sids)).all()) if sids else {}
    for r in records:
        r.form_a_babies = babies.get(r.screening_id)


@app.get("/ga-check/", response_model=List[GACheckEntryOut])
def list_ga_check_entries(
    site: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = db.query(GACheckEntry)
    if not is_global(current_user):
        query = query.filter(GACheckEntry.site_name == current_user.site_name)
    elif site:
        query = query.filter(GACheckEntry.site_name == site)
    records = query.order_by(GACheckEntry.check_date.desc().nulls_last(), GACheckEntry.id.desc()).all()
    _attach_ga_live_status(db, records)

    out = []
    for r in records:
        _mark_cr_pending(r)
        if not can_view_pii_for_site(current_user, r.site_name):
            r.mother_uid = None
            r.mother_name = None
            r.mother_first_name = None
            r.mother_surname = None
        out.append(r)
    return out


@app.patch("/ga-check/{entry_id}/link", response_model=GACheckEntryOut)
def link_ga_check_entry(
    entry_id: int,
    data: GACheckLinkRequest,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Called once the Form A screening the nurse continued into from a
    GA Check entry is actually saved -- closes the Box1(GA check)->Box5
    (eligible/screened) loop from this end, rather than relying on
    birth_log_matching's after-the-fact name/UID match (that one only
    fires at birth, this fires the moment the screening itself exists)."""
    record = db.query(GACheckEntry).filter(GACheckEntry.id == entry_id).first()
    if not record:
        raise HTTPException(status_code=404, detail="GA check entry not found")
    if not is_global(current_user) and record.site_name != current_user.site_name:
        raise HTTPException(status_code=403, detail="Not authorized for this site")

    record.continued_to_screening = True
    record.screening_id = data.screening_id
    db.commit()
    db.refresh(record)
    return record


@app.get("/ga-check/gap")
def get_ga_check_gap(
    site: str | None = None,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """Eligible (GA<32wk) GA Check entries never continued into a saved
    Form A -- the live-side completeness gap, catching a miss at triage
    instead of waiting for it to surface at birth in the Log of All Births."""
    # Eligible at the check (or newly reached 25 wk), no Form A, and still
    # pregnant within the window -- delivered / crossed 32 wk / overdue
    # entries no longer count (ga_log_status.py, PI 2026-10-14).
    query = db.query(GACheckEntry).filter(
        GACheckEntry.continued_to_screening == False,  # noqa: E712
        GACheckEntry.eligible.isnot(None),
    )
    if not is_global(current_user):
        query = query.filter(GACheckEntry.site_name == current_user.site_name)
    elif site:
        query = query.filter(GACheckEntry.site_name == site)
    records = query.order_by(GACheckEntry.check_date.desc().nulls_last()).all()
    _attach_ga_live_status(db, records)
    records = [r for r in records if r.in_gap]

    can_view = lambda r: can_view_pii_for_site(current_user, r.site_name)
    return [
        {
            "id": r.id,
            "site_name": r.site_name,
            "mother_uid": r.mother_uid if can_view(r) else None,
            "mother_name": r.mother_name if can_view(r) else None,
            "check_date": r.check_date.isoformat() if r.check_date else None,
            "gestation_weeks": r.gestation_weeks,
            "gestation_days": r.gestation_days,
        }
        for r in records
    ]