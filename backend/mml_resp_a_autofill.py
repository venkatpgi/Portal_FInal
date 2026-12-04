"""Daily Monitoring Sheet (DMS, formerly "Helper 1") -> Helper 2 (RespCVNeuroLog)
autofill: 5.2.A respiratory (#3-5), 5.2.B blood gas (#8-10), 5.2.C episodes
(#13-15), and the 5.1.C/5.1.D/5.2.D presence-only fields (Vasoactive Drugs,
PDA Medical Rx, Postnatal Steroids)."""
from __future__ import annotations

import json
import re
from typing import Any, Dict, List, Optional

from dms_day_window import entry_in_window


def _win(
    effective: Optional[str],
    row: dict,
    sheet_date: Optional[str],
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> bool:
    return entry_in_window(
        effective or sheet_date or "",
        row,
        sheet_date,
        dob_ymd,
        tob_hm,
    )

PRESSURE_MODES = frozenset({"NIPPV", "SIMV", "AC", "A/C", "PSV", "HFOV"})
LOW_FLOW_MODES = frozenset({"NC", "HFNC"})
INVASIVE_ETT_MODES = frozenset({"SIMV", "AC", "PSV", "HFOV"})


def payload_keeping_first_entry_id(payload: Any, seen: set) -> Any:
    """Copy of a DMS sheet with readings whose ids were already kept removed.

    Pass the helper-day sheet first, then the next calendar record. A corrected
    hour then wins for every section: blood gas, episodes, feeds, drugs,
    glucose, transfusions. Does not mutate the stored row.
    """
    if payload is None:
        return None
    if isinstance(payload, dict):
        raw = payload.get("entries_json")
    else:
        raw = getattr(payload, "entries_json", None)
    entries = raw
    if isinstance(raw, str):
        try:
            entries = json.loads(raw)
        except (TypeError, ValueError):
            return payload
    if not isinstance(entries, dict):
        return payload
    changed = False
    filtered: Dict[str, Any] = {}
    for key, rows in entries.items():
        if not isinstance(rows, list):
            filtered[key] = rows
            continue
        kept = []
        for row in rows:
            if isinstance(row, dict):
                eid = str(row.get("id") or "").strip()
                if eid:
                    if eid in seen:
                        changed = True
                        continue
                    seen.add(eid)
            kept.append(row)
        if len(kept) != len(rows):
            changed = True
        filtered[key] = kept
    if not changed:
        return payload

    class _SheetCopy:
        pass

    copy = _SheetCopy()
    if isinstance(payload, dict):
        for key, value in payload.items():
            setattr(copy, key, value)
    else:
        for key in (
            "id", "record_date", "ph", "pao2", "paco2",
            "apnea_episodes", "desaturation_episodes", "severe_desaturation_episodes",
            "glucose", "axillary_temp", "respiratory_modes", "max_map_cpap",
            "max_map_cpap_secondary", "max_fio2", "cumulative_feed_volume",
            "transfusion_products",
        ):
            if hasattr(payload, key):
                setattr(copy, key, getattr(payload, key))
    copy.entries_json = filtered
    return copy


def _normalize_ymd(raw: Any) -> Optional[str]:
    if raw is None or raw == "":
        return None
    s = str(raw).strip()
    if re.match(r"^\d{4}-\d{2}-\d{2}", s):
        return s[:10]
    m = re.match(r"^(\d{1,2})[./-](\d{1,2})[./-](\d{4})$", s)
    if m:
        dd, mm, yyyy = m.group(1), m.group(2), m.group(3)
        return f"{yyyy}-{mm.zfill(2)}-{dd.zfill(2)}"
    return s[:10] if len(s) >= 10 else s


def _modes_list(row: Dict[str, Any]) -> List[str]:
    v = row.get("respiratory_modes")
    if isinstance(v, list):
        return [str(x).strip() for x in v if x]
    if isinstance(v, str) and v.strip():
        return [p.strip() for p in v.split(",") if p.strip()]
    return []


def normalize_helper_support_modes(modes: List[str]) -> List[str]:
    out: List[str] = []
    seen = set()
    for m in modes or []:
        if not m:
            continue
        norm = "AC" if m == "A/C" else m
        if norm not in seen:
            seen.add(norm)
            out.append(norm)
    return out


def get_map_cpap_mode(modes: List[str]) -> Optional[str]:
    if not modes:
        return None
    has_pressure = any(m in PRESSURE_MODES for m in modes)
    has_cpap = "CPAP" in modes
    if has_pressure and has_cpap:
        return "BOTH"
    if has_pressure:
        return "MAP"
    if has_cpap:
        return "CPAP"
    if any(m in LOW_FLOW_MODES for m in modes):
        return "NA"
    return None


def _push_num(arr: List[float], raw: Any) -> None:
    if raw is None or raw == "":
        return
    try:
        n = float(raw)
    except (TypeError, ValueError):
        return
    if n == n:  # not NaN
        arr.append(n)


def _mml_json_has_block(entries: Any, block_key: str) -> bool:
    """entries_json flowsheet block exists — denormalized flat columns may be stale."""
    return isinstance(entries, dict) and isinstance(entries.get(block_key), list)


def _resp_a_json_authoritative(entries: Any) -> bool:
    if _resp_a_hourly_sheet_has_entries(entries):
        return True
    return _mml_json_has_block(entries, "resp_a")


def _resp_a_hourly_sheet_has_entries(entries: Any) -> bool:
    """When hourly 5.2.A exists on the sheet, flat DB columns are a stale mirror — ignore them."""
    hourly = (entries or {}).get("resp_a_hourly") if isinstance(entries, dict) else None
    if not isinstance(hourly, list):
        return False
    for row in hourly:
        if not isinstance(row, dict):
            continue
        modes = _modes_list(row)
        has_nums = any(
            row.get(k) not in (None, "")
            for k in ("max_fio2", "max_map_cpap", "max_map_cpap_secondary")
        )
        if modes or has_nums:
            return True
    return False


def parse_resp_a_entries(
    payload: Any,
    record_date: Optional[str],
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> List[Dict[str, Any]]:
    if payload is None:
        return []
    if hasattr(payload, "__dict__"):
        data = {
            k: getattr(payload, k)
            for k in (
                "record_date",
                "entries_json",
                "respiratory_modes",
                "max_map_cpap",
                "max_map_cpap_secondary",
                "max_fio2",
            )
            if hasattr(payload, k)
        }
    else:
        data = dict(payload)

    rows: List[Dict[str, Any]] = []
    sheet_date = _normalize_ymd(data.get("record_date")) or _normalize_ymd(record_date)
    effective = _normalize_ymd(record_date) or sheet_date
    sheet_is_helper = bool(
        effective and data.get("record_date")
        and _normalize_ymd(data.get("record_date")) == effective
    )

    entries = data.get("entries_json")
    if isinstance(entries, str):
        try:
            entries = json.loads(entries)
        except (TypeError, ValueError):
            entries = None

    resp_a = (entries or {}).get("resp_a") if isinstance(entries, dict) else None
    if isinstance(resp_a, list):
        for row in resp_a:
            if not isinstance(row, dict):
                continue
            if not _win(effective, row, sheet_date, dob_ymd, tob_hm):
                continue
            modes = _modes_list(row)
            has_nums = any(
                row.get(k) not in (None, "")
                for k in ("max_fio2", "max_map_cpap", "max_map_cpap_secondary")
            )
            if modes or has_nums:
                rows.append(row)

    def append_flat() -> None:
        if effective and sheet_date and sheet_date != effective:
            return
        if _resp_a_json_authoritative(entries):
            return
        flat_modes = _modes_list({"respiratory_modes": data.get("respiratory_modes")})
        has_flat = bool(flat_modes) or any(
            data.get(k) not in (None, "")
            for k in ("max_fio2", "max_map_cpap", "max_map_cpap_secondary")
        )
        if not has_flat:
            return
        rows.append(
            {
                "date": sheet_date,
                "respiratory_modes": flat_modes,
                "max_map_cpap": data.get("max_map_cpap") or "",
                "max_map_cpap_secondary": data.get("max_map_cpap_secondary") or "",
                "max_fio2": data.get("max_fio2") or "",
            }
        )

    append_flat()
    if not rows and entries is None:
        append_flat()

    return rows


def _fmt_num(n: Optional[float]) -> Optional[str]:
    if n is None:
        return None
    r = round(n * 100) / 100
    return str(int(r)) if r == int(r) else str(r)


def _dedupe_rows_keep_first(rows: List[Dict[str, Any]]) -> List[Dict[str, Any]]:
    """Helper-day sheet is passed first. A copy of the same reading left on the
    next calendar record must not keep the old mode, MAP, or FiO₂."""
    seen = set()
    out: List[Dict[str, Any]] = []
    for row in rows:
        if not isinstance(row, dict):
            continue
        eid = str(row.get("id") or "").strip()
        if eid:
            if eid in seen:
                continue
            seen.add(eid)
        out.append(row)
    return out


def compute_resp_a_autofill(rows: List[Dict[str, Any]]) -> Dict[str, Any]:
    rows = _dedupe_rows_keep_first(rows)
    cpap_vals: List[float] = []
    map_vals: List[float] = []
    fio2_vals: List[float] = []
    mode_set: set = set()

    for row in rows:
        modes = _modes_list(row)
        for m in modes:
            mode_set.add(m)
        mode = get_map_cpap_mode(modes)
        if mode == "BOTH":
            _push_num(cpap_vals, row.get("max_map_cpap_secondary"))
            _push_num(map_vals, row.get("max_map_cpap"))
        elif mode == "CPAP":
            _push_num(cpap_vals, row.get("max_map_cpap"))
        elif mode == "MAP":
            _push_num(map_vals, row.get("max_map_cpap"))
        _push_num(fio2_vals, row.get("max_fio2"))

    modes_union = normalize_helper_support_modes(list(mode_set))
    aggregate = get_map_cpap_mode(modes_union)
    max_cpap = max(cpap_vals) if cpap_vals else None
    max_map = max(map_vals) if map_vals else None
    max_fio2 = max(fio2_vals) if fio2_vals else None

    map_cpap = None
    map_cpap_secondary = None
    if aggregate == "BOTH":
        map_cpap = max_map
        map_cpap_secondary = max_cpap
    elif aggregate == "CPAP":
        map_cpap = max_cpap
    elif aggregate == "MAP":
        map_cpap = max_map

    out = {
        "has_rows": len(rows) > 0,
        "modes_union": modes_union,
        "aggregate_mode": aggregate,
        "max_fio2": _fmt_num(max_fio2),
        "map_cpap": _fmt_num(map_cpap),
        "map_cpap_secondary": _fmt_num(map_cpap_secondary),
    }
    if max_fio2 is not None and max_fio2 > 21:
        out["supp_o2"] = True
    return out


def mml_resp_a_autofill_for_sheet(mml_row: Any, helper_calendar_date: str) -> Dict[str, Any]:
    rows = parse_resp_a_entries(mml_row, helper_calendar_date)
    return compute_resp_a_autofill(rows)


def parse_resp_a_hourly_support_rows(
    payload: Any,
    record_date: Optional[str],
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """Hourly 5.2.A rows (mode / pressures / FiO₂) for Helper 2 daily aggregates."""
    if payload is None:
        return []
    if hasattr(payload, "__dict__"):
        data = {
            k: getattr(payload, k)
            for k in ("record_date", "entries_json")
            if hasattr(payload, k)
        }
    else:
        data = dict(payload)
    entries = data.get("entries_json")
    if isinstance(entries, str):
        try:
            entries = json.loads(entries)
        except (TypeError, ValueError):
            entries = None
    hourly = (entries or {}).get("resp_a_hourly") if isinstance(entries, dict) else None
    if not isinstance(hourly, list):
        return []
    sheet_date = _normalize_ymd(data.get("record_date")) or _normalize_ymd(record_date)
    effective = _normalize_ymd(record_date) or sheet_date
    rows: List[Dict[str, Any]] = []
    for row in hourly:
        if not isinstance(row, dict):
            continue
        if not _win(effective, row, sheet_date, dob_ymd, tob_hm):
            continue
        modes = _modes_list(row)
        has_nums = any(
            row.get(k) not in (None, "")
            for k in ("max_fio2", "max_map_cpap", "max_map_cpap_secondary")
        )
        if modes or has_nums:
            rows.append(row)
    return rows


def _fio2_vals_from_resp_a_hourly(
    payload: Any,
    helper_calendar_date: str,
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> List[float]:
    if payload is None:
        return []
    if hasattr(payload, "__dict__"):
        data = {
            k: getattr(payload, k)
            for k in ("record_date", "entries_json")
            if hasattr(payload, k)
        }
    else:
        data = dict(payload)
    entries = data.get("entries_json")
    if isinstance(entries, str):
        try:
            entries = json.loads(entries)
        except (TypeError, ValueError):
            entries = None
    hourly = (entries or {}).get("resp_a_hourly") if isinstance(entries, dict) else None
    if not isinstance(hourly, list):
        return []
    sheet_date = _normalize_ymd(data.get("record_date")) or _normalize_ymd(helper_calendar_date)
    effective = _normalize_ymd(helper_calendar_date) or sheet_date
    sheet_is_helper = bool(
        effective and data.get("record_date")
        and _normalize_ymd(data.get("record_date")) == effective
    )
    vals: List[float] = []
    for row in hourly:
        if not isinstance(row, dict):
            continue
        if not _win(effective, row, sheet_date, dob_ymd, tob_hm):
            continue
        _push_num(vals, row.get("max_fio2"))
    return vals


def autofill_from_mml_rows(
    *mml_rows: Any,
    helper_calendar_date: str,
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> Dict[str, Any]:
    """Merge 5.2.A from one or more MML day rows for a helper calendar date."""
    rows: List[Dict[str, Any]] = []
    hourly_fio2: List[float] = []
    seen_ids = set()
    seen_entries = set()
    for mml in mml_rows:
        if mml is None:
            continue
        mid = getattr(mml, "id", None)
        if mid is not None and mid in seen_ids:
            continue
        if mid is not None:
            seen_ids.add(mid)
        fresh = []
        for row in (
            parse_resp_a_entries(mml, helper_calendar_date, dob_ymd, tob_hm)
            + parse_resp_a_hourly_support_rows(mml, helper_calendar_date, dob_ymd, tob_hm)
        ):
            eid = str(row.get("id") or "").strip() if isinstance(row, dict) else ""
            if eid and eid in seen_entries:
                continue
            if eid:
                seen_entries.add(eid)
            fresh.append(row)
        rows.extend(fresh)
        for row in fresh:
            _push_num(hourly_fio2, row.get("max_fio2") if isinstance(row, dict) else None)
    out = compute_resp_a_autofill(rows)
    if out.get("supp_o2") is not True and any(v > 21 for v in hourly_fio2):
        out["supp_o2"] = True
    return out


def calendar_date_for_nicu_day_from_birth(birth_date, nicu_day: int, birth_time=None) -> Optional[str]:
    """Sheet date of Helper day N: counted from the FIRST flow sheet
    (sheet_day.py, PI 2026-11-30), so pass the time of birth."""
    if birth_date is None or nicu_day is None or int(nicu_day) < 1:
        return None
    from datetime import timedelta
    from sheet_day import first_sheet_date

    d = first_sheet_date(birth_date, birth_time) + timedelta(days=int(nicu_day) - 1)
    return d.isoformat()


def _helper_resp_num_is_blank(field: str, val: Any) -> bool:
    if val is None:
        return True
    try:
        n = float(val)
    except (TypeError, ValueError):
        return not str(val).strip()
    if n == 0:
        return True
    if field == "max_fio2" and n == 21:
        return True
    return False


def overlay_resp_cv_day_from_autofill(record, autofill: Dict[str, Any]) -> None:
    """In-memory overlay on GET (does not commit). MML 5.2.A daily max is source of truth."""
    if not autofill.get("has_rows"):
        record.support_modes = ""
        record.respiratory_support = False
        record.endotracheal_intubation = False
        record.supp_o2 = False
        return
    modes = autofill.get("modes_union") or []
    if modes:
        record.support_modes = ", ".join(modes)
        record.respiratory_support = True
        norm_modes = {("AC" if m == "A/C" else m) for m in modes}
        if norm_modes & INVASIVE_ETT_MODES:
            record.endotracheal_intubation = True
        else:
            record.endotracheal_intubation = False

    def set_float_field(field: str, val: Any, blocked: bool) -> None:
        if blocked or val is None or val == "":
            return
        try:
            setattr(record, field, float(val))
        except (TypeError, ValueError):
            pass

    set_float_field(
        "max_fio2",
        autofill.get("max_fio2"),
        bool(getattr(record, "max_fio2_status", None)),
    )
    agg = autofill.get("aggregate_mode")
    map_blocked = bool(getattr(record, "map_cpap_status", None))
    map2_blocked = bool(getattr(record, "map_cpap_secondary_status", None))
    if agg == "BOTH":
        set_float_field("map_cpap", autofill.get("map_cpap"), map_blocked)
        set_float_field("map_cpap_secondary", autofill.get("map_cpap_secondary"), map2_blocked)
    elif agg in ("CPAP", "MAP"):
        set_float_field("map_cpap", autofill.get("map_cpap"), map_blocked)

    if autofill.get("supp_o2") is True:
        record.supp_o2 = True
    else:
        record.supp_o2 = False


NOT_RECORDED_LABEL = "Not Recorded / Not Done"


def _mml_json_entry_has_data(entry: Dict[str, Any]) -> bool:
    if not entry:
        return False
    for key, val in entry.items():
        if key in ("id", "date", "time"):
            continue
        if val is None:
            continue
        if isinstance(val, list):
            if val:
                return True
            continue
        if isinstance(val, bool):
            return True
        if str(val).strip():
            return True
    return False


def _push_int(arr: List[int], raw: Any) -> None:
    if raw is None or raw == "":
        return
    try:
        n = int(float(raw))
    except (TypeError, ValueError):
        return
    if n >= 0:
        arr.append(n)


def parse_resp_c_entries(
    payload: Any,
    record_date: Optional[str],
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> Dict[str, List[int]]:
    out: Dict[str, List[int]] = {
        "apnea": [],
        "desaturation": [],
        "severe_desat": [],
    }
    if payload is None:
        return out
    if hasattr(payload, "__dict__"):
        data = {
            k: getattr(payload, k)
            for k in (
                "record_date",
                "entries_json",
                "apnea_episodes",
                "desaturation_episodes",
                "severe_desaturation_episodes",
            )
            if hasattr(payload, k)
        }
    else:
        data = dict(payload)

    sheet_date = _normalize_ymd(data.get("record_date")) or _normalize_ymd(record_date)
    effective = _normalize_ymd(record_date) or sheet_date
    sheet_is_helper = bool(
        effective and data.get("record_date")
        and _normalize_ymd(data.get("record_date")) == effective
    )

    entries = data.get("entries_json")
    if isinstance(entries, str):
        try:
            entries = json.loads(entries)
        except (TypeError, ValueError):
            entries = None

    resp_c = (entries or {}).get("resp_c") if isinstance(entries, dict) else None
    if isinstance(resp_c, list):
        for row in resp_c:
            if not isinstance(row, dict):
                continue
            if not _win(effective, row, sheet_date, dob_ymd, tob_hm):
                continue
            if not _mml_json_entry_has_data(row):
                continue
            _push_int(out["apnea"], row.get("apnea_episodes"))
            _push_int(out["desaturation"], row.get("desaturation_episodes"))
            _push_int(out["severe_desat"], row.get("severe_desaturation_episodes"))

    collected = any(out[k] for k in out)
    if not _mml_json_has_block(entries, "resp_c") and (entries is None or not collected):
        _push_int(out["apnea"], data.get("apnea_episodes"))
        _push_int(out["desaturation"], data.get("desaturation_episodes"))
        _push_int(out["severe_desat"], data.get("severe_desaturation_episodes"))

    return out


def compute_resp_c_autofill(readings: Dict[str, List[int]]) -> Dict[str, Any]:
    result: Dict[str, Any] = {"has_rows": False}
    for key, field in (
        ("apnea", "apnea_count"),
        ("desaturation", "desaturation_count"),
        ("severe_desat", "severe_desaturation_count"),
    ):
        vals = readings.get(key) or []
        if vals:
            result["has_rows"] = True
            total = sum(vals)
            result[field] = str(total)
    return result


def autofill_resp_c_from_mml_rows(
    *mml_rows: Any,
    helper_calendar_date: str,
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> Dict[str, Any]:
    merged: Dict[str, List[int]] = {
        "apnea": [],
        "desaturation": [],
        "severe_desat": [],
    }
    seen_ids = set()
    seen_entries: set = set()
    for mml in mml_rows:
        if mml is None:
            continue
        mid = getattr(mml, "id", None)
        if mid is not None and mid in seen_ids:
            continue
        if mid is not None:
            seen_ids.add(mid)
        parsed = parse_resp_c_entries(
            payload_keeping_first_entry_id(mml, seen_entries),
            helper_calendar_date, dob_ymd, tob_hm,
        )
        for k in merged:
            merged[k].extend(parsed.get(k) or [])
    return compute_resp_c_autofill(merged)


def overlay_resp_cv_episodes_from_mml(record, episode_autofill: Dict[str, Any]) -> None:
    """In-memory overlay on GET — DMS 5.2.C daily sums for Helper 2 #13–#15."""
    def blocked(field: str) -> bool:
        cur = getattr(record, field, None)
        return cur == NOT_RECORDED_LABEL

    if not episode_autofill.get("has_rows"):
        for field in (
            "apnea_count",
            "desaturation_count",
            "severe_desaturation_count",
        ):
            if not blocked(field):
                setattr(record, field, "")
        return

    for field in (
        "apnea_count",
        "desaturation_count",
        "severe_desaturation_count",
    ):
        val = episode_autofill.get(field)
        if val is None or val == "":
            continue
        if blocked(field):
            continue
        setattr(record, field, str(val))


def _push_gas(arr: List[float], raw: Any) -> None:
    if raw is None or raw == "":
        return
    try:
        n = float(raw)
    except (TypeError, ValueError):
        return
    if n > 0:
        arr.append(n)


def parse_resp_b_entries(
    payload: Any,
    record_date: Optional[str],
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> Dict[str, List[float]]:
    out: Dict[str, List[float]] = {"ph": [], "pao2": [], "paco2": []}
    if payload is None:
        return out
    if hasattr(payload, "__dict__"):
        data = {
            k: getattr(payload, k)
            for k in ("record_date", "entries_json", "ph", "pao2", "paco2")
            if hasattr(payload, k)
        }
    else:
        data = dict(payload)

    sheet_date = _normalize_ymd(data.get("record_date")) or _normalize_ymd(record_date)
    effective = _normalize_ymd(record_date) or sheet_date
    sheet_is_helper = bool(
        effective and data.get("record_date")
        and _normalize_ymd(data.get("record_date")) == effective
    )

    entries = data.get("entries_json")
    if isinstance(entries, str):
        try:
            entries = json.loads(entries)
        except (TypeError, ValueError):
            entries = None

    resp_b = (entries or {}).get("resp_b") if isinstance(entries, dict) else None
    if isinstance(resp_b, list):
        for row in resp_b:
            if not isinstance(row, dict):
                continue
            if not _win(effective, row, sheet_date, dob_ymd, tob_hm):
                continue
            if not _mml_json_entry_has_data(row):
                continue
            _push_gas(out["ph"], row.get("ph"))
            _push_gas(out["pao2"], row.get("pao2"))
            _push_gas(out["paco2"], row.get("paco2"))

    if not _mml_json_has_block(entries, "resp_b") and entries is None:
        _push_gas(out["ph"], data.get("ph"))
        _push_gas(out["pao2"], data.get("pao2"))
        _push_gas(out["paco2"], data.get("paco2"))

    return out


def parse_resp_b_ph_rows(
    payload: Any,
    record_date: Optional[str],
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> List[Dict[str, Any]]:
    """DMS 5.2.B rows with numeric pH → Helper 5 ph_readings_json shape."""
    if payload is None:
        return []
    if hasattr(payload, "__dict__"):
        data = {
            k: getattr(payload, k)
            for k in ("record_date", "entries_json", "ph", "pao2", "paco2")
            if hasattr(payload, k)
        }
    else:
        data = dict(payload)

    sheet_date = _normalize_ymd(data.get("record_date")) or _normalize_ymd(record_date)
    effective = _normalize_ymd(record_date) or sheet_date
    sheet_is_helper = bool(
        effective and data.get("record_date")
        and _normalize_ymd(data.get("record_date")) == effective
    )

    entries = data.get("entries_json")
    if isinstance(entries, str):
        try:
            entries = json.loads(entries)
        except (TypeError, ValueError):
            entries = None

    out: List[Dict[str, Any]] = []

    def append_ph(raw_ph: Any, row: Optional[Dict[str, Any]]) -> None:
        if raw_ph is None or raw_ph == "":
            return
        try:
            n = float(raw_ph)
        except (TypeError, ValueError):
            return
        if not (n > 0) or n != n:
            return
        r = row or {}
        rd = _normalize_ymd(r.get("date")) if r.get("date") not in (None, "") else sheet_date
        out.append({
            "id": r.get("id") or f"mml-ph-{len(out)}",
            "date": rd or effective or "",
            "time": str(r.get("time") or r.get("slot_time") or "").strip(),
            "ph": _fmt_num(n),
        })

    resp_b = (entries or {}).get("resp_b") if isinstance(entries, dict) else None
    if isinstance(resp_b, list):
        for row in resp_b:
            if not isinstance(row, dict):
                continue
            if not _win(effective, row, sheet_date, dob_ymd, tob_hm):
                continue
            if not _mml_json_entry_has_data(row):
                continue
            append_ph(row.get("ph"), row)
    elif not _mml_json_has_block(entries, "resp_b") and entries is None:
        append_ph(data.get("ph"), None)

    return out


def compute_resp_b_autofill(readings: Dict[str, List[float]]) -> Dict[str, Any]:
    result: Dict[str, Any] = {"has_rows": False}
    ph = readings.get("ph") or []
    pao2 = readings.get("pao2") or []
    paco2 = readings.get("paco2") or []
    if ph:
        result["has_rows"] = True
        result["lowest_ph"] = _fmt_num(min(ph))
    if pao2:
        result["has_rows"] = True
        lo, hi = min(pao2), max(pao2)
        result["pao2_low"] = _fmt_num(lo)
        result["pao2_high"] = _fmt_num(hi)
    if paco2:
        result["has_rows"] = True
        lo, hi = min(paco2), max(paco2)
        result["paco2_low"] = _fmt_num(lo)
        result["paco2_high"] = _fmt_num(hi)
    return result


def autofill_resp_b_from_mml_rows(
    *mml_rows: Any,
    helper_calendar_date: str,
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> Dict[str, Any]:
    merged: Dict[str, List[float]] = {"ph": [], "pao2": [], "paco2": []}
    seen_ids = set()
    seen_entries: set = set()
    for mml in mml_rows:
        if mml is None:
            continue
        mid = getattr(mml, "id", None)
        if mid is not None and mid in seen_ids:
            continue
        if mid is not None:
            seen_ids.add(mid)
        parsed = parse_resp_b_entries(
            payload_keeping_first_entry_id(mml, seen_entries),
            helper_calendar_date, dob_ymd, tob_hm,
        )
        for k in merged:
            merged[k].extend(parsed.get(k) or [])
    return compute_resp_b_autofill(merged)


def _range_not_recorded(val: Any) -> bool:
    if val is None:
        return False
    s = str(val).strip()
    return s == NOT_RECORDED_LABEL or s.lower() == "not done"


def overlay_resp_cv_blood_gas_from_mml(record, blood_gas: Dict[str, Any]) -> None:
    """In-memory overlay on GET — DMS 5.2.B for Helper 2 #8–#10."""
    if not blood_gas.get("has_rows"):
        if not _range_not_recorded(getattr(record, "lowest_ph", None)):
            record.lowest_ph = ""
        if not _range_not_recorded(getattr(record, "pao2_range", None)):
            record.pao2_range = ""
        if not _range_not_recorded(getattr(record, "paco2_range", None)):
            record.paco2_range = ""
        return
    if not _range_not_recorded(getattr(record, "lowest_ph", None)):
        lp = blood_gas.get("lowest_ph")
        if lp is not None:
            record.lowest_ph = str(lp)
    if not _range_not_recorded(getattr(record, "pao2_range", None)):
        lo, hi = blood_gas.get("pao2_low"), blood_gas.get("pao2_high")
        if lo is not None and hi is not None:
            record.pao2_range = f"{lo}-{hi}"
    if not _range_not_recorded(getattr(record, "paco2_range", None)):
        lo, hi = blood_gas.get("paco2_low"), blood_gas.get("paco2_high")
        if lo is not None and hi is not None:
            record.paco2_range = f"{lo}-{hi}"


# ── Generic "presence of a list-type field means an event occurred" overlay ──
# Covers 5.1.C (Vasoactive Drugs), 5.1.D (PDA Medical Rx), 5.2.D (Postnatal
# Steroids) — three DMS blocks that were captured but had zero downstream
# consumer (2026-09 Helper 2-5 field audit). Unlike resp_a/b/c above, Helper 2's
# own target fields for these three are plain booleans with no `*_status`
# escape hatch, so — matching how respiratory_support/support_modes already
# behave in overlay_resp_cv_day_from_autofill — MML wins outright whenever it
# has any qualifying entry, same as every other field in that function.

def _list_field_values(
    payload: Any,
    record_date: Optional[str],
    block_key: str,
    list_key: str,
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> List[str]:
    """Distinct, non-empty values of a list-type field across one MML day
    row's `block_key` entries dated for `record_date` (same per-entry date
    matching as parse_resp_a_entries)."""
    if payload is None:
        return []
    if hasattr(payload, "__dict__"):
        data = {
            k: getattr(payload, k)
            for k in ("record_date", "entries_json")
            if hasattr(payload, k)
        }
    else:
        data = dict(payload)

    sheet_date = _normalize_ymd(data.get("record_date")) or _normalize_ymd(record_date)
    effective = _normalize_ymd(record_date) or sheet_date
    sheet_is_helper = bool(
        effective and data.get("record_date")
        and _normalize_ymd(data.get("record_date")) == effective
    )

    entries = data.get("entries_json")
    if isinstance(entries, str):
        try:
            entries = json.loads(entries)
        except (TypeError, ValueError):
            entries = None

    block = (entries or {}).get(block_key) if isinstance(entries, dict) else None
    out: List[str] = []
    if isinstance(block, list):
        for row in block:
            if not isinstance(row, dict):
                continue
            if not _win(effective, row, sheet_date, dob_ymd, tob_hm):
                continue
            vals = row.get(list_key)
            if isinstance(vals, list):
                out.extend(str(v).strip() for v in vals if str(v).strip())
            elif isinstance(vals, str) and vals.strip():
                out.extend(p.strip() for p in vals.split(",") if p.strip())
    return out


def compute_list_field_autofill(values: List[str]) -> Dict[str, Any]:
    seen: List[str] = []
    for v in values:
        if v not in seen:
            seen.append(v)
    return {"has_rows": bool(seen), "values": seen}


def autofill_list_field_from_mml_rows(
    *mml_rows: Any,
    block_key: str,
    list_key: str,
    helper_calendar_date: str,
    value_map: Optional[Dict[str, str]] = None,
    dob_ymd: Optional[str] = None,
    tob_hm: Optional[str] = None,
) -> Dict[str, Any]:
    """Merge one MML block's list-type field across one or more MML day rows
    for a helper calendar date — same shape as autofill_from_mml_rows etc.
    `value_map` translates DMS's own option wording into Helper 2's, for
    blocks where the two forms independently picked different terms for the
    same thing (e.g. DMS's "Epinephrine"/"Norepinephrine" vs Helper 2's own
    "Adrenaline"/"Noradrenaline" pills) — without it, a token that only
    matches on one side would silently fail every downstream exact-string
    check that reads Helper 2's own vocabulary (its own pill "on" state,
    and Form H's inotrope_adr/inotrope_nadr detection)."""
    merged: List[str] = []
    seen_ids = set()
    seen_entries: set = set()
    for mml in mml_rows:
        if mml is None:
            continue
        mid = getattr(mml, "id", None)
        if mid is not None and mid in seen_ids:
            continue
        if mid is not None:
            seen_ids.add(mid)
        merged.extend(
            _list_field_values(
                payload_keeping_first_entry_id(mml, seen_entries),
                helper_calendar_date, block_key, list_key, dob_ymd, tob_hm,
            )
        )
    if value_map:
        merged = [value_map.get(v, v) for v in merged]
    return compute_list_field_autofill(merged)


def overlay_boolean_presence_from_mml(
    record: Any, autofill: Dict[str, Any], bool_field: str, list_field: Optional[str] = None,
) -> None:
    """In-memory overlay on GET — DMS presence is source of truth for bool/list pairs."""
    if not autofill.get("has_rows"):
        setattr(record, bool_field, False)
        if list_field is not None:
            setattr(record, list_field, "")
        return
    setattr(record, bool_field, True)
    if list_field is not None:
        values = autofill.get("values") or []
        setattr(record, list_field, ", ".join(values) if values else "")


def _normalize_pda_agent_token(raw: Any) -> Optional[str]:
    if raw is None:
        return None
    s = str(raw).strip()
    if not s:
        return None
    low = s.lower()
    if low in ("indo", "indomethacin"):
        return "Indo"
    if low in ("ibu", "ibuprofen"):
        return "Ibu"
    if low in ("pcm", "paracetamol", "acetaminophen"):
        return "PCM"
    if s in ("Indo", "Ibu", "PCM"):
        return s
    return None


def _parse_pda_dose_mg_kg(raw: Any) -> Optional[float]:
    if raw is None or raw == "":
        return None
    try:
        return float(raw)
    except (TypeError, ValueError):
        m = re.match(r"^\s*(\d+(?:\.\d+)?)", str(raw))
        return float(m.group(1)) if m else None


def _pda_agents_from_field(vals: Any, agents: set[str]) -> bool:
    found = False
    if isinstance(vals, list):
        for v in vals:
            a = _normalize_pda_agent_token(v)
            if a:
                agents.add(a)
                found = True
    elif isinstance(vals, str) and vals.strip():
        for part in vals.split(","):
            a = _normalize_pda_agent_token(part)
            if a:
                agents.add(a)
                found = True
    return found


def collect_pda_medical_from_mml_logs(mml_logs) -> Dict[str, Any]:
    """Scan every DMS 5.1.E (`cv_d`) row for Form H HS-PDA / PDA medical Rx."""
    agents: set[str] = set()
    doses: List[float] = []
    course_count = 0
    any_filled = False
    # Per-agent tallies for the split Form H items 129–130. A course counts
    # toward every agent named on that entry; its dose is attributed only
    # when the entry names exactly one agent (a shared dose can't be split).
    agent_courses: Dict[str, int] = {}
    agent_doses: Dict[str, List[float]] = {}

    def _tally(entry_agents: set, dose: Optional[float]) -> None:
        for a in entry_agents:
            agent_courses[a] = agent_courses.get(a, 0) + 1
        if dose is not None and len(entry_agents) == 1:
            agent_doses.setdefault(next(iter(entry_agents)), []).append(dose)

    for row in mml_logs or []:
        row_had_entries = False
        if row.entries_json:
            try:
                parsed = (
                    json.loads(row.entries_json)
                    if isinstance(row.entries_json, str)
                    else row.entries_json
                )
                for entry in (parsed or {}).get("cv_d", []) or []:
                    if not _mml_json_entry_has_data(entry):
                        continue
                    row_had_entries = True
                    had_course = False
                    entry_agents: set[str] = set()
                    if _pda_agents_from_field(entry.get("pda_agent"), entry_agents):
                        agents.update(entry_agents)
                        any_filled = True
                        had_course = True
                    dose = _parse_pda_dose_mg_kg(entry.get("pda_dose"))
                    if dose is not None:
                        doses.append(dose)
                        any_filled = True
                        had_course = True
                    if had_course:
                        course_count += 1
                        _tally(entry_agents, dose)
            except (TypeError, ValueError):
                pass
        if not row_had_entries:
            legacy_agents = getattr(row, "pda_agent", None)
            legacy_dose = getattr(row, "pda_dose", None)
            had_course = False
            row_agents: set[str] = set()
            if _pda_agents_from_field(legacy_agents, row_agents):
                agents.update(row_agents)
                any_filled = True
                had_course = True
            elif isinstance(legacy_agents, str) and legacy_agents.strip():
                any_filled = True
                had_course = True
            dose = _parse_pda_dose_mg_kg(legacy_dose)
            if dose is not None:
                doses.append(dose)
                any_filled = True
                had_course = True
            if had_course:
                course_count += 1
                _tally(row_agents, dose)

    per_agent: Dict[str, Dict[str, Any]] = {}
    for a in agents:
        n = agent_courses.get(a, 0)
        d = agent_doses.get(a)
        per_agent[a] = {
            "courses": str(min(n, 4)) if n else None,
            "cumulative_dose": round(sum(d), 2) if d else None,
        }

    cumulative = sum(doses) if doses else None
    courses = str(min(course_count, 4)) if course_count else None
    return {
        "any": any_filled,
        "agents": agents,
        "cumulative_dose": cumulative,
        "courses": courses,
        "per_agent": per_agent,
    }
