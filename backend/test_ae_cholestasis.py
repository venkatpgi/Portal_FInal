"""Cholestasis left Form H (PI 2026-12-04, Q92 removed): the AE scan reads it from
the daily logs only, so an old stored Form H "No" does not hide them."""
from datetime import date
from types import SimpleNamespace as NS

from ae_reference import detect_resp_misc_candidates


def test_old_form_h_no_does_not_hide_daily_log_cholestasis():
    nm = NS(cholestasis=False, pneumothorax=None, pulmonary_hemorrhage=None, pulmonary_hypertension=None,
            feed_intolerance=None, ventriculomegaly_present=None, apnea=None)
    inf = [NS(nicu_day=5, cholestasis=True, feed_intolerance=None)]
    out = detect_resp_misc_candidates(nm, [], inf, [], day1_date=date(2026, 11, 1))
    assert [c["definition_no"] for c in out] == ["cholestasis"]


def test_form_h_yes_alone_no_longer_makes_a_cholestasis_candidate():
    nm = NS(cholestasis=True, pneumothorax=None, pulmonary_hemorrhage=None, pulmonary_hypertension=None,
            feed_intolerance=None, ventriculomegaly_present=None, apnea=None)
    assert detect_resp_misc_candidates(nm, [], [], [], day1_date=date(2026, 11, 1)) == []
