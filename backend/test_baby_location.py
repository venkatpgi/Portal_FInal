"""Outcome column location for babies still in hospital (PI 2026-12-07)."""
from baby_location import current_area, location_label


def test_latest_helper_day_wins():
    days = [(3, "NICU"), (9, "Nursery"), (5, "NICU")]
    assert current_area(days) == "Nursery"


def test_a_day_with_a_move_uses_the_last_area():
    assert current_area([(4, "NICU, Nursery")]) == "Nursery"


def test_blank_days_are_skipped_and_old_labels_mapped():
    assert current_area([(2, "AMCC-5B (NNN)"), (3, ""), (4, None)]) == "Nursery"
    assert current_area([(1, "KMC-N")]) == "KMC nursery"


def test_form_e_area_when_no_helper_location():
    assert current_area([], "Nursery") == "Nursery"
    assert current_area([(2, "")], "NICU") == "NICU"
    assert current_area([], None) is None


def test_label():
    assert location_label("01-A-004", "Nursery") == "In Nursery (AMCC 5A / 5B)"
    assert location_label("02-A-001", "Nursery") == "In Nursery"
    assert location_label("01-A-004", None) == "In NICU"
    assert location_label("01-A-002", "Other") == "In other area"
