"""Form B time cross-checks (gap list 2026-12-11, B5; user 2026-12-12).

The form warns under the fields and Save asks once; when it is saved anyway
the data query FORMB_TIME_CONFLICT follows it up. Same rules as the web
(frontend-app/src/utils/formBTimeChecks.js) and the app
(lib/utils/form_b_time_checks.dart).

- 37. SpO2 at 5 min above 80%, but 38. Time to SpO2 > 80% later than 05:00.
- 28. Duration of PPV (sec) longer than 45. Total time for resuscitation (sec).
- 33 (a) Deferred clamping but 35. Cord clamping time from birth under 30 sec
  (user 2026-12-18).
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


def resus_seconds(v):
    """45. Total time for resuscitation: whole seconds (user 2026-12-24);
    an old MM:SS value is still read."""
    n = _num(v)
    return n if n is not None else mmss_to_seconds(v)


def ppv_total_note(ppv_seconds, total_resus) -> str:
    """total_resus_time is stored as seconds (or NA after a resuscitation failure)."""
    if str(total_resus or "").strip() == NA:
        return ""
    p, t = _num(ppv_seconds), resus_seconds(total_resus)
    if p is None or t is None or p <= t:
        return ""
    return (f"28. Duration of PPV ({p} sec) is longer than 45. Total time for resuscitation "
            f"({t} sec). Check both.")


DEFERRED_MIN_SEC = 30


def deferred_clamp_note(method, cord_clamp_sec) -> str:
    sec = _num(cord_clamp_sec)
    if method != "Deferred clamping" or sec is None or sec >= DEFERRED_MIN_SEC:
        return ""
    when = ("is the same as Time of Birth (11)" if sec == 0
            else f"is only {sec} sec after Time of Birth (11)")
    return (f"Deferred clamping (33 a) means the cord is clamped at least {DEFERRED_MIN_SEC} sec after birth, "
            f"but Cord clamped at (34) {when}. Check the times or the method.")


def ppv_efforts_note(ppv_seconds, efforts_seconds) -> str:
    """28. Duration of PPV longer than 36. Time to spontaneous respiratory
    efforts (user 2026-12-18; PI 2026-12-27: warning, Save asks once, data
    query -- not a refusal). "NA" (resuscitation failure) = no check."""
    if str(efforts_seconds or "").strip().upper() == NA:
        return ""
    p, r = _num(ppv_seconds), _num(efforts_seconds)
    # 36 must be MORE than 28, never equal (user 2026-12-28, time keeping SOP)
    if p is None or r is None or p < r:
        return ""
    if p == r:
        return (f"36. Time to spontaneous respiratory efforts ({r} sec) is the same as 28. Duration of PPV "
                f"({p} sec). It must be more than the duration of PPV. Check both.")
    return (f"28. Duration of PPV ({p} sec) is longer than 36. Time to spontaneous respiratory efforts "
            f"({r} sec). 36 must be more than 28. Check both.")


def efforts_total_note(efforts_seconds, total_resus) -> str:
    """45. Total time for resuscitation can equal 36. Time to spontaneous
    respiratory efforts, never be less (user 2026-12-28, time keeping SOP).
    The forms refuse it on Save; this catches older saves."""
    if str(efforts_seconds or "").strip().upper() == NA or str(total_resus or "").strip().upper() == NA:
        return ""
    r, t = _num(efforts_seconds), resus_seconds(total_resus)
    if r is None or t is None or t >= r:
        return ""
    return (f"45. Total time for resuscitation ({t} sec) is less than 36. Time to spontaneous respiratory "
            f"efforts ({r} sec). It must be equal to or more. Check both.")


def cord_same_as_birth_note(cord_clamp_sec) -> str:
    """34. Cord clamped at must be at least 1 sec after 11. Time of Birth
    (user 2026-12-28, time keeping SOP). The forms refuse it on Save."""
    if _num(cord_clamp_sec) != 0:
        return ""
    return ("Cord clamped at (34) is the same as Time of Birth (11): the cord is clamped at least 1 sec "
            "after birth. Check both times.")


def problems(row) -> list:
    """row: anything with spo2_5min, time_to_spo2_80, ppv_duration, total_resus_time,
    placental_transfusion, transfusion_method, cord_clamp_time."""
    g = (lambda k: row.get(k)) if isinstance(row, dict) else (lambda k: getattr(row, k, None))
    pt = g("placental_transfusion")   # stored as a boolean; "Yes" from a form
    method = g("transfusion_method") if pt is True or pt == "Yes" else None
    return [n for n in (spo2_time_note(g("spo2_5min"), g("time_to_spo2_80")),
                        ppv_total_note(g("ppv_duration"), g("total_resus_time")),
                        ppv_efforts_note(g("ppv_duration"), g("time_to_respiration"))
                        if g("randomised") is not False else "",
                        efforts_total_note(g("time_to_respiration"), g("total_resus_time")),
                        cord_same_as_birth_note(g("cord_clamp_time")),
                        deferred_clamp_note(method, g("cord_clamp_time"))
                        if _num(g("cord_clamp_time")) != 0 else "") if n]


def initial_steps_note(poor_resp, poor_tone, hr_above_100, initial_steps, not_done) -> str:
    """22. Initial steps Not required although 19, 20 or 21 shows the baby was
    not normal at birth (user 2026-12-26: warn, Save asks once, data query
    FORMB_INITIAL_STEPS_CONFLICT). Same rule as the web initialStepsNote."""
    if initial_steps is not False or not_done is True:
        return ""
    abnormal = [t for ok, t in ((poor_resp is True, "19. Respiratory effort is Absent/poor"),
                                (poor_tone is True, "20. Muscle tone is Limp/poor"),
                                (hr_above_100 is False, "21. HR < 100 is Yes")) if ok]
    if not abnormal:
        return ""
    return (f"22. Initial steps is Not required, but {', '.join(abnormal)}. "
            "A baby like this needs initial steps. Check the data.")
