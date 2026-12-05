"""Every route must point at its endpoint, never at a private helper (a
decorator left above a helper sent Form H's vascular-access prefill to
_evidence_yes and returned 422 on every call, 5 Dec 2026)."""
import main


def test_no_route_on_private_helper():
    bad = [(r.path, r.endpoint.__name__) for r in main.app.routes
           if getattr(r, "endpoint", None) is not None and r.endpoint.__module__ == "main"
           and r.endpoint.__name__.startswith("_")]
    assert bad == []


def test_vascular_prefill_route():
    (r,) = [r for r in main.app.routes if getattr(r, "path", "") ==
            "/neonatal-morbidities/vascular-access-prefill/{enrollment_id}"]
    assert r.endpoint.__name__ == "get_vascular_access_prefill"
