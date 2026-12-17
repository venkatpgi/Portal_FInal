"""Stop a page that does not hold the latest copy of a form from overwriting it.

Form pages save the whole form, and the one-record-per-baby endpoints copy
every field sent onto the saved record. A page that failed to load (or was
still loading) shows a blank form; a tab opened earlier, or a colleague's
screen, shows an older copy. Saving from either used to overwrite the saved
form without a word (Form F scans for 01-B-001 / 01-B-006, 2026-12-15).

Every form record the page loads carries `row_version`, a short hash of its
saved values (a save that changes nothing keeps it). The page sends it back
in the X-Row-Version header on every save:
  <hash>    the copy it loaded
  none      it found no saved form
  unknown   it cannot tell: no check
  (absent)  mobile app / older page: no check, as before

Field-by-field merge (2026-12-17). Refusing the whole form whenever the
saved copy changed also refused saves that clash with nothing: a Helper 5
day saved by a colleague updates Form G's screenings, a death recorded in
the Daily Monitoring Sheet sets Form H's outcome, a Form B save sets Form
E's Day 1 date. So when the page's copy is older:
  - each version the server hands out is remembered as a fingerprint of
    every field (form_row_snapshots; fingerprints only, never the values);
  - a field the page changed and nobody else did is saved;
  - a field someone else changed and the page did not keeps the saved value
    (the page's stale value is not written);
  - only a field changed on both sides, to different values, is a clash:
    nothing is saved and the 409 lists those fields, so the page can ask
    "keep mine" (X-Row-Force) or "keep the saved" (X-Row-Keep) per field
    and send the same save again.
The version returned after a merged save describes what that page now
shows (its own values, the old values of the fields it did not reload), so
its next save is merged the same way and never writes those old values.
A page that found no saved form ("none") while one exists is always
refused first (it may not have loaded properly); with X-Row-Merge-Blank it
may add its entries to empty fields only, every clash keeping the saved
value. A version with no fingerprint (issued before this change) is refused
as before. Every refusal and every merge is written to the audit log.
"""
from __future__ import annotations

import contextvars
import functools
import hashlib
import json
import logging
import re
from datetime import date, datetime, time, timedelta, timezone
from decimal import Decimal
from typing import Optional

from fastapi import Header, HTTPException
from sqlalchemy import inspect
from sqlalchemy.orm import Session, object_session

logger = logging.getLogger(__name__)

ROW_VERSION_HEADER = "X-Row-Version"
FORCE_HEADER = "X-Row-Force"              # clashing fields where the page's value wins
KEEP_HEADER = "X-Row-Keep"                # clashing fields where the saved value wins
MERGE_BLANK_HEADER = "X-Row-Merge-Blank"  # "1": page with no saved copy adds its entries only

# Never compared or merged: written by the server on every save.
SKIP_FIELDS = {"id", "enrollment_id", "created_at", "updated_at", "created_by", "updated_by",
               "submitted_at", "submitted_by"}
SNAPSHOT_DAYS = 90


# ---------------------------------------------------------------- versions

def _saved_values(obj) -> dict:
    """Column values as saved (pending, unflushed changes ignored)."""
    state = inspect(obj)
    values = {}
    for attr in state.mapper.column_attrs:
        hist = state.attrs[attr.key].history
        values[attr.key] = hist.deleted[0] if hist.deleted else getattr(obj, attr.key)
    return values


def _hash(values: dict) -> str:
    blob = json.dumps(values, sort_keys=True, default=str)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:20]


def row_version(obj) -> Optional[str]:
    """Hash of the record's saved column values; its fingerprint is remembered."""
    if obj is None:
        return None
    values = _saved_values(obj)
    version = _hash(values)
    remember(obj, version, _digests(values))
    return version


# ------------------------------------------------------------ fingerprints

_TIME_RE = re.compile(r"^(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?$")
_NUM_RE = re.compile(r"^-?\d+(\.\d+)?$")


def _norm(v):
    """One spelling per value, so "08:30" and time(8, 30), "1.0" and 1 match."""
    if v is None:
        return None
    if isinstance(v, bool):
        return v
    if isinstance(v, (int, float, Decimal)):
        f = float(v)
        return int(f) if f.is_integer() else round(f, 6)
    if isinstance(v, datetime):
        if v.tzinfo is not None:
            v = v.astimezone(timezone.utc).replace(tzinfo=None)
        return v.isoformat(timespec="seconds")
    if isinstance(v, date):
        return v.isoformat()
    if isinstance(v, time):
        return f"{v.hour:02d}:{v.minute:02d}" + (f":{v.second:02d}" if v.second else "")
    if isinstance(v, str):
        s = v.strip()
        if s == "":
            return None
        m = _TIME_RE.match(s)
        if m:
            h, mi, se = int(m.group(1)), m.group(2), int(m.group(3) or 0)
            return f"{h:02d}:{mi}" + (f":{se:02d}" if se else "")
        if len(s) >= 16 and s[4:5] == "-" and s[10:11] in ("T", " "):
            try:
                return _norm(datetime.fromisoformat(s.replace("Z", "+00:00")))
            except ValueError:
                return s
        if _NUM_RE.match(s):
            return _norm(float(s))
        return s
    if isinstance(v, (list, tuple)):
        return [_norm(x) for x in v]
    if isinstance(v, dict):
        return {str(k): _norm(x) for k, x in v.items()}
    return str(v)


def _digest(v) -> str:
    blob = json.dumps(_norm(v), sort_keys=True, default=str)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:16]


def _digests(values: dict) -> dict:
    return {k: _digest(v) for k, v in values.items() if k not in SKIP_FIELDS}


_known: set = set()   # versions already stored by this process


def remember(obj, version: str, digests: dict) -> None:
    """Store the fingerprint of `version` (own session; never breaks a load or save)."""
    if version in _known:
        return
    sess = object_session(obj)
    if sess is None:
        return
    try:
        from models import FormRowSnapshot
        with Session(bind=sess.get_bind()) as s:
            if s.get(FormRowSnapshot, version) is None:
                s.add(FormRowSnapshot(version=version, table_name=obj.__tablename__,
                                      row_id=str(getattr(obj, "id", "")), digests=digests,
                                      created_at=datetime.utcnow()))
                s.commit()
        if len(_known) > 50000:
            _known.clear()
        _known.add(version)
    except Exception as exc:   # a second worker stored it first, or no table yet
        logger.debug("row_version snapshot %s not stored: %s", version, exc)


def lookup(db: Session, version: str) -> Optional[dict]:
    from models import FormRowSnapshot
    try:
        snap = db.get(FormRowSnapshot, version)
    except Exception:
        return None
    return dict(snap.digests) if snap is not None and snap.digests else None


def prune_snapshots(db: Session, days: int = SNAPSHOT_DAYS) -> int:
    """Forget fingerprints older than `days` (a page left open that long is refused)."""
    from models import FormRowSnapshot
    cutoff = datetime.utcnow() - timedelta(days=days)
    n = db.query(FormRowSnapshot).filter(FormRowSnapshot.created_at < cutoff).delete()
    db.commit()
    return n


# ------------------------------------------------------- stamping responses

# Set by merge_stale_save, read when the saved record is returned: the page
# that saved still shows old values for fields it did not reload.
_page_view = contextvars.ContextVar("row_page_view", default=None)


def _version_for(obj) -> Optional[str]:
    version = row_version(obj)
    ctx = _page_view.get()
    if not ctx or not ctx.get("override"):
        return version
    if ctx.get("key") != (obj.__tablename__, getattr(obj, "id", None)):
        return version
    digests = _digests(_saved_values(obj))
    digests.update(ctx["override"])
    page_version = "p" + _hash(digests)[:19]
    remember(obj, page_version, digests)
    return page_version


def stamp(result):
    """Attach row_version to a returned record, or to each record of a list."""
    if isinstance(result, (list, tuple)):
        for item in result:
            stamp(item)
        return result
    if result is not None and hasattr(result, "__table__"):
        result.row_version = _version_for(result)
    return result


def versioned(fn):
    """Endpoint decorator: stamp whatever record(s) the endpoint returns."""
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        token = _page_view.set({})
        try:
            return stamp(fn(*args, **kwargs))
        finally:
            _page_view.reset(token)
    return wrapper


# ------------------------------------------------------------ the request

class RowBase(str):
    """X-Row-Version, plus the choices made in the page's clash box."""
    force: frozenset = frozenset()
    keep: frozenset = frozenset()
    merge_blank: bool = False


def _field_list(value: Optional[str]) -> frozenset:
    return frozenset(f.strip() for f in (value or "").split(",") if f.strip())


def base_row_version(
    x_row_version: Optional[str] = Header(None),
    x_row_force: Optional[str] = Header(None),
    x_row_keep: Optional[str] = Header(None),
    x_row_merge_blank: Optional[str] = Header(None),
) -> Optional[RowBase]:
    v = (x_row_version or "").strip()
    if not v:
        return None
    base = RowBase(v)
    base.force = _field_list(x_row_force)
    base.keep = _field_list(x_row_keep)
    base.merge_blank = (x_row_merge_blank or "").strip() == "1"
    return base


class StaleFormSave(HTTPException):
    """409 with the clashing fields (main.py turns it into code "stale_form")."""

    def __init__(self, detail: str, conflicts=None, no_saved_copy: bool = False):
        super().__init__(status_code=409, detail=detail)
        self.conflicts = conflicts or []
        self.no_saved_copy = no_saved_copy


def _label(field: str) -> str:
    return field.replace("_", " ").strip().capitalize()


def _show(v) -> str:
    if v is None or (isinstance(v, str) and not v.strip()):
        return "(blank)"
    if isinstance(v, bool):
        return "Yes" if v else "No"
    if isinstance(v, (list, tuple)):
        return f"(list of {len(v)})"
    if isinstance(v, dict):
        return "(several answers)"
    n = _norm(v)
    s = str(n)
    return s if len(s) <= 80 else s[:77] + "..."


def _audit(db: Session, record, user, action: str, values: dict, own_session: bool) -> None:
    from audit_service import record_audit
    kwargs = dict(user_id=getattr(user, "id", None), username=getattr(user, "username", None),
                  action=action, table_name=record.__tablename__, record_id=getattr(record, "id", None),
                  enrollment_id=getattr(record, "enrollment_id", None), new_values=values)
    try:
        if own_session:   # the request rolls back on a refusal: keep the row anyway
            with Session(bind=db.get_bind()) as s:
                record_audit(s, **kwargs)
                s.commit()
        else:
            record_audit(db, **kwargs)
    except Exception as exc:
        logger.warning("row_version audit %s not written: %s", action, exc)


def _refuse(db, record, user, what, detail, rows, no_saved_copy):
    logger.warning("Stale save refused: %s %s fields=%s no_saved_copy=%s", what,
                   getattr(record, "enrollment_id", None), [r["field"] for r in rows], no_saved_copy)
    _audit(db, record, user, "FORM_SAVE_REFUSED",
           {"form": what, "page_had_no_saved_copy": no_saved_copy,
            "fields": [r["field"] for r in rows]}, own_session=True)
    raise StaleFormSave(detail, rows, no_saved_copy)


def merge_stale_save(db: Session, record, base: str, data, what: str, *, user=None,
                     none_is_skip: bool = False) -> None:
    """The page's copy (`base`) is not the saved `record`: merge field by field,
    or raise StaleFormSave listing the clashes. Mutates `data` so the endpoint
    writes nothing the page did not change. `none_is_skip`: the endpoint never
    writes None (Form B; blanking goes through cleared_fields)."""
    saved = _saved_values(record)
    cols = [k for k in saved if k not in SKIP_FIELDS]
    saved_d = {k: _digest(saved[k]) for k in cols}
    no_copy = base == "none"
    if no_copy:
        base_d = {k: _digest(None) for k in cols}
    else:
        base_d = lookup(db, base)
        if base_d is None:
            _refuse(db, record, user, what, (
                f"{what} was changed on another screen (another tab or a colleague) after this page "
                "was opened. Nothing was saved. Reload the page to see the latest version, then make "
                "your change again."), [], False)
    force = getattr(base, "force", frozenset())
    keep = getattr(base, "keep", frozenset())
    merge_blank = bool(getattr(base, "merge_blank", False))

    fields = type(data).model_fields if data is not None else {}
    sent = set(getattr(data, "model_fields_set", set())) if data is not None else set()
    cleared = set(getattr(data, "cleared_fields", None) or []) if data is not None else set()
    incoming = {}
    for k in cols:
        if k in cleared:
            incoming[k] = None
        elif k in sent:
            v = getattr(data, k, None)
            if v is None and none_is_skip:
                continue
            incoming[k] = v

    def was(k):   # a field added since the snapshot counts as unchanged by others
        return base_d.get(k, saved_d[k])

    others = {k for k in cols if saved_d[k] != was(k)}
    mine = {k for k, v in incoming.items() if _digest(v) != was(k)}
    clashes = sorted(k for k in mine & others if _digest(incoming[k]) != saved_d[k])

    def rows(keys):
        return [{"field": k, "label": _label(k), "yours": _show(incoming.get(k)),
                 "saved": _show(saved[k])} for k in keys]

    if no_copy and not merge_blank:
        _refuse(db, record, user, what, (
            f"{what} already has saved data that this page has not loaded (the page may not have "
            "loaded properly, or someone else saved it first). Nothing was saved."), rows(clashes), True)
    if no_copy:
        keep = keep | set(clashes)
    unresolved = [k for k in clashes if k not in force and k not in keep]
    if unresolved:
        n = len(unresolved)
        _refuse(db, record, user, what, (
            f"{what} was changed on another screen (another tab or a colleague) after this page was "
            f"opened, in {'the same question' if n == 1 else f'{n} of the questions'} you changed. "
            "Nothing was saved."), rows(unresolved), False)

    kept_saved = (others - mine) | {k for k in clashes if k in keep}
    override = {}
    for k in kept_saved:
        if k in fields:
            setattr(data, k, saved[k])
            data.__pydantic_fields_set__.discard(k)
        if k in cleared:
            data.cleared_fields = [f for f in data.cleared_fields if f != k]
        override[k] = was(k) if k not in mine else _digest(incoming[k])

    # Audited when the save changes something (a stale page's autosave of nothing is not).
    if (kept_saved and mine) or (set(clashes) & (force | keep)):
        _audit(db, record, user, "FORM_SAVE_MERGED", {
            "form": what,
            "page_had_no_saved_copy": no_copy,
            "kept_colleague_changes": sorted(others - mine),
            "clash_kept_yours": sorted(set(clashes) & force),
            "clash_kept_saved": sorted(set(clashes) & keep),
        }, own_session=False)
    ctx = _page_view.get()
    if ctx is not None and override:
        ctx["key"] = (record.__tablename__, getattr(record, "id", None))
        ctx["override"] = override


# Kept for older callers and tests: the strict rule without merging.
def refuse_stale_save(record, base: Optional[str], what: str, *, others=(), check_version: bool = True) -> None:
    if base is None or base == "unknown" or record is None:
        return
    if base == "none":
        raise StaleFormSave(
            f"{what} already has saved data that this page has not loaded (the page may not have "
            "loaded properly, or someone else saved it first). Nothing was saved.", [], True)
    if not check_version:
        return
    if base == row_version(record) or any(base == row_version(o) for o in others if o is not record):
        return
    raise StaleFormSave(
        f"{what} was changed on another screen (another tab or a colleague) after this page was "
        "opened. Nothing was saved. Reload the page to see the latest version, then make your "
        "change again.")
