"""Gestational age at birth for PMA / follow-up (Form B + optional Form D NBS).

Lockstep with frontend `utils/gestation.resolveEffectiveGestation` and
mobile `resolveEffectiveGestation` in form_f_logic.dart.
"""
from __future__ import annotations

from typing import Any, Optional

NBS_DIFF_DAYS = 14


def _total_days(weeks: Optional[int], days: Optional[int] = 0) -> Optional[int]:
    if weeks is None:
        return None
    return int(weeks) * 7 + int(days or 0)


def _get(obj: Any, key: str, default=None):
    if obj is None:
        return default
    if isinstance(obj, dict):
        return obj.get(key, default)
    return getattr(obj, key, default)


def ga_at_birth(birth: Any, form_d: Any = None) -> tuple[Optional[int], Optional[int], str]:
    """(weeks, days, source) for PMA — randomization GA, else screening, else NBS."""
    screening_w = _get(birth, "gestation_weeks")
    screening_d = _get(birth, "gestation_days") or 0
    rand_w = _get(birth, "gestation_rand_weeks")
    rand_d = _get(birth, "gestation_rand_days")

    if rand_w is not None:
        baseline_w, baseline_d = int(rand_w), int(rand_d or 0)
        baseline_source = "Form B randomization"
    elif screening_w is not None:
        baseline_w, baseline_d = int(screening_w), int(screening_d or 0)
        baseline_source = "Form B screening"
    else:
        return None, None, ""

    form_d_method = _get(form_d, "ga_method")
    nbs_w = _get(form_d, "gestation_weeks")
    nbs_d = _get(form_d, "gestation_days")
    if form_d_method == "NBS" and nbs_w is not None and nbs_d is not None:
        base_total = _total_days(baseline_w, baseline_d)
        nbs_total = _total_days(int(nbs_w), int(nbs_d))
        if base_total is not None and nbs_total is not None and abs(nbs_total - base_total) > NBS_DIFF_DAYS:
            return int(nbs_w), int(nbs_d or 0), "Form D NBS"

    return baseline_w, baseline_d, baseline_source


def ga_at_birth_days(birth: Any, form_d: Any = None) -> Optional[int]:
    w, d, _ = ga_at_birth(birth, form_d)
    if w is None:
        return None
    return w * 7 + (d or 0)