"""Form C vs Form B indication for delivery (gap list B6)."""
from datetime import datetime

from formc_indication_check import conflicts

B = "Preterm Premature Rupture of Membranes (pPROM), Preterm Labor (PTL), Antepartum Hemorrhage (APH)"


def test_each_listed_reason_answered_no():
    c = conflicts(B, {"pprom": "No", "preterm_labor": "No", "aph": "No"})
    assert [f for f, _ in c] == ["pprom", "preterm_labor", "aph"]
    assert "lists preterm labour, but 31. Preterm labour is No" in c[1][1]


def test_yes_not_known_blank_not_conflicts():
    assert conflicts(B, {"pprom": "Yes", "preterm_labor": None, "aph": "Not known"}) == []


def test_only_what_form_b_lists():
    assert [f for f, _ in conflicts("Preterm Labor (PTL)", {"pprom": "No", "preterm_labor": "No"})] == ["preterm_labor"]
    assert [f for f, _ in conflicts("pPROM, APH", {"pprom": "No", "aph": "No"})] == ["pprom", "aph"]
    assert conflicts("Placenta Previa", {"aph": "No"}) == []
    assert conflicts(None, {"pprom": "No"}) == []


def test_query_only_after_form_c_save():
    from sqlalchemy import create_engine
    from sqlalchemy.orm import sessionmaker
    from models import Base, BirthResuscitation, MaternalDetails, Screening
    import data_checks
    eng = create_engine("sqlite://")
    Base.metadata.create_all(eng, tables=[BirthResuscitation.__table__, MaternalDetails.__table__, Screening.__table__])
    db = sessionmaker(bind=eng)()
    for eid, saved in (("01-A-001", None), ("01-A-002", True)):
        db.add(BirthResuscitation(enrollment_id=eid, screening_id=eid, indication_for_delivery="Preterm Labor (PTL)"))
        db.add(MaternalDetails(enrollment_id=eid, preterm_labor="No", explicitly_saved=saved))
    db.commit()
    found = data_checks.check_formc_indication_conflict({"db": db, "now": datetime(2026, 12, 12), "site_of_eid": {}})
    assert [f["record_key"] for f in found] == ["01-A-002/formc/indication"]


def test_previa_pih_pe_user_2026_12_18():
    all3 = "Placenta Previa, Pregnancy-Induced Hypertension (PIH), Preeclampsia / Imminent Eclampsia (PE)"
    c = conflicts(all3, {"placental_abnormality": "No", "hdp": "No"})
    assert [f for f, _ in c] == ["placental_abnormality", "hdp", "hdp"]
    assert c[0][1] == "Form B (18. Indication for delivery) lists placenta previa, but 26. Placental abnormality is No."
    assert "but 26 (a) Type is Accreta" in conflicts("Placenta Previa", {"placental_abnormality": "Yes", "placental_type": "Accreta"})[0][1]
    assert conflicts("Placenta Previa", {"placental_abnormality": "Yes", "placental_type": "Previa"}) == []
    assert conflicts("Placenta Previa", {"placental_abnormality": "Yes", "placental_type": "Accreta", "aph_type": "Previa"}) == []
    assert "21 (a) Type is Gestational hypertension" in conflicts("PE/Imminent Eclampsia", {"hdp": "Yes", "hdp_type": "Gest HTN"})[0][1]
    assert conflicts("Pregnancy-Induced Hypertension (PIH)", {"hdp": "Yes", "hdp_type": "Gest HTN"}) == []
    assert conflicts("Preterm Premature Rupture of Membranes (pPROM)", {"hdp": "No"}) == []
