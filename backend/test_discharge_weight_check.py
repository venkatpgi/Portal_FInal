"""Form H discharge weight vs last DMS weight (PI 2026-12-17)."""
from datetime import date, datetime
from types import SimpleNamespace as NS

from data_checks import CHECKS, check_discharge_weight_vs_dms, check_value_out_of_range
from discharge_weight_check import compare


def test_compare_rules():
    assert compare("Discharged", 1518, "2026-12-15", 1.518, "2026-12-14") is None
    assert compare("Discharged", 1574, date(2026, 11, 4), 1.617, "2026-11-04") is None      # -2.7%
    f = compare("Discharged", 1600, "2026-12-15", 1.5, "2026-12-14")
    assert f["level"] == "flag" and f["dev_pct"] == 6.7 and "1500 g on 14/12/2026" in f["message"]
    assert compare("Died", 650, "2026-12-15", 0.7, "2026-12-15") is None                  # under birth weight ok
    assert compare("Died", 65, "2026-12-15", 0.7, "2026-12-15")["level"] == "flag"
    assert compare("Discharged", 2000, "2026-12-15", 1.5, "2026-12-11")["level"] == "note"  # 4 days old
    assert compare("Discharged", 2000, "2026-12-15", 1.5, "2026-12-12")["level"] == "flag"  # 3 days: compared
    assert compare("Died", 650, "2026-12-15", 0.7, "2026-12-01") is None
    assert compare("Discharged", 0, "2026-12-15", 1.5, "2026-12-14") is None                # range rule's job


def _ctx(rows, weights):
    return {"ranged_rows": {"neonatal_morbidities": rows}, "dms_weights": weights, "weight_kg": {},
            "now": datetime(2026, 12, 17)}


def test_data_check():
    assert any(c.check_id == "DISCHARGE_WEIGHT_VS_DMS" for c in CHECKS)
    rows = [{"enrollment_id": "01-A-001", "site_name": "PGIMER", "outcome": "Discharged", "discharge_weight": 1600,
             "discharge_date": date(2026, 12, 15)},
            {"enrollment_id": "01-A-002", "site_name": "PGIMER", "outcome": "Died", "discharge_weight": 650,
             "discharge_date": date(2026, 12, 15)}]
    w = {"01-A-001": [("2026-12-14", "08:00", 1.5), ("2026-12-16", "08:00", 1.6)],   # after discharge: ignored
         "01-A-002": [("2026-12-15", "06:00", 0.7)]}
    out = check_discharge_weight_vs_dms(_ctx(rows, w))
    assert [f["record_key"] for f in out] == ["01-A-001"]
    assert out[0]["facts"] == {"weight": 1600.0, "dms_g": 1500, "dms_date": "2026-12-14"}


def test_death_gets_no_low_range_query_but_impossible_still():
    base = {"site_name": "GMCH-A", "discharge_date": date(2026, 12, 15)}
    rows = [{**base, "enrollment_id": "02-A-001", "outcome": "Died", "discharge_weight": 650},
            {**base, "enrollment_id": "02-A-002", "outcome": "Discharged", "discharge_weight": 650},
            {**base, "enrollment_id": "02-A-003", "outcome": "Died", "discharge_weight": 0}]
    keys = [f["record_key"] for f in check_value_out_of_range(_ctx(rows, {}))
            if "h_discharge_weight" in f["record_key"]]
    assert keys == ["02-A-002/h_discharge_weight", "02-A-003/h_discharge_weight"]
