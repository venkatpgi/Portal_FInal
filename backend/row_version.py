"""Stop a page that does not hold the latest copy of a form from overwriting it.

Form pages save the whole form, and the one-record-per-baby endpoints copy
every field sent onto the saved record. A page that failed to load (or was
still loading) shows a blank form; a tab opened earlier, or a colleague's
screen, shows an older copy. Saving from either used to overwrite the saved
form without a word (Form F scans for 01-B-001 / 01-B-006, 2026-12-15).

Every form record the page loads now carries `row_version`, a short hash of
its saved values (no schema change, and a save that changes nothing keeps
it). The page sends it back in the X-Row-Version header on every save:
  <hash>    the copy it loaded: refused (409) if the record changed since
  none      it found no saved form: refused if one exists now
  unknown   it cannot tell: no check
  (absent)  mobile app / older page: no check, as before
"""
from __future__ import annotations

import functools
import hashlib
import json
from typing import Optional

from fastapi import Header, HTTPException
from sqlalchemy import inspect

ROW_VERSION_HEADER = "X-Row-Version"


def row_version(obj) -> Optional[str]:
    """Hash of the record's saved column values (pending, unflushed changes ignored)."""
    if obj is None:
        return None
    state = inspect(obj)
    values = {}
    for attr in state.mapper.column_attrs:
        hist = state.attrs[attr.key].history
        value = hist.deleted[0] if hist.deleted else getattr(obj, attr.key)
        values[attr.key] = value
    blob = json.dumps(values, sort_keys=True, default=str)
    return hashlib.sha256(blob.encode("utf-8")).hexdigest()[:20]


def stamp(result):
    """Attach row_version to a returned record, or to each record of a list."""
    if isinstance(result, (list, tuple)):
        for item in result:
            stamp(item)
        return result
    if result is not None and hasattr(result, "__table__"):
        result.row_version = row_version(result)
    return result


def versioned(fn):
    """Endpoint decorator: stamp whatever record(s) the endpoint returns."""
    @functools.wraps(fn)
    def wrapper(*args, **kwargs):
        return stamp(fn(*args, **kwargs))
    return wrapper


def base_row_version(x_row_version: Optional[str] = Header(None)) -> Optional[str]:
    return (x_row_version or "").strip() or None


def refuse_stale_save(record, base: Optional[str], what: str, *, others=(), check_version: bool = True) -> None:
    """Raise 409 when the page's copy (`base`) is not the saved `record`.

    `others`: other saved rows for the same baby (old duplicates); a page that
    loaded one of them is let through, as before. `check_version=False` keeps
    only the "page has not loaded the saved form" check (forms whose rows are
    merged instead, e.g. the AE form)."""
    if base is None or base == "unknown" or record is None:
        return
    if base == "none":
        raise HTTPException(status_code=409, detail=(
            f"{what} already has saved data that this page has not loaded (the page may not have "
            "loaded properly, or someone else saved it meanwhile). Nothing was saved. Reload the "
            "page, check the saved form, then make your change again."))
    if not check_version:
        return
    if base == row_version(record) or any(base == row_version(o) for o in others if o is not record):
        return
    raise HTTPException(status_code=409, detail=(
        f"{what} was changed on another screen (another tab or a colleague) after this page was "
        "opened. Nothing was saved. Reload the page to see the latest version, then make your "
        "change again."))
