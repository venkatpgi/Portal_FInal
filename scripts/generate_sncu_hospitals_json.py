#!/usr/bin/env python3
"""Regenerate frontend-app/src/data/sncuHospitals.json from Updated SNCU DATA.xlsx."""

from __future__ import annotations

import json
import sys
from pathlib import Path

import openpyxl

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "frontend-app" / "src" / "data" / "sncuHospitals.json"


def state_for_serial(sn: int, name: str) -> str:
    if name == "Sector 6 Panchkula":
        return "Haryana"
    if name == "Sector-16 Chandigarh":
        return "Chandigarh"
    if sn >= 38:
        return "Himachal Pradesh"
    if sn >= 27:
        return "Haryana"
    return "Punjab"


def main(xlsx_path: Path) -> None:
    wb = openpyxl.load_workbook(xlsx_path, read_only=True)
    ws = wb.active
    hospitals = []
    for row in ws.iter_rows(min_row=4, values_only=True):
        sn, loc = row[0], row[1]
        if not loc or not str(loc).strip():
            continue
        sn = int(sn)
        name = str(loc).strip()
        hospitals.append({"id": sn, "name": name, "state": state_for_serial(sn, name)})
    by_state: dict[str, list[str]] = {}
    for h in hospitals:
        by_state.setdefault(h["state"], []).append(h["name"])
    payload = {
        "states": sorted(by_state.keys()),
        "hospitals": hospitals,
        "byState": by_state,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(json.dumps(payload, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(f"Wrote {len(hospitals)} hospitals to {OUT}")


if __name__ == "__main__":
    path = Path(sys.argv[1]) if len(sys.argv) > 1 else Path.home() / "Downloads" / "Updated SNCU DATA.xlsx"
    main(path)