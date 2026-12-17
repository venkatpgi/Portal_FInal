"""Dashboard "Open SAEs": which SAE outcomes count as open."""
from routers.dashboard import sae_is_open


def test_fatal_ongoing_at_death_is_closed():
    # Form Y stores an SAE that led to the death as ongoing (PI 2026-12-04)
    assert sae_is_open("Fatal", True) is False
    assert sae_is_open("fatal", False) is False


def test_final_outcomes_are_closed():
    for out in ("Resolved", "Recovered", "Resolved with Sequelae"):
        assert sae_is_open(out, False) is False, out


def test_unfinished_outcomes_stay_open():
    for out in ("Resolving", "Not Resolved", "", None):
        assert sae_is_open(out, False) is True, out
    assert sae_is_open("Resolved", True) is True  # still marked ongoing
