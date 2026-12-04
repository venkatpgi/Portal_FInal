from datetime import date, datetime
from types import SimpleNamespace as NS

from death_alert import _email, form_i_death, grade_5_on_form, has_death_report, report_due


def test_due_is_24_hours_after_the_death():
    assert report_due(date(2026, 10, 30), "14:00") == datetime(2026, 10, 31, 14, 0)
    assert report_due(date(2026, 10, 30), None) == datetime(2026, 10, 31, 23, 59)
    assert report_due(None, "14:00") is None


def test_form_i_death_any_section_first_date_found():
    assert form_i_death(None) == (False, None, None)
    so = NS(mortality_7_days=None, death36=True, death36_date=date(2026, 10, 30), death36_time="14:00")
    assert form_i_death(so) == (True, date(2026, 10, 30), "14:00")
    assert form_i_death(NS(death36=True)) == (True, None, None)
    assert form_i_death(NS(death36=False)) == (False, None, None)


def test_a_grade_5_or_death_row_is_enough():
    assert not grade_5_on_form([{"description": "NEC", "grade": "3"}])
    assert grade_5_on_form([{"description": "NEC", "grade": "5"}])
    assert grade_5_on_form([{"description": "Death", "grade": None}])
    assert not grade_5_on_form(None)


def test_only_a_fatal_report_with_a_diagnosis_counts():
    fatal = NS(diagnosis="Shock", seriousness=["Death"], outcome=None)
    assert has_death_report([fatal])
    assert not has_death_report([NS(diagnosis="Shock", seriousness=[], outcome="Recovered")])
    assert not has_death_report([NS(diagnosis="", seriousness=["Death"], outcome="Fatal")])


def test_email_carries_ids_only():
    s = {"date": "2026-10-30", "time": "14:00", "due": "2026-10-31T14:00"}
    subject, html = _email("01-B-005", "PGIMER, Chandigarh", s, False)
    assert "Death recorded" in subject and "01-B-005" in subject
    assert "2026-10-31 14:00 IST" in html
    assert "Reminder" in _email("01-B-005", "PGIMER", s, True)[0]


def test_death_in_snapshot():
    """Helper 5 No, Form H Died or a Form I death is a death; anything else not."""
    from death_alert import _death_in
    assert _death_in({"survived_the_day": False}) and _death_in({"survived_the_day": "false"})
    assert _death_in({"outcome": "Died"}) and _death_in({"death36": True})
    assert not _death_in({"survived_the_day": True}) and not _death_in({"survived_the_day": None})
    assert not _death_in(None)


def test_correction_email_names_who_and_when_ids_only():
    from death_alert import _correction_email
    subject, html = _correction_email("01-A-005", "PGIMER, Chandigarh", "Priyanka Thakur",
                                      datetime(2026, 12, 4, 8, 0))
    assert subject.startswith("PORTAL: Correction: death entry removed") and "01-A-005" in subject
    assert "Priyanka Thakur at 04/12/2026 13:30 IST" in html
    assert "a staff member" in _correction_email("01-A-005", "PGIMER", None, None)[1]


def test_correction_sent_once_when_the_alerted_death_is_gone(monkeypatch):
    """PI 2026-12-04 (01-A-005): alerted, then the death is removed -> one correction."""
    import sys
    import types
    import death_alert as da
    sys.modules.setdefault("daily_query_email", types.SimpleNamespace(ALL_SITES="*", _site_display=lambda s: s))
    monkeypatch.setitem(sys.modules, "daily_query_email",
                        types.SimpleNamespace(ALL_SITES="*", _site_display=lambda s: s))
    alive = {"01-A-005": False, "01-B-005": True}
    monkeypatch.setattr(da, "status", lambda db, eid: {"died": alive[eid]})
    monkeypatch.setattr(da, "_episode_rows", lambda db, eid: [NS(created_at=datetime(2026, 12, 4, 6, 53))])
    monkeypatch.setattr(da, "_who_removed", lambda db, eid, since: ("Priyanka Thakur", datetime(2026, 12, 4, 8)))
    db = NS(execute=lambda *a, **k: NS(all=lambda: [("01-A-005", "PGIMER"), ("01-B-005", "PGIMER")]))
    mails, audits = [], []
    n = da.send_corrections(db, {"PGIMER": ["pi@x"], "*": ["global@x"]},
                            lambda to, subj, html: mails.append((to, subj)) or True,
                            lambda db, **kw: audits.append(kw))
    assert n == 1 and mails == [(["global@x", "pi@x"], "PORTAL: Correction: death entry removed — PGIMER — 01-A-005")]
    assert audits[0]["action"] == "RETRACTED" and audits[0]["enrollment_id"] == "01-A-005"
