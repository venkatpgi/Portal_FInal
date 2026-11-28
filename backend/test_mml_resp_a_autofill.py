"""DMS 5.2.A → Helper 2 respiratory autofill."""
from mml_resp_a_autofill import (
    autofill_from_mml_rows,
    compute_resp_a_autofill,
    overlay_resp_cv_day_from_autofill,
    parse_resp_a_entries,
)


class _Row:
    def __init__(self, **kwargs):
        for k, v in kwargs.items():
            setattr(self, k, v)


def test_parse_flat_resp_modes_for_helper_day():
    data = {
        "record_date": "2026-09-17",
        "respiratory_modes": "HFNC,CPAP",
        "max_fio2": 28,
        "entries_json": None,
    }
    rows = parse_resp_a_entries(data, "2026-09-17")
    assert len(rows) == 1
    agg = compute_resp_a_autofill(rows)
    assert agg["has_rows"]
    assert "HFNC" in agg["modes_union"]
    assert agg["supp_o2"] is True


def test_today_sheet_with_yesterday_rows_still_parses():
    """Today-open sheet can carry entries dated for the helper calendar day."""
    entries = {
        "resp_a": [
            {
                "date": "2026-09-16",
                "respiratory_modes": ["CPAP"],
                "max_fio2": "30",
            }
        ]
    }
    import json

    today_row = _Row(
        id=2,
        record_date="2026-09-17",
        entries_json=json.dumps(entries),
    )
    agg = autofill_from_mml_rows(today_row, helper_calendar_date="2026-09-16")
    assert agg["has_rows"]
    assert "CPAP" in agg["modes_union"]
    assert agg["supp_o2"] is True


def test_overlay_sets_supp_o2():
    record = _Row(
        respiratory_support=None,
        support_modes="",
        supp_o2=None,
        max_fio2_status=None,
        map_cpap_status=None,
        map_cpap_secondary_status=None,
    )
    overlay_resp_cv_day_from_autofill(
        record,
        {
            "has_rows": True,
            "modes_union": ["HFNC"],
            "aggregate_mode": "NA",
            "max_fio2": "25",
            "supp_o2": True,
        },
    )
    assert record.respiratory_support is True
    assert "HFNC" in record.support_modes
    assert record.supp_o2 is True