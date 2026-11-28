"""gestation_at_birth.py — PMA baseline from randomization + NBS."""
from types import SimpleNamespace

import gestation_at_birth as gab


def test_prefers_randomization_over_screening():
    br = SimpleNamespace(
        gestation_weeks=28, gestation_days=0,
        gestation_rand_weeks=28, gestation_rand_days=3,
    )
    w, d, src = gab.ga_at_birth(br)
    assert (w, d) == (28, 3)
    assert "randomization" in src


def test_screening_when_no_randomization():
    br = SimpleNamespace(gestation_weeks=29, gestation_days=2, gestation_rand_weeks=None)
    w, d, _ = gab.ga_at_birth(br)
    assert (w, d) == (29, 2)


def test_nbs_when_diff_over_14_days():
    br = SimpleNamespace(
        gestation_weeks=30, gestation_days=0,
        gestation_rand_weeks=30, gestation_rand_days=0,
    )
    fd = SimpleNamespace(ga_method="NBS", gestation_weeks=27, gestation_days=1)
    w, d, src = gab.ga_at_birth(br, fd)
    assert (w, d) == (27, 1)
    assert src == "Form D NBS"