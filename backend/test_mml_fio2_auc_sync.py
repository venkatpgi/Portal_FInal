"""DMS hourly max FiO₂ → Helper 3 write-through."""
import json

from mml_fio2_auc_sync import (
    collect_mml_fio2_spans,
    merge_dms_fio2_logs,
    spans_to_fio2_blocks,
)


def test_hourly_slots_preferred_over_time_range():
    ej = {
        "resp_a_hourly": [
            {"slot_time": "08:00", "max_fio2": "30"},
            {"slot_time": "09:00", "max_fio2": "35"},
        ],
        "resp_a": [
            {"time_range": "08:00–10:00", "max_fio2": "99"},
        ],
    }
    spans = collect_mml_fio2_spans(ej, "2026-11-02")
    assert len(spans) == 2
    assert spans[0]["fio2"] == 30.0
    assert spans[1]["fio2"] == 35.0


def test_spans_split_at_noon():
    spans = [
        {"from_min": 10 * 60, "to_min": 14 * 60, "fio2": 40.0},
    ]
    w1, w2 = spans_to_fio2_blocks(spans)
    assert len(w1) == 1
    assert w1[0]["dur"] == "2.0"
    assert w1[0]["source"] == "dms"
    assert len(w2) == 1
    assert w2[0]["dur"] == "2.0"
    assert w2[0]["fio2"] == "40"


def test_merge_fill_blank_only():
    existing = [{"day": 1, "block": "0-12h", "start_time": "", "entries": [{"fio2": "", "dur": "12"}]}]
    w1 = [{"fio2": "30", "dur": "1", "source": "dms"}]
    merged = merge_dms_fio2_logs(existing, 1, w1, [], birth_time="15:30")
    assert merged[0]["entries"] == w1
    assert merged[0]["start_time"] == "15:30"


def test_merge_skips_nurse_edited_window():
    existing = [
        {
            "day": 1,
            "block": "0-12h",
            "start_time": "",
            "entries": [{"fio2": "28", "dur": "2"}],
        },
    ]
    w1 = [{"fio2": "30", "dur": "1", "source": "dms"}]
    merged = merge_dms_fio2_logs(existing, 1, w1, [])
    assert merged[0]["entries"][0]["fio2"] == "28"


def test_time_range_fallback():
    ej = json.loads(
        '{"resp_a":[{"time_range":"08:00-09:30","max_fio2":"25"}]}'
    )
    spans = collect_mml_fio2_spans(ej, "2026-11-02")
    assert len(spans) == 1
    assert spans[0]["fio2"] == 25.0
    assert spans[0]["to_min"] - spans[0]["from_min"] == 90

def test_blank_window2_start_follows_typed_window1():
    from mml_fio2_auc_sync import merge_dms_fio2_logs
    existing = [{"day": 1, "block": "0-12h", "start_time": "08:15", "entries": []}]
    w2 = [{"hour": 1, "fio2": 30, "source": "dms"}]
    out = merge_dms_fio2_logs(existing, 1, [], w2, birth_time="15:30")
    blk = next(l for l in out if l["block"] == "12-24h")
    assert blk["start_time"] == "20:15"


def test_both_blank_use_tob():
    from mml_fio2_auc_sync import merge_dms_fio2_logs
    w1 = [{"hour": 1, "fio2": 30, "source": "dms"}]
    out = merge_dms_fio2_logs([], 1, w1, w1, birth_time="15:30")
    starts = {l["block"]: l["start_time"] for l in out}
    assert starts == {"0-12h": "15:30", "12-24h": "03:30"}
