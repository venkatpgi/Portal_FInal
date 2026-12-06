"""A decorator left above a helper sent Form H's vascular-access prefill to
_evidence_yes, which returned 422 on every call (de71a24, live 5 Dec 2026)."""
import main


def test_vascular_prefill_route():
    (r,) = [r for r in main.app.routes if getattr(r, "path", "") ==
            "/neonatal-morbidities/vascular-access-prefill/{enrollment_id}"]
    assert r.endpoint.__name__ == "get_vascular_access_prefill"
