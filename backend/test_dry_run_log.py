"""Dry run log (routers/dry_run_log.py): site scoping (own site; Global PI and Project Scientist see all),
validation, per-site S.No, soft delete, audit, live-site exemption.
In-memory SQLite, made-up rows; the endpoint functions are called directly."""
from types import SimpleNamespace as NS

import pytest
from cryptography.fernet import Fernet
from fastapi import HTTPException
from pydantic import ValidationError
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session as OrmSession, sessionmaker
from sqlalchemy.pool import StaticPool

import audit_trail
import crypto
import deps
from models import AuditLog, DryRunLogEntry
from routers import dry_run_log as drl

USERS = {
    "pgi_pi": NS(username="pgi_pi", role="site_pi", site_name="PGIMER"),
    "pgi_sci": NS(username="pgi_sci", role="site_scientist", site_name="PGIMER"),
    "pgi_nurse": NS(username="pgi_nurse", role="nurse", site_name="PGIMER"),
    "iog_nurse": NS(username="iog_nurse", role="nurse", site_name="IOG"),
    "iog_pi": NS(username="iog_pi", role="site_pi", site_name="IOG"),
    "amc_sci": NS(username="amc_sci", role="site_scientist", site_name="AMC"),
    "global_pi": NS(username="global_pi", role="superadmin", site_name=None),
    "proj_sci": NS(username="proj_sci", role="project_scientist", site_name=None),
    "tech": NS(username="tech", role="tech_support", site_name=None),
    "glob_sci": NS(username="glob_sci", role="global_scientist", site_name=None),
}


@pytest.fixture
def db(monkeypatch):
    monkeypatch.setattr(crypto, "_fernet", Fernet(Fernet.generate_key()))
    monkeypatch.setenv("AUDIT_ALL_FORMS", "1")
    audit_trail.install()
    eng = create_engine("sqlite://", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    DryRunLogEntry.__table__.create(eng)
    AuditLog.__table__.create(eng)
    s = sessionmaker(bind=eng)()
    yield s
    s.close()
    if event.contains(OrmSession, "after_flush", audit_trail._after_flush):
        event.remove(OrmSession, "after_flush", audit_trail._after_flush)


def row(**kw):
    base = {"uhid": "20260001", "gestation_weeks": 28, "gestation_days": 3, "enrollment_date": "2026-12-01",
            "blender_used": "Yes", "pulse_oximeter_used": "No", "stopwatch_used": "Yes",
            "outcome": "Responded", "blender_exit_seconds": 7 * 60 + 30, "remarks": "Blender alarm"}
    base.update(kw)
    return drl.DryRunLogIn(**base)


def add(db, who, **kw):
    return drl.add_dry_run(row(**kw), db, USERS[who])


def listed(db, who, site=None):
    return drl.list_dry_run(site, db, USERS[who])


def status_of(fn, *a):
    with pytest.raises(HTTPException) as e:
        fn(*a)
    return e.value.status_code


def test_site_sees_and_edits_only_its_own_rows(db):
    iog = add(db, "iog_nurse")
    assert iog["site_name"] == "IOG" and iog["serial_no"] == 1
    amc = add(db, "amc_sci", uhid="12/2026", site_name="IOG")      # a site user's site_name is ignored
    assert amc["site_name"] == "AMC" and amc["serial_no"] == 1     # S.No counts per site
    out = listed(db, "amc_sci")
    assert [r["site_name"] for r in out["rows"]] == ["AMC"] and out["all_sites"] is False
    assert [r["site_name"] for r in listed(db, "amc_sci", site="IOG")["rows"]] == ["AMC"]
    assert out["can_edit_sites"] == ["AMC"]
    # AMC cannot change or delete IOG's row (as if it did not exist)
    assert status_of(drl.edit_dry_run, iog["id"], row(remarks="x"), db, USERS["amc_sci"]) == 404
    assert status_of(drl.delete_dry_run, iog["id"], db, USERS["amc_sci"]) == 404
    assert add(db, "iog_pi", uhid="20260005")["serial_no"] == 2


def test_only_global_pi_and_project_scientist_see_every_site(db):
    """PI 2026-12-09: each site sees its own dry runs; only the Global PI and
    the Project Scientist see every site. PGIMER's Site PI and Site Scientist
    are site staff like any other."""
    iog = add(db, "iog_pi")
    add(db, "amc_sci", uhid="12/2026")
    add(db, "pgi_nurse", uhid="201612345678")
    for who in ("global_pi", "proj_sci"):
        out = listed(db, who)
        assert out["all_sites"] is True, who
        assert {r["site_name"]: r["uhid"] for r in out["rows"]} == \
            {"AMC": "12/2026", "IOG": "20260001", "PGIMER": "201612345678"}, who
        assert [r["site_name"] for r in listed(db, who, site="AMC")["rows"]] == ["AMC"], who
    for who in ("pgi_pi", "pgi_sci", "pgi_nurse"):
        out = listed(db, who)
        assert out["all_sites"] is False and out["chooses_site"] is False, who
        assert [(r["site_name"], r["uhid"]) for r in out["rows"]] == [("PGIMER", "201612345678")], who
        assert [r["site_name"] for r in listed(db, who, site="IOG")["rows"]] == ["PGIMER"], who
        assert out["can_edit_sites"] == ["PGIMER"], who
    # PGIMER staff cannot reach another site's row (as if it did not exist)
    assert status_of(drl.edit_dry_run, iog["id"], row(remarks="x"), db, USERS["pgi_pi"]) == 404
    assert status_of(drl.delete_dry_run, iog["id"], db, USERS["pgi_sci"]) == 404
    # no other central role sees the log
    for who in ("tech", "glob_sci"):
        assert status_of(drl.list_dry_run, None, db, USERS[who]) == 403, who
        assert status_of(drl.add_dry_run, row(site_name="IOG"), db, USERS[who]) == 403, who
    # the Global PI can edit any site
    assert drl.edit_dry_run(iog["id"], row(remarks="fixed"), db, USERS["global_pi"])["remarks"] == "fixed"


def test_tech_support_cannot_write(db):
    assert status_of(drl.add_dry_run, row(site_name="IOG"), db, USERS["tech"]) == 403
    req = NS(method="POST", url=NS(path="/dry-run-log/"))
    assert status_of(deps.refuse_role_restricted_request, req, USERS["tech"]) == 403


def test_project_scientist_adds_for_any_site(db):
    """PRS3 (Medical) chooses the site, like the Global PI (PI 2026-12-09),
    though the role stays view-only everywhere else."""
    for path, method in (("/dry-run-log/", "POST"), ("/dry-run-log/7", "PUT"), ("/dry-run-log/7", "DELETE")):
        deps.refuse_role_restricted_request(NS(method=method, url=NS(path=path)), USERS["proj_sci"])
    assert status_of(deps.refuse_role_restricted_request,
                     NS(method="POST", url=NS(path="/ga-check/")), USERS["proj_sci"]) == 403
    out = listed(db, "proj_sci")
    assert out["chooses_site"] is True and len(out["can_edit_sites"]) == 6
    assert status_of(drl.add_dry_run, row(), db, USERS["proj_sci"]) == 422        # must choose
    r = add(db, "proj_sci", site_name="AMC", uhid="45/2026")
    assert r["site_name"] == "AMC" and r["can_edit"]
    assert drl.edit_dry_run(r["id"], row(uhid="45/2026", remarks="ok"), db, USERS["proj_sci"])["remarks"] == "ok"
    drl.delete_dry_run(r["id"], db, USERS["proj_sci"])


def test_site_comes_from_the_login(db):
    for who in ("iog_nurse", "pgi_sci", "amc_sci"):
        assert listed(db, who)["chooses_site"] is False
    assert listed(db, "global_pi")["chooses_site"] is True
    assert add(db, "pgi_sci", site_name="IOG", uhid="201612345678")["site_name"] == "PGIMER"


@pytest.mark.parametrize("who,site,good,bad,msg", [
    ("pgi_nurse", None, "201612345678", "20161234567", "exactly 12 digits"),
    ("pgi_nurse", None, "201612345678", "2016123456AB", "exactly 12 digits"),
    ("amc_sci", None, "123/2026", "123-2026", "serial/year"),
    ("iog_nurse", None, "2026-0495/4", "TEST-1", "numbers only"),
    ("global_pi", "PGIMER", "201612345678", "12/2026", "exactly 12 digits"),
])
def test_uhid_format_per_site(db, who, site, good, bad, msg):
    """Same rule as the hospital number on the forms (identity_rules.cr_error)."""
    with pytest.raises(HTTPException) as e:
        add(db, who, uhid=bad, site_name=site)
    assert e.value.status_code == 422 and msg in e.value.detail and "UHID" in e.value.detail
    r = add(db, who, uhid=good, site_name=site)
    # an unchanged stored UHID is not re-checked; a changed one is
    drl.edit_dry_run(r["id"], row(uhid=good, remarks="x"), db, USERS[who])
    assert status_of(drl.edit_dry_run, r["id"], row(uhid=bad), db, USERS[who]) == 422


def test_saves_before_the_site_goes_live(monkeypatch):
    monkeypatch.setenv("LIVE_SITES", "PGIMER")
    deps.refuse_non_live_site_write(NS(method="POST", url=NS(path="/dry-run-log/")), USERS["iog_nurse"])
    deps.refuse_non_live_site_write(NS(method="DELETE", url=NS(path="/dry-run-log/4")), USERS["iog_nurse"])
    assert status_of(deps.refuse_non_live_site_write,
                     NS(method="POST", url=NS(path="/ga-check/")), USERS["iog_nurse"]) == 403


def test_global_pi_must_name_a_site(db):
    assert status_of(drl.add_dry_run, row(), db, USERS["global_pi"]) == 422
    assert add(db, "global_pi", site_name="AMC", uhid="12/2026")["site_name"] == "AMC"


@pytest.mark.parametrize("bad", [
    {"uhid": "  "},
    {"enrollment_date": "2099-01-01"},
    {"gestation_weeks": 24, "gestation_days": 6},
    {"gestation_weeks": 36, "gestation_days": 0},
    {"gestation_weeks": 35, "gestation_days": 1},
    {"outcome": "Admitted to NICU"},
    {"gestation_days": 7},
    {"gestation_weeks": None, "gestation_days": 2},
    {"blender_used": "Maybe"},
    {"blender_exit_seconds": -1},
    {"blender_exit_seconds": 24 * 3600},
])
def test_validation(bad):
    with pytest.raises(ValidationError):
        row(**bad)


def test_optional_fields_and_weeks_only(db):
    r = drl.add_dry_run(drl.DryRunLogIn(uhid=" 20260002 ", enrollment_date="2026-12-02", gestation_weeks=30,
                                        outcome="  "), db, USERS["iog_nurse"])
    assert (r["uhid"], r["gestation_days"], r["blender_used"], r["outcome"]) == ("20260002", 0, None, None)


def test_delete_is_soft_and_numbers_are_not_reused(db):
    first = add(db, "iog_nurse")
    drl.delete_dry_run(first["id"], db, USERS["iog_nurse"])
    assert listed(db, "iog_nurse")["rows"] == []
    gone = db.get(DryRunLogEntry, first["id"])
    assert gone.is_deleted and gone.deleted_by == "iog_nurse"
    assert add(db, "iog_nurse", uhid="20260003")["serial_no"] == 2
    assert status_of(drl.edit_dry_run, first["id"], row(), db, USERS["iog_nurse"]) == 404


def test_changes_are_audited_without_the_uhid(db):
    r = add(db, "iog_nurse")
    drl.edit_dry_run(r["id"], row(remarks="Pulse oximeter probe fell off"), db, USERS["iog_nurse"])
    logs = db.query(AuditLog).filter(AuditLog.table_name == "dry_run_log").order_by(AuditLog.id).all()
    assert [l.action for l in logs] == ["INSERT", "UPDATE"]
    assert logs[0].new_values["uhid"] == "[redacted]"
    assert logs[1].new_values["remarks"] == "Pulse oximeter probe fell off"
    assert "uhid" not in logs[1].new_values


@pytest.mark.parametrize("w,d", [(25, 0), (35, 0), (35, None), (30, 6)])
def test_gestation_limits(w, d):
    assert row(gestation_weeks=w, gestation_days=d).gestation_weeks == w


def test_outcome_is_responded_or_exit():
    assert row(outcome="Exit").outcome == "Exit"
    assert row(outcome=" ").outcome is None
