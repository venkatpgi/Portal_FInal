"""'Add birth details' from the Gestation Log and the BIRTH_ENROLLED_NOT_LOGGED
data query (PI 2026-12-10). Identities made up."""
from datetime import date, datetime
from types import SimpleNamespace as NS

from birth_log_matching import added_from_log
from data_checks import CHECKS, check_birth_enrolled_not_logged
from ga_log_link import birth_link_error
from ga_log_status import live_status

TODAY = date(2026, 12, 10)


# ------------------------------------------------------------ live status link
def entry(**kw):
    e = {"id": 7, "check_date": "2026-11-20", "gestation_weeks": 29, "gestation_days": 0,
         "eligible": True, "found_iufd": False, "ga_source": "Reliable",
         "mother_uid": "2026 0000 1111", "mother_name": "Asha Devi", "has_form_a": True}
    e.update(kw)
    return e


def birth(**kw):
    b = {"id": 50, "ga_check_id": None, "mother_uid": "202600001111", "mother_name": "Asha",
         "date_of_birth": "2026-12-01", "gestation_weeks": 30, "gestation_days": 4,
         "source": "Log of All Births"}
    b.update(kw)
    return b


def test_birth_added_from_row_is_her_delivery_even_with_other_cr():
    s = live_status(entry(), [birth(mother_uid="202699999999", ga_check_id=7)], TODAY)
    assert s["live_status"] == "delivered"
    assert s["delivered_birth_log_id"] == 50 and s["delivered_on"] == "2026-12-01"


def test_birth_added_from_another_row_does_not_count():
    s = live_status(entry(), [birth(mother_uid="202699999999", ga_check_id=8)], TODAY)
    assert s["live_status"] is None and s["delivered_birth_log_id"] is None


def test_same_cr_birth_log_entry_is_named():
    s = live_status(entry(), [birth(id=61)], TODAY)
    assert s["live_status"] == "delivered" and s["delivered_birth_log_id"] == 61


def test_form_b_delivery_has_no_birth_log_entry():
    s = live_status(entry(), [birth(id=None, source="Form B")], TODAY)
    assert s["live_status"] == "delivered" and s["delivered_birth_log_id"] is None


def test_linked_birth_without_date():
    s = live_status(entry(), [birth(ga_check_id=7, date_of_birth=None)], TODAY)
    assert s["live_status"] == "delivered" and s["delivered_on"] is None


def test_older_callers_without_ids_still_work():
    e = entry()
    e.pop("id")
    b = birth()
    b.pop("id")
    b.pop("ga_check_id")
    s = live_status(e, [b], TODAY)
    assert s["live_status"] == "delivered" and s["delivered_birth_log_id"] is None


# --------------------------------------------------------------- link checks
ROW = NS(id=7, site_name="PGIMER", number_of_fetuses=1)


def test_link_ok():
    assert birth_link_error(7, ROW, "PGIMER", None, []) is None


def test_link_missing_row():
    assert birth_link_error(9, None, "PGIMER", None, [])[0] == 404


def test_link_other_site():
    assert birth_link_error(7, ROW, "AIIMS", None, [])[0] == 422


def test_link_only_once_per_baby():
    code, msg = birth_link_error(7, ROW, "PGIMER", None, [(50, None)])
    assert code == 409 and "entry #50" in msg and "birth order" not in msg
    assert birth_link_error(7, ROW, "PGIMER", 1, [(50, None)])[0] == 409


def test_twins_add_one_birth_per_baby():
    twins = NS(id=7, site_name="PGIMER", number_of_fetuses=2)
    assert birth_link_error(7, twins, "PGIMER", 2, [(50, 1)]) is None
    code, msg = birth_link_error(7, twins, "PGIMER", 1, [(50, 1)])
    assert code == 409 and "birth order" in msg


def test_added_from_log_never_missing_log_entry():
    assert added_from_log({"ga_log_missing": True}, 7)["ga_log_missing"] is False
    assert added_from_log({"ga_log_missing": True}, None)["ga_log_missing"] is True
    assert added_from_log({"ga_log_missing": None}, 7)["ga_log_missing"] is None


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


# ------------------------------------------------------------ twins: one birth log entry per baby (2026-12-22)
def test_twins_added_from_row_both_named():
    s = live_status(entry(), [birth(id=50, ga_check_id=7), birth(id=51, ga_check_id=7)], TODAY)
    assert s["delivered_birth_log_id"] == 50
    assert s["delivered_birth_log_ids"] == [50, 51]


def test_twin_logged_with_her_cr_joins_the_one_added_from_row():
    s = live_status(entry(), [birth(id=50, ga_check_id=7), birth(id=51, date_of_birth="2026-12-02")], TODAY)
    assert s["delivered_birth_log_ids"] == [50, 51]


def test_twins_found_by_cr_both_named():
    s = live_status(entry(), [birth(id=61), birth(id=62)], TODAY)
    assert s["delivered_birth_log_id"] == 61 and s["delivered_birth_log_ids"] == [61, 62]


def test_other_birth_of_same_cr_is_not_a_twin():
    # a birth weeks later, or one added from another log row, is not this delivery
    s = live_status(entry(), [birth(id=61), birth(id=62, date_of_birth="2026-12-20"),
                              birth(id=63, ga_check_id=8)], TODAY)
    assert s["delivered_birth_log_ids"] == [61]


def test_form_b_twins_have_no_birth_log_entries():
    s = live_status(entry(), [birth(id=None, source="Form B"), birth(id=None, source="Form B")], TODAY)
    assert s["live_status"] == "delivered" and s["delivered_birth_log_ids"] == []
