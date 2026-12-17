"""Gestation at birth vs the Gestation Log: reason required, query always (PI 2026-12-17);
and the FEATURES_OFF switch (features.py)."""
from datetime import date
from types import SimpleNamespace as NS

import pytest
from fastapi import HTTPException

import ga_birth_check
import main
from data_checks import check_birth_ga_mismatch

CR = "202603680070"
# Gestation Log: 30w 2d on 10/12 -> expected 30w 4d for a birth on 12/12
LOG = [{"id": 9, "site_name": "PGIMER", "mother_uid": CR, "check_date": date(2026, 12, 10),
        "gestation_weeks": 30, "gestation_days": 2, "found_iufd": False}]


@pytest.fixture(autouse=True)
def gestation_log(monkeypatch):
    monkeypatch.setattr(ga_birth_check, "log_rows", lambda db, site: LOG)


def vals(weeks, days, reason=None, dob=date(2026, 12, 12)):
    return {"mother_uid": CR, "date_of_birth": dob, "gestation_weeks": weeks, "gestation_days": days,
            "ga_mismatch_reason": reason}


def test_matching_gestation_needs_no_reason_and_clears_one():
    v = vals(30, 4, reason="old reason")
    main._require_ga_mismatch_reason(None, "PGIMER", v, 9)
    assert v["ga_mismatch_reason"] is None


@pytest.mark.parametrize("weeks,days", [(30, 3), (30, 5), (31, 0)])   # either direction
def test_difference_without_reason_is_refused(weeks, days):
    with pytest.raises(HTTPException) as e:
        main._require_ga_mismatch_reason(None, "PGIMER", vals(weeks, days, reason="   "), 9)
    assert e.value.status_code == 422
    assert "30w 4d is expected" in e.value.detail and "Enter the reason" in e.value.detail


def test_difference_with_reason_saves_the_reason():
    v = vals(30, 5, reason="  dating scan revised the gestation  ")
    main._require_ga_mismatch_reason(None, "PGIMER", v, 9)
    assert v["ga_mismatch_reason"] == "dating scan revised the gestation"


def test_edit_of_an_older_entry_that_keeps_the_checked_fields_saves():
    before = {"mother_uid": CR, "date_of_birth": date(2026, 12, 12), "gestation_weeks": 30, "gestation_days": 5}
    main._require_ga_mismatch_reason(None, "PGIMER", vals(30, 5), 9, before=before)     # e.g. weight corrected
    v = {**vals(30, 5), "date_of_birth": "2026-12-12"}                                    # date as text
    main._require_ga_mismatch_reason(None, "PGIMER", v, 9, before=before)
    with pytest.raises(HTTPException):                                                    # gestation changed
        main._require_ga_mismatch_reason(None, "PGIMER", vals(30, 6), 9, before=before)


def _birth(**kw):
    base = dict(id=500, site_name="PGIMER", mother_uid=CR, date_of_birth=date(2026, 12, 12),
                gestation_weeks=30, gestation_days=5, ga_check_id=9, created_at=None, ga_mismatch_reason=None)
    base.update(kw)
    return NS(**base)


def test_query_raised_even_with_a_reason_and_quotes_it():
    ctx = {"ga": [NS(**LOG[0])], "births": [_birth(ga_mismatch_reason="dating scan"), _birth(id=501)],
           "pre_trial": lambda b: False, "now": None}
    out = check_birth_ga_mismatch(ctx)
    assert [f["record_key"] for f in out] == ["500"]
    assert 'Reason given: "dating scan"' in out[0]["detail"] and out[0]["facts"]["reason"] == "dating scan"


def test_prospective_older_births_only_keep_their_open_query():
    # PI 2026-12-17: no new query for births saved before the reason rule (#501);
    # one whose query is already open stays open (#502)
    ctx = {"ga": [NS(**LOG[0])], "births": [_birth(id=501), _birth(id=502)], "ga_open_queries": {"502"},
           "pre_trial": lambda b: False, "now": None}
    out = check_birth_ga_mismatch(ctx)
    assert [f["record_key"] for f in out] == ["502"] and "reason" not in out[0]["facts"]


def test_features_off_switch(monkeypatch):
    import data_checks
    import features
    monkeypatch.delenv("FEATURES_OFF", raising=False)
    assert all(features.enabled(f) for f in features.KNOWN)
    monkeypatch.setenv("FEATURES_OFF", "dry_run_log, spurious_ae,tsc_report")
    assert not features.enabled("dry_run_log")
    assert not features.ready_report_enabled("spurious_ae") and not features.ready_report_enabled("tsc_monthly")
    assert features.ready_report_enabled("twice_daily")
    assert not features.check_enabled("MISSED_AE_IN_LOGS") and features.check_enabled("BIRTH_GA_MISMATCH")
    with pytest.raises(HTTPException) as e:
        features.require("dry_run_log")()
    assert e.value.status_code == 404
    from routers.data_queries import list_checks
    ids = [c["check_id"] for c in list_checks(NS(role="superadmin", site_name=None, username="a", id=1))]
    assert "MISSED_AE_IN_LOGS" not in ids and "BIRTH_GA_MISMATCH" in ids
    assert any(c.check_id == "MISSED_AE_IN_LOGS" for c in data_checks.CHECKS)   # still defined for training
