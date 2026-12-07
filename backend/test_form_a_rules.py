"""Form A rules found in the 2026-12-07 audit: GA days 0-6.

The audit's "signature only with Yes" rule was taken out (PI 2026-12-07: not
decided): a refused Form A keeps any signature it already has."""
import pytest
from pydantic import ValidationError

import main
from schemas import ScreeningCreate


def test_no_rule_removes_a_refusal_signature():
    assert not hasattr(main, "drop_signature_unless_consented")


def test_ga_days_must_be_0_to_6():
    base = dict(site_name="PGIMER", site_id="01", screened_by="X", mother_first_name="A",
                husband_first_name="B", gestation_weeks=30, exclusion_present=False)
    assert ScreeningCreate(**base, gestation_days=6).gestation_days == 6
    with pytest.raises(ValidationError):
        ScreeningCreate(**base, gestation_days=7)
