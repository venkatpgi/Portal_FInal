"""Form J (FiO2 AUC) server rules (audit 2026-12-07)."""
from datetime import date

from fio2_auc_rules import fio2_log_errors, fio2_totals

DOB, TODAY = date(2026, 12, 1), date(2026, 12, 7)


def w(day, block, *rows):
    return {"day": day, "block": block, "start_time": "",
            "entries": [{"fio2": f, "dur": d} for f, d in rows]}


def test_totals_match_the_page_formula():
    logs = [w(1, "0-12h", ("40", "6"), ("30", "6")), w(1, "12-24h", ("21", "12"))]
    t = fio2_totals(logs)
    assert t["total_auc"] == round(0.4 * 6 + 0.3 * 6 + 0.21 * 12, 3)
    assert t["mean_daily_fio2"] == round(t["total_auc"] / 24 * 100, 1)
    assert t["excess_o2_auc"] == round(t["total_auc"] - 0.21 * 24, 2)


def test_totals_empty_and_old_shape():
    assert fio2_totals([]) == {"total_auc": 0.0, "mean_daily_fio2": 0.0, "excess_o2_auc": 0.0}
    assert fio2_totals([{"day": 1, "block": "0-12h", "fio2": 50, "dur": 2}])["total_auc"] == 1.0


def errs(*logs, old=()):
    return fio2_log_errors(list(old), list(logs), DOB, TODAY)


def test_impossible_windows_refused():
    assert "30 h" in errs(w(1, "0-12h", ("40", "30")))[0]
    assert "-5 h" in errs(w(1, "0-12h", ("40", "-5")))[0]
    assert "16 h" in errs(w(1, "0-12h", ("40", "8"), ("30", "8")))[0]
    assert "has not come yet" in errs(w(99, "0-12h", ("40", "2")))[0]
    assert "0-12h or 12-24h" in errs(w(1, "junk", ("40", "2")))[0]
    assert "1 or more" in errs(w(0, "0-12h", ("40", "2")))[0]


def test_good_and_unchanged_windows_pass():
    assert errs(w(7, "12-24h", ("40", "4"), ("30", "8"))) == []
    bad_old = w(2, "0-12h", ("40", "30"))
    assert errs(bad_old, old=[bad_old]) == []
    assert errs(w(1, "0-12h", ("", ""))) == []          # cleared window
    assert errs(w(1, "0-12h", ("40", "2")), old=[]) == []
