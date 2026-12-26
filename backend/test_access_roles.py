"""Role rules (access hierarchy SOP 1 Oct 2026, PI 2026-10-15): read-only
roles, PTS3 limits, who sees participant identity, all-site scope."""
from types import SimpleNamespace

from fastapi import HTTPException

import deps
from pii_service import can_view_pii_for_site


def req(method, path):
    return SimpleNamespace(method=method, url=SimpleNamespace(path=path))


def user(role, site=None):
    return SimpleNamespace(role=role, site_name=site)


def refused(method, path, u):
    try:
        deps.refuse_role_restricted_request(req(method, path), u)
        return False
    except HTTPException as e:
        assert e.status_code == 403
        return True


def test_project_scientist_has_every_global_pi_right():
    """PI 2026-12-26: the Project Scientist has all the rights of the Global PI
    (was view-only from 2026-10-15)."""
    ps = user("project_scientist")
    assert deps.is_global(ps) and not deps.is_read_only(ps) and deps.is_central_analytics(ps)
    assert deps.is_superadmin(ps) and not deps.is_global_pi_account(ps)
    assert deps.is_global_pi_account(user("superadmin"))
    assert not refused("GET", "/screenings/", ps)
    for method, path in [("POST", "/screenings/"), ("PUT", "/birth-resuscitation/01-A-001"),
                         ("DELETE", "/screenings/5"), ("PUT", "/form-h/01-A-004"), ("POST", "/users/"),
                         ("POST", "/users/7/reset-password"), ("POST", "/admin/site-staff")]:
        assert not refused(method, path, ps), path
    assert not refused("POST", "/dashboard/ai-insights", ps)
    assert not refused("POST", "/pii/batch", ps)
    assert not refused("POST", "/auth/change-password", ps)


def test_tech_support_reads_records_but_no_reports_or_identity():
    ts = user("tech_support")
    assert deps.is_global(ts) and deps.is_read_only(ts) and not deps.is_central_analytics(ts)
    assert not refused("GET", "/birth-resuscitation/01-A-001", ts)
    assert not refused("GET", "/audit/", ts)
    assert refused("GET", "/dashboard/consort", ts)
    assert refused("GET", "/pii/screening/01-0017", ts)
    assert refused("GET", "/sae-report/01-A-001/3/document", ts)
    assert refused("POST", "/dashboard/ai-insights", ts)
    assert refused("PUT", "/screenings/3", ts)


def test_editing_roles_unaffected():
    for role, site in [("superadmin", None), ("site_pi", "PGIMER"), ("site_scientist", "PGIMER"), ("nurse", "PGIMER")]:
        u = user(role, site)
        assert not deps.is_read_only(u)
        assert not refused("POST", "/screenings/", u)
        assert not refused("GET", "/dashboard/data-quality", u)


def test_who_sees_participant_identity():
    assert can_view_pii_for_site(user("superadmin"), "AMC")
    assert can_view_pii_for_site(user("project_scientist"), "AMC")
    assert not can_view_pii_for_site(user("tech_support"), "AMC")
    assert can_view_pii_for_site(user("nurse", "AMC"), "AMC")
    assert not can_view_pii_for_site(user("nurse", "AMC"), "GMCH")
    assert can_view_pii_for_site(user("site_scientist", "GMCH"), "GMCH")
    # placeholder roles being retired no longer see identity
    assert not can_view_pii_for_site(user("deo", "GMCH"), "GMCH")
    assert not can_view_pii_for_site(user("monitor", "GMCH"), "GMCH")


def test_helper_day_override_global_pi_project_scientist_and_site_pi():
    from types import SimpleNamespace as NS
    from deps import can_override_helper_day
    allowed = {r for r in ("superadmin", "site_pi", "site_scientist", "project_scientist", "global_scientist",
                           "nurse", "tech_support", "pii_officer") if can_override_helper_day(NS(role=r))}
    assert allowed == {"superadmin", "site_pi", "project_scientist", "global_scientist"}


def test_oversight_writes_only_for_global_scientist():
    """PI 2026-11-26: oversight actions pass the view-only gate for the legacy
    global_scientist (the Project Scientist now has every right, 2026-12-26);
    form entry, Manage Staff and everything else stay refused. Not for PTS3."""
    ps, ts = user("project_scientist"), user("tech_support")
    oversight = [
        ("PATCH", "/resp-cv-neuro/01-A-001/3/override-unlock"),
        ("PATCH", "/infect-gi-hema/01-A-001/3/override-unlock"),
        ("PATCH", "/metab-renal-vasc-eye/01-A-001/12/override-unlock"),
        ("POST", "/sae-report/6/withdraw"),
        ("POST", "/adverse-events/suggestions/01-B-006/dismiss"),
        ("PUT", "/followup-bookings/clinic/PGIMER"),
        ("POST", "/data-queries/run"),
    ]
    for method, path in oversight:
        assert not refused(method, path, ps), path
        assert not refused(method, path, user("global_scientist")), path
        assert refused(method, path, ts), path
    ps = user("global_scientist")
    for method, path in [("PUT", "/resp-cv-neuro/01-A-001/3"), ("POST", "/sae-report/"),
                         ("PUT", "/adverse-events/01-A-001"), ("POST", "/users"),
                         ("PUT", "/followup-bookings/01-A-001"),
                         ("PATCH", "/resp-cv-neuro/01-A-001/3/override-unlock/extra")]:
        assert refused(method, path, ps), path


def test_only_the_global_pi_changes_the_global_pi_account(monkeypatch):
    """PI 2026-12-26: the Project Scientist manages staff, but cannot create,
    change, reset or remove a Global PI (superadmin) account."""
    import pytest
    import main
    from models import User
    from db import SessionLocal, engine
    from models import Base
    Base.metadata.create_all(bind=engine)
    db = SessionLocal()
    gpi = User(username="gpi_t", role="superadmin", hashed_password="x", is_active=True, full_name="Global PI")
    ps = User(username="ps_t", role="project_scientist", hashed_password="x", is_active=True, full_name="PS")
    db.add_all([gpi, ps]); db.commit()
    for call in (lambda: main.admin_reset_password(gpi.id, db=db, current_user=ps),
                 lambda: main.remove_user(gpi.id, db=db, current_user=ps)):
        with pytest.raises(HTTPException) as e:
            call()
        assert e.value.status_code == 403
    db.refresh(gpi)
    assert gpi.is_active and gpi.hashed_password == "x"
    db.close()
