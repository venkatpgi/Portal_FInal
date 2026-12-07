"""Form A rules found in the 2026-12-07 audit: ICF signature only with "Yes", GA days 0-6."""
from types import SimpleNamespace

from main import drop_signature_unless_consented


def _entry(consent):
    return SimpleNamespace(consent_given=consent, consent_signature_image="data:image/png;base64,AAA",
                           consent_obtained_by_signature="AAA", consent_signature_captured_at="2026-12-07T09:49")


def test_yes_keeps_the_signature():
    e = _entry("Yes")
    drop_signature_unless_consented(e)
    assert e.consent_signature_image and e.consent_obtained_by_signature and e.consent_signature_captured_at


def test_refusal_and_not_approached_drop_it():
    for consent in ("No", "Not approached", None, ""):
        e = _entry(consent)
        drop_signature_unless_consented(e)
        assert e.consent_signature_image is None
        assert e.consent_obtained_by_signature is None
        assert e.consent_signature_captured_at is None


def test_ga_days_must_be_0_to_6():
    import pytest
    from pydantic import ValidationError
    from schemas import ScreeningCreate
    base = dict(site_name="PGIMER", site_id="01", screened_by="X", mother_first_name="A",
                husband_first_name="B", gestation_weeks=30, exclusion_present=False)
    assert ScreeningCreate(**base, gestation_days=6).gestation_days == 6
    with pytest.raises(ValidationError):
        ScreeningCreate(**base, gestation_days=7)
