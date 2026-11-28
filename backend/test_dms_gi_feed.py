"""DMS gi_a feed aggregation for Form H."""
import json
from datetime import date

import dms_gi_feed as dg


def test_sum_ef_rows_only():
    ej = json.dumps({
        "gi_a": [
            {"status": "NPO", "volume_ml": "10"},
            {"status": "EF", "volume_ml": "40"},
            {"status": "EF", "volume_ml": "60"},
        ]
    })
    assert dg.sum_gi_a_cumulative_ml(ej) == 100.0


def test_legacy_flat_column():
    assert dg.sum_gi_a_cumulative_ml(None, legacy_cumulative=75) == 75.0


def test_ml_kg_per_day_rounds():
    assert dg.ml_kg_per_day(150, 1.0) == 150.0
    assert dg.ml_kg_per_day(75, 0.5) == 150.0


def test_age_at_full_feeds():
    helper4 = [(10, 120.0), (14, 150.0), (20, 180.0)]
    assert dg.age_at_full_feeds_ml_kg(helper4) == 13


class _Row:
    def __init__(self, record_date, entries_json=None, cumulative_feed_volume=None):
        self.record_date = record_date
        self.entries_json = entries_json
        self.cumulative_feed_volume = cumulative_feed_volume


def test_dms_feed_by_nicu_day():
    day1 = date(2026, 10, 1)
    ej = json.dumps({"gi_a": [{"status": "EF", "volume_ml": "150"}]})
    rows = [_Row(date(2026, 10, 14), ej)]
    ej_w = json.dumps({"growth_a": [{"date": "2026-10-14", "weight_g": "1000"}]})
    rows.append(_Row(date(2026, 10, 14), ej_w))
    out = dg.dms_feed_ml_kg_by_nicu_day(day1, 1000.0, rows)
    assert out[14] == 150.0