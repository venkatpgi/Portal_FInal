"""Helper day lock rules found in the 2026-12-07 audit."""
from datetime import datetime, timedelta
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

from main import helper_day_changes, refuse_locked_helper_day


def _day(status, override_minutes=None):
    until = datetime.utcnow() + timedelta(minutes=override_minutes) if override_minutes is not None else None
    return SimpleNamespace(submission_status=status, override_unlocked_until=until)


def test_post_upsert_refuses_a_locked_day_without_override():
    with pytest.raises(HTTPException) as e:
        refuse_locked_helper_day(_day("submitted"))
    assert e.value.status_code == 403
    with pytest.raises(HTTPException):
        refuse_locked_helper_day(_day("submitted", override_minutes=-5))   # expired override
    refuse_locked_helper_day(_day("submitted", override_minutes=60))       # active override
    refuse_locked_helper_day(_day("draft"))


def test_correction_on_a_locked_day_keeps_it_locked():
    sent = {"weight_kg": "1.2", "submission_status": "draft", "submitted_by": "x"}
    assert helper_day_changes(_day("submitted", 60), sent) == {"weight_kg": "1.2"}
    assert helper_day_changes(_day("draft"), sent) == sent
