"""Features a server can switch off (PI 2026-12-17).

The trial portal runs the same code as the training site, but some features
are training-only or wait for a later round. A server lists the ones it does
not offer in FEATURES_OFF (backend .env), comma-separated:

    FEATURES_OFF=dry_run_log,spurious_ae,tsc_report     # trial backend/.env

  dry_run_log   Dry run log (training only, PI 2026-12-09/10): /dry-run-log 404
  spurious_ae   Spurious AE check ready report, site decisions on its flags and
                the MISSED_AE_IN_LOGS data query
  tsc_report    Monthly TSC report (ready report, saved copies, monthly email)

Unset (training, local development) = everything on. A switched-off feature
answers 404 and is left out of lists; its tables stay, unused.
"""
import os

from fastapi import HTTPException

KNOWN = ("dry_run_log", "spurious_ae", "tsc_report")

# Ready report key -> feature; data check id -> feature.
READY_REPORT_FEATURE = {"spurious_ae": "spurious_ae", "tsc_monthly": "tsc_report"}
CHECK_FEATURE = {"MISSED_AE_IN_LOGS": "spurious_ae"}


def features_off() -> set:
    return {f.strip() for f in os.getenv("FEATURES_OFF", "").split(",") if f.strip()}


def enabled(feature: str) -> bool:
    return feature not in features_off()


def ready_report_enabled(key: str) -> bool:
    feature = READY_REPORT_FEATURE.get(key)
    return feature is None or enabled(feature)


def check_enabled(check_id: str) -> bool:
    feature = CHECK_FEATURE.get(check_id)
    return feature is None or enabled(feature)


def require(feature: str):
    """Route dependency: 404 when this server does not offer the feature."""
    def dependency():
        if not enabled(feature):
            raise HTTPException(status_code=404, detail="Not available on this server")
    return dependency
