"""AFMC's staff pickers listed PGIMER's Shalini Dhiman (2026-12-22).

The first site-staff seed had "AFMC": ["Mannat Guliani", "Shalini Dhiman"].
When the seed was emptied for AFMC, only Mannat's AFMC row was marked stale,
and the seed only adds rows, so Shalini's AFMC row stayed active. Both
Completed by (/users/roster) and Screened by (/sites/AFMC/screeners) read
site_staff, so an AFMC user saw her. Start-up now deactivates that row.
"""

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

import main
from models import AuditLog, SiteStaff, User
from routers.staff import get_site_screeners
from staff_seed import DEFAULT_SITE_STAFF
from staff_service import (
    deactivate_stale_site_staff,
    seed_site_staff,
    strip_dr_from_site_staff,
    sync_site_staff_from_users,
)
from user_seed import DEFAULT_LOGIN_USERS


@pytest.fixture
def db():
    engine = create_engine(
        "sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool
    )
    User.__table__.create(engine)
    SiteStaff.__table__.create(engine)
    AuditLog.__table__.create(engine)
    s = sessionmaker(bind=engine)()
    try:
        yield s
    finally:
        s.close()
        engine.dispose()


def _old_database(db):
    """A database seeded by the first roster, then by today's seed."""
    for username, full_name, role, site in DEFAULT_LOGIN_USERS:
        db.add(User(username=username, hashed_password="x", role=role,
                    site_name=site, full_name=full_name, is_active=True))
    db.add(User(username="afmc.admin", hashed_password="x", role="site_scientist",
                site_name="AFMC", full_name=None, is_active=True))
    for name in ("Mannat Guliani", "Shalini Dhiman"):
        db.add(SiteStaff(site_name="AFMC", name=name, role="screener", is_active=True))
    db.add(SiteStaff(site_name="PGIMER", name="Dr. Shalini Dhiman", role="screener", is_active=True))
    db.commit()
    # Start-up order in main.py.
    strip_dr_from_site_staff(db)
    seed_site_staff(db)
    sync_site_staff_from_users(db)
    deactivate_stale_site_staff(db)


def _user(db, username):
    return db.query(User).filter_by(username=username).one()


def test_afmc_lists_no_other_site_staff(db):
    _old_database(db)
    afmc = _user(db, "afmc.admin")
    assert main.list_site_roster(enrollment_id=None, db=db, current_user=afmc) == []
    assert get_site_screeners("AFMC", db=db, current_user=afmc) == []


def test_pgimer_still_lists_shalini(db):
    _old_database(db)
    shalini = _user(db, "shalini.pgimer")
    roster = [r["full_name"] for r in main.list_site_roster(enrollment_id=None, db=db, current_user=shalini)]
    assert "Shalini Dhiman" in roster
    assert "Shalini Dhiman" in get_site_screeners("PGIMER", db=db, current_user=shalini)


def test_afmc_staff_appear_once_added(db):
    _old_database(db)
    db.add(User(username="asha.afmc", hashed_password="x", role="nurse",
                site_name="AFMC", full_name="Asha Test", is_active=True))
    db.add(SiteStaff(site_name="AFMC", name="Asha Test", role="screener", is_active=True))
    db.commit()
    afmc = _user(db, "afmc.admin")
    roster = [r["full_name"] for r in main.list_site_roster(enrollment_id=None, db=db, current_user=afmc)]
    assert roster == ["Asha Test"]
    assert get_site_screeners("AFMC", db=db, current_user=afmc) == ["Asha Test"]


def test_no_login_is_active_on_another_sites_roster(db):
    """Every seeded login's name is active only at that login's own site."""
    _old_database(db)
    home = {}
    for _, full_name, _, site in DEFAULT_LOGIN_USERS:
        home[full_name] = site or "PGIMER"  # nodal scientist sits under PGIMER
    for row in db.query(SiteStaff).filter(SiteStaff.is_active.is_(True)):
        if row.name in home:
            assert row.site_name == home[row.name], (row.site_name, row.name)


def test_afmc_seed_is_empty():
    assert DEFAULT_SITE_STAFF["AFMC"] == []


def test_older_named_afmc_login_reaches_both_lists(db):
    """A login made in Manage staff before the dropdown sync had no
    site_staff row, so it was missing from Screened by."""
    db.add(User(username="ravi.afmc", hashed_password="x", role="nurse",
                site_name="AFMC", full_name="Ravi Test", is_active=True))
    db.commit()
    _old_database(db)
    afmc = _user(db, "ravi.afmc")
    assert get_site_screeners("AFMC", db=db, current_user=afmc) == ["Ravi Test"]
    roster = [r["full_name"] for r in main.list_site_roster(enrollment_id=None, db=db, current_user=afmc)]
    assert roster == ["Ravi Test"]


def test_unnamed_and_inactive_logins_stay_off_lists(db):
    db.add(User(username="nurse_afmc", hashed_password="x", role="nurse",
                site_name="AFMC", full_name=None, is_active=True))
    db.add(User(username="old.afmc", hashed_password="x", role="nurse",
                site_name="AFMC", full_name="Old Test", is_active=False))
    db.add(User(username="pii.afmc", hashed_password="x", role="pii_officer",
                site_name="AFMC", full_name="Pii Test", is_active=True))
    db.commit()
    _old_database(db)
    afmc = _user(db, "afmc.admin")
    assert get_site_screeners("AFMC", db=db, current_user=afmc) == []


def test_sync_is_idempotent(db):
    _old_database(db)
    assert sync_site_staff_from_users(db) == 0


def test_sync_never_switches_a_removed_name_back_on(db):
    """2026-12-27: a name switched off on purpose stays off across restarts."""
    from models import SiteStaff, User
    from staff_service import sync_site_staff_from_users
    db.add(User(username="kept_off", full_name="Kept Off", role="nurse", site_name="GMCH-A", is_active=True,
                hashed_password="x"))
    db.add(SiteStaff(site_name="GMCH-A", name="Kept Off", role="screener", is_active=False))
    db.commit()
    sync_site_staff_from_users(db)
    rows = db.query(SiteStaff).filter(SiteStaff.site_name == "GMCH-A", SiteStaff.name == "Kept Off").all()
    assert len(rows) == 1 and rows[0].is_active is False
