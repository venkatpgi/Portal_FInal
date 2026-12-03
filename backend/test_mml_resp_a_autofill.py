"""DMS 5.2.A → Helper 2 respiratory autofill."""
from mml_resp_a_autofill import (
    autofill_from_mml_rows,
    autofill_list_field_from_mml_rows,
    autofill_resp_b_from_mml_rows,
    autofill_resp_c_from_mml_rows,
    collect_pda_medical_from_mml_logs,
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


def test_hourly_sheet_rows_feed_helper2_aggregate():
    entries = {
        "resp_a_hourly": [
            {
                "date": "2026-09-17",
                "slot_time": "09:30",
                "respiratory_modes": ["CPAP"],
                "max_map_cpap": "6",
                "max_fio2": "30",
            },
        ],
    }
    import json

    row = _Row(
        record_date="2026-09-17",
        entries_json=json.dumps(entries),
    )
    agg = autofill_from_mml_rows(row, helper_calendar_date="2026-09-17")
    assert agg["has_rows"]
    assert "CPAP" in agg["modes_union"]
    assert agg["map_cpap"] == "6"
    assert agg["max_fio2"] == "30"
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


def test_hourly_rows_ignore_stale_flat_invasive_modes():
    """After deleting invasive hourly rows, stale flat columns must not keep ETT modes."""
    import json

    entries = {
        "resp_a_hourly": [
            {
                "date": "2026-09-17",
                "slot_time": "09:30",
                "respiratory_modes": ["CPAP"],
                "max_map_cpap": "6",
                "max_fio2": "30",
            },
        ],
    }
    row = _Row(
        record_date="2026-09-17",
        respiratory_modes="SIMV,AC,HFOV,CPAP",
        max_fio2=55,
        entries_json=json.dumps(entries),
    )
    agg = autofill_from_mml_rows(row, helper_calendar_date="2026-09-17")
    assert agg["has_rows"]
    assert set(agg["modes_union"]) == {"CPAP"}


def test_overlay_clears_intubation_when_only_non_invasive_modes():
    record = _Row(
        respiratory_support=True,
        support_modes="SIMV, CPAP",
        endotracheal_intubation=True,
        supp_o2=None,
        max_fio2_status=None,
        map_cpap_status=None,
        map_cpap_secondary_status=None,
    )
    overlay_resp_cv_day_from_autofill(
        record,
        {
            "has_rows": True,
            "modes_union": ["CPAP"],
            "aggregate_mode": "CPAP",
            "map_cpap": "6",
            "max_fio2": "30",
        },
    )
    assert record.endotracheal_intubation is False
    assert record.support_modes == "CPAP"


def test_overlay_clears_presence_when_mml_empty():
    from mml_resp_a_autofill import overlay_boolean_presence_from_mml

    record = _Row(vasoactive_support=True, vasoactive_drugs="Adrenaline")
    overlay_boolean_presence_from_mml(
        record,
        {"has_rows": False, "values": []},
        "vasoactive_support",
        "vasoactive_drugs",
    )
    assert record.vasoactive_support is False
    assert record.vasoactive_drugs == ""


def test_collect_pda_medical_from_mml_cv_d():
    import json

    row = _Row(
        record_date="2026-11-01",
        entries_json=json.dumps({
            "cv_d": [
                {"pda_agent": ["Ibu"], "pda_dose": "5"},
                {"pda_agent": ["Indo"], "pda_dose": "2.5"},
            ],
        }),
    )
    out = collect_pda_medical_from_mml_logs([row])
    assert out["any"] is True
    assert out["agents"] == {"Ibu", "Indo"}
    assert out["cumulative_dose"] == 7.5
    assert out["courses"] == "2"


def test_stale_copy_on_next_calendar_day_does_not_keep_old_map_or_mode():
    """The 8–9 AM correction is stored on the sheet. The same id left on the
    next calendar record must not put AC or MAP 35 back into Helper 2."""
    import json

    hour = {
        "id": "hour-8",
        "date": "2026-12-02",
        "time": "08:00",
        "slot_time": "08:00",
    }
    sheet = _Row(
        id=1,
        record_date="2026-12-02",
        entries_json=json.dumps({
            "resp_a_hourly": [{
                **hour,
                "respiratory_modes": ["NC", "HFNC", "NIPPV", "SIMV"],
                "max_map_cpap": "10",
                "max_fio2": "25",
            }],
        }),
    )
    nxt = _Row(
        id=2,
        record_date="2026-12-03",
        entries_json=json.dumps({
            "resp_a_hourly": [{
                **hour,
                "respiratory_modes": ["NC", "HFNC", "NIPPV", "SIMV", "AC"],
                "max_map_cpap": "35",
                "max_fio2": "30",
            }],
        }),
    )
    agg = autofill_from_mml_rows(
        sheet, nxt, helper_calendar_date="2026-12-02",
        dob_ymd="2026-12-01", tob_hm="13:12",
    )
    assert set(agg["modes_union"]) == {"NC", "HFNC", "NIPPV", "SIMV"}
    assert "AC" not in agg["modes_union"]
    assert agg["map_cpap"] == "10"
    assert agg["max_fio2"] == "25"


def _hour_pair(block, corrected, stale):
    import json
    sheet = _Row(
        id=1,
        record_date="2026-12-02",
        entries_json=json.dumps({block: [corrected]}),
    )
    nxt = _Row(
        id=2,
        record_date="2026-12-03",
        entries_json=json.dumps({block: [stale]}),
    )
    return sheet, nxt


def test_stale_copy_does_not_change_blood_gas_episodes_or_drugs():
    base = {"id": "r1", "date": "2026-12-02", "time": "10:00"}
    sheet, nxt = _hour_pair(
        "resp_b",
        {**base, "ph": "7.35", "pao2": "60", "paco2": "40"},
        {**base, "ph": "6.90", "pao2": "20", "paco2": "80"},
    )
    gas = autofill_resp_b_from_mml_rows(
        sheet, nxt, helper_calendar_date="2026-12-02",
    )
    assert gas["lowest_ph"] == "7.35"
    assert gas["pao2_low"] == "60"
    assert gas["paco2_high"] == "40"

    sheet, nxt = _hour_pair(
        "resp_c",
        {**base, "apnea_episodes": "2"},
        {**base, "apnea_episodes": "9"},
    )
    episodes = autofill_resp_c_from_mml_rows(
        sheet, nxt, helper_calendar_date="2026-12-02",
    )
    assert episodes["apnea_count"] == "2"

    sheet, nxt = _hour_pair(
        "cv_c",
        {**base, "vasoactive_drugs": ["Dopamine"]},
        {**base, "vasoactive_drugs": ["Dopamine", "Adrenaline"]},
    )
    drugs = autofill_list_field_from_mml_rows(
        sheet, nxt,
        block_key="cv_c",
        list_key="vasoactive_drugs",
        helper_calendar_date="2026-12-02",
    )
    assert drugs["values"] == ["Dopamine"]