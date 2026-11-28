"""DMS 5.2.B pH → Helper 5 ph_readings overlay."""
import json

from mml_helper5_autofill import (
    compute_helper5_day_autofill,
    derive_metabolic_acidosis_from_ph_rows,
    overlay_helper5_day_from_mml,
)
from mml_resp_a_autofill import parse_resp_b_ph_rows


class _Row:
    def __init__(self, record_date, entries_json=None):
        self.record_date = record_date
        self.entries_json = entries_json
        self.id = 1


class _Rec:
    ph_readings_json = None
    metabolic_acidosis = None
    metabolic_acidosis_status = None


def test_parse_resp_b_ph_rows():
    ej = json.dumps({
        "resp_b": [
            {"ph": "7.35", "time": "08:00"},
            {"ph": "7.15", "time": "14:00"},
            {"ph": "", "pao2": "40"},
        ],
    })
    rows = parse_resp_b_ph_rows(_Row("2026-11-01", ej), "2026-11-01")
    assert len(rows) == 2
    assert float(rows[1]["ph"]) == 7.15


def test_derive_acidosis():
    assert derive_metabolic_acidosis_from_ph_rows([{"ph": "7.3"}]) is False
    assert derive_metabolic_acidosis_from_ph_rows([{"ph": "7.15"}]) is True


def test_overlay_fill_blank():
    ej = json.dumps({"resp_b": [{"ph": "7.1", "time": "09:00"}]})
    auto = compute_helper5_day_autofill(
        _Row("2026-11-01", ej), helper_calendar_date="2026-11-01",
    )
    rec = _Rec()
    overlay_helper5_day_from_mml(rec, auto)
    assert rec.metabolic_acidosis is True
    assert json.loads(rec.ph_readings_json)[0]["ph"] == "7.1"