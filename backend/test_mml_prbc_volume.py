"""Sum DMS 5.6.A PRBC volumes (ml/kg) for Form H #166."""


class _Row:
    def __init__(self, entries_json=None, prbc_volume=None, transfusion_products=None):
        self.entries_json = entries_json
        self.prbc_volume = prbc_volume
        self.transfusion_products = transfusion_products


def test_sums_prbc_volumes_across_sheets():
    from main import _sum_prbc_volume_mlkg

    rows = [
        _Row(entries_json={
            "heme_a": [
                {"transfusion_products": ["PRBC"], "prbc_volume": "15"},
                {"transfusion_products": ["Platelets"], "prbc_volume": "99"},
            ],
        }),
        _Row(entries_json={
            "heme_a": [
                {"transfusion_products": ["PRBC", "FFP/Cryo"], "prbc_volume": "10"},
            ],
        }),
    ]
    assert _sum_prbc_volume_mlkg(rows) == 25


def test_legacy_column_when_no_heme_a_volume():
    from main import _sum_prbc_volume_mlkg

    rows = [_Row(prbc_volume="12", transfusion_products="PRBC")]
    assert _sum_prbc_volume_mlkg(rows) == 12
