"""Form B/C pathway flags (consented babies)."""

GA_GE_32_REASON = "GA ≥ 32 weeks"


def ga_ge_32_excluded(birth) -> bool:
    """Not randomised because GA crossed 32 weeks — maternal Form C not required."""
    if birth is None or birth.randomised is not False:
        return False
    return (birth.enrollment_reason_not_randomized or "").strip() == GA_GE_32_REASON