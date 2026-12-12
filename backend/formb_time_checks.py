"""Form B time cross-checks (gap list 2026-12-11, B5; user 2026-12-12).

The form warns under the fields and Save asks once; when it is saved anyway
the data query FORMB_TIME_CONFLICT follows it up. Same rules as the web
(frontend-app/src/utils/formBTimeChecks.js) and the app
(lib/utils/form_b_time_checks.dart).

- 37. SpO2 at 5 min above 80%, but 38. Time to SpO2 > 80% later than 05:00.
- 28. Duration of PPV (sec) longer than 45. Total time for resuscitation (MM:SS).
"""
import re

NA = "NA"


def mmss_to_seconds(v):
    m = re.match(r"^(\d{1,3}):([0-5]\d)$", str(v or "").strip())
    return int(m.group(1)) * 60 + int(m.group(2)) if m else None


def _num(v):
    s = str(v if v is not None else "").strip()
    return int(s) if s.isdigit() else None


def _mmss(sec: int) -> str:
    return f"{sec // 60:02d}:{sec % 60:02d}"


def spo2_time_note(spo2_5min, time_to_spo2_80_sec) -> str:
    """time_to_spo2_80 is stored in seconds."""
    s, t = _num(spo2_5min), _num(time_to_spo2_80_sec)
    if s is None or t is None or s <= 80 or t <= 300:
        return ""
    return (f"37. SpO2 at 5 min is {s}%, so it was above 80% by 05:00, but 38. Time to SpO2 > 80% "
            f"is {_mmss(t)}. Check both.")


def ppv_total_note(ppv_seconds, total_resus) -> str:
    """total_resus_time is stored as MM:SS (or NA after a resuscitation failure)."""
    if str(total_resus or "").strip() == NA:
        return ""
    p, t = _num(ppv_seconds), mmss_to_seconds(total_resus)
    if p is None or t is None or p <= t:
        return ""
    return (f"28. Duration of PPV ({p} sec) is longer than 45. Total time for resuscitation "
            f"({_mmss(t)} = {t} sec). Check both.")


def problems(row) -> list:
    """row: anything with spo2_5min, time_to_spo2_80, ppv_duration, total_resus_time."""
    g = (lambda k: row.get(k)) if isinstance(row, dict) else (lambda k: getattr(row, k, None))
    return [n for n in (spo2_time_note(g("spo2_5min"), g("time_to_spo2_80")),
                        ppv_total_note(g("ppv_duration"), g("total_resus_time"))) if n]
