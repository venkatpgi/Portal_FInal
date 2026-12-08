"""Gestation Log: first name and surname as typed (PI 2026-12-08)."""
from ga_check import ga_check_name_parts


def test_parts_make_the_full_name():
    p = ga_check_name_parts({"mother_first_name": " Raj Kaur ", "mother_surname": "Sandhu"})
    assert p["mother_first_name"] == "Raj Kaur"
    assert p["mother_surname"] == "Sandhu"
    assert p["mother_name"] == "Raj Kaur Sandhu"


def test_surname_is_optional():
    p = ga_check_name_parts({"mother_first_name": "Reeta", "mother_surname": ""})
    assert p["mother_name"] == "Reeta"
    assert p["mother_surname"] is None


def test_older_client_sends_the_name_whole():
    p = ga_check_name_parts({"mother_name": "Test Claude"})
    assert p["mother_name"] == "Test Claude"
    assert p["mother_first_name"] is None and p["mother_surname"] is None
