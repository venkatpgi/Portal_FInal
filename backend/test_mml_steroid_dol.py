from datetime import date

from day_of_life import birth_moment, day_of_life_at
from dms_day_window import combine_local
from mml_steroid_form_h import first_postnatal_steroid_dol_from_mml


class _Birth:
    date_of_birth = date(2026, 11, 30)
    time_of_birth = "03:00"


class _MmlRow:
    def __init__(self, record_date, entries_json):
        self.record_date = record_date
        self.entries_json = entries_json
        self.postnatal_steroids = None
        self.steroid_dose = None


class _BirthQuery:
    def filter(self, *_a, **_k):
        return self

    def first(self):
        return _Birth()


class _MmlQuery:
    def __init__(self, rows):
        self._rows = rows

    def filter(self, *_a, **_k):
        return self

    def all(self):
        return self._rows


class _FakeDb:
    def __init__(self, mml_rows):
        self._mml_rows = mml_rows

    def query(self, model):
        name = getattr(model, "__name__", "")
        if name == "BirthResuscitation":
            return _BirthQuery()
        if name == "MinimalMonitoringDayLog":
            return _MmlQuery(self._mml_rows)
        return _MmlQuery([])


def test_day_of_life_same_calendar_day():
    birth = birth_moment(date(2026, 11, 30), "03:00")
    event = combine_local("2026-11-30", "04:00")
    assert day_of_life_at(birth, event) == 1


def test_day_of_life_second_day():
    birth = birth_moment(date(2026, 11, 30), "03:00")
    event = combine_local("2026-12-01", "10:00")
    assert day_of_life_at(birth, event) == 2


def test_first_steroid_dol_from_resp_d_entries():
    rows = [
        _MmlRow(
            "2026-11-30",
            {
                "resp_d": [
                    {
                        "date": "2026-11-30",
                        "time": "04:00",
                        "postnatal_steroids": ["Dexamethasone"],
                        "steroid_dose": "0.2",
                    },
                    {
                        "date": "2026-12-02",
                        "time": "09:00",
                        "postnatal_steroids": ["Dexamethasone"],
                        "steroid_dose": "0.2",
                    },
                ],
            },
        ),
    ]
    db = _FakeDb(rows)
    assert first_postnatal_steroid_dol_from_mml(db, "E1") == 1