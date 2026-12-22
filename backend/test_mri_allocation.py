"""MRI subset allocation at 34 weeks PMA (PI 2026-12-22)."""
import random
from collections import Counter
from datetime import date, datetime, timedelta
from types import SimpleNamespace as NS

import pytest
from sqlalchemy import create_engine
from sqlalchemy.orm import sessionmaker

import mri_allocation as ma
from db import Base
from models import MRIAllocation, MRIAllocationBlock, MRIBrainAssessment

TODAY = date(2026, 12, 22)
RANDOMISED = NS(blender_activated=True, required_resuscitation=True)
IN_ERROR = NS(blender_activated=True, required_resuscitation=False)


def baby(eid, dob, ga_days, site="PGIMER", died=False, death_date=None, form_b=RANDOMISED):
    return {"enrollment_id": eid, "site": site, "dob": dob, "ga_days": ga_days, "died": died,
            "death_date": death_date, "form_b": form_b}


def test_blocks_are_4_or_8_with_one_in_four():
    rng = random.Random(1)
    sizes = Counter()
    for _ in range(400):
        b = ma.new_block(rng)
        assert len(b) in (4, 8) and set(b) <= {"0", "1"}
        assert b.count("1") == len(b) // 4
        sizes[len(b)] += 1
    assert sizes[4] > 100 and sizes[8] > 100
    # positions vary: the selected one is not always in the same place
    assert len({ma.new_block(rng) for _ in range(60)}) > 4


def test_reach_date_and_window():
    b = baby("01-B-001", date(2026, 10, 19), 29 * 7 + 2)
    st = ma.status_for(b, None, TODAY)
    assert st["status"] == "pending" and st["due"] == "2026-11-21"          # 34+0 wk
    assert st["mri_window_text"] == "02/01/2027 to 30/01/2027"              # 40+0 to 44+0 wk


def test_who_is_allocated_and_in_what_order():
    kids = [
        baby("01-B-009", date(2026, 11, 20), 30 * 7),                       # 34 wk on 18/12
        baby("01-A-002", date(2026, 10, 20), 28 * 7),                       # 34 wk on 01/12
        baby("01-C-003", date(2026, 10, 15), 31 * 7, died=True, death_date=date(2026, 10, 30)),  # died before 34
        baby("01-D-004", date(2026, 10, 25), 30 * 7, died=True, death_date=date(2026, 12, 20)),  # died after 34
        baby("05-A-005", date(2026, 12, 10), 27 * 7, site="GMCH-A"),        # not yet 34 wk
        baby("01-B-006", date(2026, 10, 20), 28 * 7, form_b=IN_ERROR),     # randomised in error
        baby("01-B-007", date(2026, 10, 20), None),                         # GA not known
        baby("01-B-008", date(2026, 10, 20), 28 * 7),                       # already allocated
        baby("NR-01-0049", date(2026, 10, 20), 28 * 7),                     # not-randomised placeholder
    ]
    due = [b["enrollment_id"] for b in ma.due_now(kids, {"01-B-008"}, TODAY)]
    assert due == ["01-D-004", "01-A-002", "01-B-009"]                      # order reached 34 wk: 22/11, 01/12, 18/12
    assert ma.status_for(kids[2], None, TODAY)["status"] == "not_applicable"
    assert "died before 34 weeks" in ma.status_for(kids[2], None, TODAY)["reason"]
    assert ma.status_for(kids[5], None, TODAY)["reason"] == "randomised in error"
    assert ma.status_for(kids[6], None, TODAY)["status"] == "waiting"
    assert ma.status_for(kids[8], None, TODAY)["reason"] == "not randomised"


@pytest.fixture
def db(monkeypatch):
    eng = create_engine("sqlite://")
    Base.metadata.create_all(eng, tables=[MRIAllocation.__table__, MRIAllocationBlock.__table__,
                                          MRIBrainAssessment.__table__])
    s = sessionmaker(bind=eng)()
    import audit_service
    audits = []
    monkeypatch.setattr(audit_service, "record_audit", lambda db, **kw: audits.append(kw))
    s.audits = audits
    yield s
    s.close()


def _kids(n_pgimer=11, n_gmcha=3):
    out = [baby(f"01-B-{i:03d}", date(2026, 10, 14) + timedelta(days=i), 28 * 7) for i in range(1, n_pgimer + 1)]
    out += [baby(f"05-A-{i:03d}", date(2026, 10, 14) + timedelta(days=i), 28 * 7, site="GMCH-A")
            for i in range(1, n_gmcha + 1)]
    return out


def test_allocate_by_site_blocks_form_l_and_audit(db, monkeypatch):
    import followup_due
    kids = _kids()
    monkeypatch.setattr(followup_due, "babies", lambda db, sites, eids=None: kids)
    new = ma.allocate(db, today=TODAY, now=datetime(2026, 12, 22, 3, 0), rng=random.Random(7))
    db.commit()
    assert len(new) == 14
    rows = {a.enrollment_id: a for a in db.query(MRIAllocation)}
    # each site has its own blocks; within each block exactly one in four is selected
    for site in ("PGIMER", "GMCH-A"):
        blocks = db.query(MRIAllocationBlock).filter(MRIAllocationBlock.site_name == site).all()
        assert blocks and all(b.pattern.count("1") == b.size // 4 for b in blocks)
        assert all(rows[e].block_id in {b.id for b in blocks} for e in rows if rows[e].site_name == site)
        used = sum(b.used for b in blocks)
        assert used == sum(1 for a in rows.values() if a.site_name == site)
        # the YES / NO given follow the blocks in order
        given = "".join("1" if a.selected else "0" for a in sorted(
            (a for a in rows.values() if a.site_name == site), key=lambda a: a.id))
        assert given == "".join(b.pattern for b in sorted(blocks, key=lambda b: b.id))[:used]
    # Form L item 1 set from the allocation; one audit row per baby, no block details in it
    forms = {f.enrollment_id: f.selected_for_mri for f in db.query(MRIBrainAssessment)}
    assert forms == {e: a.selected for e, a in rows.items()}
    assert len(db.audits) == 14 and all(a["action"] == "MRI_ALLOCATION" for a in db.audits)
    assert all(set(a["new_values"]) == {"selected_for_mri", "reached_34_weeks_on", "pma_at_allocation", "method"}
               for a in db.audits)
    first = rows["01-B-001"]
    assert first.reached_34_on == date(2026, 10, 15) + timedelta(days=42)
    # a second run allocates nobody again; a new baby continues the site's current block
    assert ma.allocate(db, today=TODAY, now=datetime(2026, 12, 22, 4, 0)) == []
    kids.append(baby("01-B-099", date(2026, 10, 30), 28 * 7))
    more = ma.allocate(db, today=TODAY, now=datetime(2026, 12, 22, 5, 0), rng=random.Random(9))
    assert [a.enrollment_id for a in more] == ["01-B-099"]


def test_existing_form_l_is_updated_not_duplicated(db, monkeypatch):
    import followup_due
    db.add(MRIBrainAssessment(enrollment_id="01-B-001", selected_for_mri=None, scanner="3T Philips"))
    db.commit()
    monkeypatch.setattr(followup_due, "babies", lambda db, sites, eids=None: _kids(1, 0))
    ma.allocate(db, today=TODAY, now=datetime(2026, 12, 22, 3, 0), rng=random.Random(3))
    db.commit()
    (f,) = db.query(MRIBrainAssessment).all()
    assert f.scanner == "3T Philips" and f.selected_for_mri is db.query(MRIAllocation).one().selected


def test_status_after_allocation():
    a = NS(selected=True, allocated_at=datetime(2026, 12, 22, 3, 0), pma_days_at_allocation=34 * 7 + 3)
    st = ma.status_for(baby("01-B-001", date(2026, 10, 19), 29 * 7 + 2), a, TODAY)
    assert st["status"] == "allocated" and st["selected"] is True
    assert st["allocated_text"] == "22/12/2026" and st["pma_at_allocation"] == "34+3"


def test_email_yes_only_once_in_hours(db, monkeypatch):
    import email_service
    import followup_due
    monkeypatch.setenv("SES_SENDER_EMAIL", "x@example.org")
    db.add_all([MRIAllocation(enrollment_id="01-B-001", site_name="PGIMER", selected=True,
                              reached_34_on=date(2026, 12, 1), allocated_at=datetime(2026, 12, 22, 3), block_id=1),
                MRIAllocation(enrollment_id="01-B-002", site_name="PGIMER", selected=False,
                              reached_34_on=date(2026, 12, 2), allocated_at=datetime(2026, 12, 22, 3), block_id=1)])
    db.commit()
    monkeypatch.setattr(followup_due, "babies", lambda db, sites, eids=None: _kids(2, 0))
    import sys   # other tests swap this module in sys.modules; use our own
    monkeypatch.setitem(sys.modules, "daily_query_email",
                        NS(recipients=lambda db: {"PGIMER": ["pi@example.org"]}, _site_display=lambda s: s))
    sent = []
    monkeypatch.setattr(email_service, "send_email", lambda to, subj, html: sent.append((to, subj, html)) or True)
    assert ma.send_emails(db, now=datetime(2026, 12, 22, 16, 0)) == 0      # 21:30 IST: wait
    assert ma.send_emails(db, now=datetime(2026, 12, 22, 4, 0)) == 1       # 09:30 IST
    (to, subject, html), = sent
    assert to == ["pi@example.org"] and "1 baby selected" in subject
    assert "01-B-001" in html and "01-B-002" not in html and "40+0 and 44+0" in html
    assert ma.send_emails(db, now=datetime(2026, 12, 22, 5, 0)) == 0       # only once


def test_no_email_on_training(monkeypatch):
    monkeypatch.delenv("SES_SENDER_EMAIL", raising=False)
    assert ma.send_emails(None, now=datetime(2026, 12, 22, 4, 0)) == 0


def test_followup_timeline_shows_the_34_week_row():
    import followup_timeline as ft
    b = {**baby("01-B-001", date(2026, 10, 19), 29 * 7 + 2), "form_i": None, "end": None, "form_h": None}
    args = dict(scan_dates=[], rop=None, booked={}, calendar_complete=False, form_h_done=False, location=None)
    card = ft.timeline(b, TODAY, mri=None, mri_alloc=None, **args)
    row = next(r for r in card["rows"] if r["key"] == "mri34")
    assert row["label"] == "34 wk PMA" and f"allocated automatically on {ft.fmt(date(2026, 11, 21))}" in row["items"][0]["status_text"]
    a = NS(selected=True, allocated_at=datetime(2026, 12, 22, 3, 0), pma_days_at_allocation=34 * 7 + 17)
    card = ft.timeline(b, TODAY, mri=NS(selected_for_mri=True, overall_mri=None), mri_alloc=a, **args)
    row = next(r for r in card["rows"] if r["key"] == "mri34")
    assert f"allocated by the portal on {ft.fmt(TODAY)}: YES" in row["items"][0]["status_text"]
    assert f"{ft.fmt(date(2027, 1, 2))} to {ft.fmt(date(2027, 1, 30))}" in row["items"][0]["status_text"]
    cp40 = next(r for r in card["rows"] if r["key"] == "cp40")
    mri40 = next(i for i in cp40["items"] if i["form"] == "Form L")
    assert mri40["text"] == "MRI at TEA" and mri40["status"] in ("due", "upcoming")
    no = NS(selected=False, allocated_at=datetime(2026, 12, 22, 3, 0), pma_days_at_allocation=34 * 7 + 17)
    card = ft.timeline(b, TODAY, mri=None, mri_alloc=no, **args)
    cp40 = next(r for r in card["rows"] if r["key"] == "cp40")
    assert next(i for i in cp40["items"] if i["form"] == "Form L")["status_text"] == "not in the MRI subset"
