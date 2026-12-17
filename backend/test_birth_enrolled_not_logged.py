"""BIRTH_ENROLLED_NOT_LOGGED and the twice-daily report list (PI 2026-12-10):
a randomised baby whose mother has no Log of All Births entry. Made-up IDs."""
from datetime import date, datetime
from types import SimpleNamespace as NS

from data_checks import CHECKS, check_birth_enrolled_not_logged


# ------------------------------------------------- BIRTH_ENROLLED_NOT_LOGGED
def formb(**kw):
    r = {"id": 1, "enrollment_id": "01-B-003", "screening_id": "01-0114", "date_of_birth": date(2026, 12, 1),
         "randomised": True, "site_name": "PGIMER"}
    r.update(kw)
    return r


def log(**kw):
    b = dict(id=50, site_name="PGIMER", mother_uid="2026 0494 0025", match_status="matched",
             matched_screening_id="01-0114", ga_check_id=None)
    b.update(kw)
    return NS(**b)


def ctx(formbs, births, pii=None, ga=None):
    pii = pii if pii is not None else [NS(screening_id="01-0114", maternal_uid="202604940025")]
    return {"formb": formbs, "births": births, "pii": pii, "ga": ga or [], "now": datetime(2026, 12, 10)}


def test_registered():
    c = next(c for c in CHECKS if c.check_id == "BIRTH_ENROLLED_NOT_LOGGED")
    assert c.area == "Log of All Births"


def test_raised_when_no_birth_logged():
    out = check_birth_enrolled_not_logged(ctx([formb()], []))
    assert len(out) == 1
    f = out[0]
    assert f["record_type"] == "enrollment" and f["record_key"] == "01-B-003"
    assert f["title"] == "Enrolled baby with no Log of All Births entry"
    assert f["due_at"] == datetime(2026, 12, 2) and f["site_name"] == "PGIMER"
    assert "202604940025" not in f["detail"] and "202604940025" not in str(f["facts"])  # no CR in the query


def test_name_only_possible_match_does_not_count():
    """The 01-0114 case: another woman of the same name, different CR."""
    other = log(mother_uid="202611112222", match_status="possible_match")
    assert len(check_birth_enrolled_not_logged(ctx([formb()], [other]))) == 1


def test_same_cr_counts():
    assert check_birth_enrolled_not_logged(ctx([formb()], [log(match_status=None, matched_screening_id=None)])) == []


def test_same_cr_other_site_does_not_count():
    assert len(check_birth_enrolled_not_logged(ctx([formb()], [log(site_name="AIIMS", match_status=None)]))) == 1


def test_cr_match_by_birth_log_matching_counts():
    """Form A without a CR still counts as logged through the stored CR match."""
    out = check_birth_enrolled_not_logged(ctx([formb()], [log()], pii=[NS(screening_id="01-0114", maternal_uid=None)]))
    assert out == []


def test_birth_added_from_her_gestation_log_row_counts():
    b = log(mother_uid="202699999999", match_status="in_range_no_match", matched_screening_id=None, ga_check_id=7)
    ga = [NS(id=7, screening_id="01-0114")]
    assert check_birth_enrolled_not_logged(ctx([formb()], [b], ga=ga)) == []


def test_not_randomised_or_pre_trial_or_no_dob_skipped():
    rows = [formb(randomised=False), formb(randomised=None), formb(date_of_birth=date(2026, 10, 1)),
            formb(date_of_birth=None), formb(enrollment_id=None), formb(site_name=None)]
    assert check_birth_enrolled_not_logged(ctx(rows, [])) == []


def test_twins_one_query_per_baby():
    rows = [formb(), formb(id=2, enrollment_id="01-B-004")]
    assert [f["record_key"] for f in check_birth_enrolled_not_logged(ctx(rows, []))] == ["01-B-003", "01-B-004"]


def test_query_and_twice_daily_report_use_one_rule():
    """PI 2026-12-10: the twice-daily report lists the same babies as the query."""
    from data_checks import enrolled_not_logged
    c = ctx([formb(), formb(id=2, enrollment_id="01-B-004", screening_id="01-0200")],
            [log(match_status=None, matched_screening_id=None)])
    listed = enrolled_not_logged(c["formb"], c["pii"], c["ga"], c["births"])
    assert [r["enrollment_id"] for r in listed] == ["01-B-004"]
    assert [f["record_key"] for f in check_birth_enrolled_not_logged(c)] == ["01-B-004"]
    assert set(listed[0]) == {"enrollment_id", "screening_id", "site_name", "date_of_birth"}  # IDs only, no CR
