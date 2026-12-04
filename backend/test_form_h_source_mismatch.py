"""Form H source mismatch: one query per saved answer that still differs."""
from form_h_source_mismatch import compare, same


def test_same_treats_blank_as_not_a_disagreement():
    assert same(None, "Yes")
    assert same("", "No")
    assert same("No", "No")
    assert same(False, "No")
    assert same(True, "Yes")
    assert same(42, "42.0")
    assert not same("No", "Yes")


def test_one_query_per_differing_field():
    saved = {"ivh_present": "No", "pn": "Yes", "seizures": None}
    payloads = [
        ({"has_data": True, "ivh_present": "Yes"}, ["ivh_present"], "Form F"),
        ({"has_data": True, "pn": "Yes"}, ["pn"], "Helper 3"),
        ({"has_data": True, "seizures": "Yes"}, ["seizures"], "Helper 2"),
    ]
    found = compare("02-A-014", saved, payloads)
    assert len(found) == 1
    item = found[0]
    assert item["record_key"] == "02-A-014|ivh_present"
    assert item["title"] == "Form H IVH does not match the source"
    assert item["detail"] == "02-A-014. Form H says No. Form F says Yes."
    assert item["facts"]["form_h"] == "No"
    assert item["facts"]["sources"] == [{"name": "Form F", "value": "Yes"}]


def test_names_the_helper_day_and_keeps_a_second_source():
    saved = {"ventriculomegaly_present": "No"}
    payloads = [
        ({"has_data": True, "ventriculomegaly_present": "Yes",
          "evidence": {"ventriculomegaly_present": {"helper": "Helper 2", "day": 4, "value": "Yes"}}},
         ["ventriculomegaly_present"], "Helper 2"),
        ({"has_data": True, "ventriculomegaly_present": "Yes"},
         ["ventriculomegaly_present"], "Form F"),
    ]
    found = compare("02-A-014", saved, payloads)
    assert len(found) == 1
    assert "Form F says Yes" in found[0]["detail"]
    assert "Helper 2, day 4 says Yes" in found[0]["detail"]


def test_form_g_is_named_when_it_is_the_source():
    saved = {"rop": "No"}
    payloads = [
        ({"has_data": True, "rop": "Yes", "sources": {"rop": "form_g"}}, ["rop"], "Helper 4"),
    ]
    found = compare("02-A-014", saved, payloads)
    assert found[0]["detail"].endswith("Form G says Yes.")


def test_a_domain_with_no_log_is_ignored():
    saved = {"picc": "No"}
    payloads = [({"has_data": False, "picc": "Yes"}, ["picc"], "Helper 4")]
    assert compare("02-A-014", saved, payloads) == []


def test_kept_answer_closes_the_query_until_either_side_changes():
    """Keep on the Form H card is saved in source_kept (PI 2026-12-03)."""
    import json
    payloads = [({"has_data": True, "cpap": "No"}, ["cpap"], "Helper 2")]
    kept = json.dumps({"cpap": {"form_h": "Yes", "source": "No"}})
    assert compare("02-B-003", {"cpap": True, "source_kept": kept}, payloads) == []
    # Form H answer changed since Keep -> asked again
    changed = compare("02-B-003", {"cpap": "No", "source_kept": kept},
                      [({"has_data": True, "cpap": "Yes"}, ["cpap"], "Helper 2")])
    assert [f["record_key"] for f in changed] == ["02-B-003|cpap"]
    # Helper answer changed since Keep -> asked again
    newer = [({"has_data": True, "cpap": "Not recorded"}, ["cpap"], "Helper 2")]
    assert len(compare("02-B-003", {"cpap": "Yes", "source_kept": kept}, newer)) == 1
    # Broken JSON is ignored, never an error
    assert len(compare("02-B-003", {"cpap": "Yes", "source_kept": "{oops"}, payloads)) == 1
