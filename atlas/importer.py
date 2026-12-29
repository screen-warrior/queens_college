"""Clean a county CSV, keep an audit trail and publish it as one transaction."""

from __future__ import annotations

import csv
import io
import re
import sqlite3
from datetime import UTC, datetime

from .build import digest
from .calibrate import recalibrate

COLUMNS = ["county_fips", "county_name", "year", "total_residents", "aapi_residents", "synthetic"]
SCOPE = (2020, 2022, 2024)
NUMBER = re.compile(r"\d{1,3}(,\d{3})+|\d+")


def now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def clean(raw: bytes, counties: dict[str, str]) -> dict:
    """Return proposed rows plus every change, duplicate, conflict and rejection with its reason."""
    try:
        reader = csv.reader(io.StringIO(raw.decode("utf-8-sig"), newline=""), strict=True)
        table = list(reader)
    except (UnicodeDecodeError, csv.Error) as e:
        raise ValueError("This file isn’t a readable UTF-8 CSV.") from e
    if not table or [c.strip() for c in table[0]] != COLUMNS:
        raise ValueError("The columns must be " + ", ".join(COLUMNS) + ".")
    if len(table) > 2001:
        raise ValueError("This file has too many rows.")
    repaired, duplicates, conflicts, rejected = [], [], [], []
    kept: dict[tuple[str, int], tuple[dict, int]] = {}
    for n, cells in enumerate(table[1:], 2):
        source = dict(zip(COLUMNS, cells, strict=False))
        entry = {"row": n, "original": source}
        if len(cells) != len(COLUMNS):
            rejected.append({**entry, "reason": f"Expected {len(COLUMNS)} columns, found {len(cells)}"})
            continue
        v = {k: x.strip() for k, x in source.items()}
        problem = None
        for k in ("year", "total_residents", "aapi_residents"):
            if not v[k]:
                problem = f"{k} is blank"
            elif not NUMBER.fullmatch(v[k]):
                problem = f"{k} is not a whole number"
            if problem:
                break
        if problem is None:
            nums = {k: int(v[k].replace(",", "")) for k in ("year", "total_residents", "aapi_residents")}
            if counties.get(v["county_fips"]) is None:
                problem = f"County code {v['county_fips'] or '(blank)'} is not a New York county"
            elif counties[v["county_fips"]] != v["county_name"]:
                problem = f"The name doesn’t match county code {v['county_fips']}"
            elif nums["year"] not in SCOPE:
                problem = "The year is outside this update (2020, 2022, 2024)"
            elif nums["total_residents"] <= 0 or nums["aapi_residents"] > nums["total_residents"]:
                problem = "The counts are out of range"
            elif v["synthetic"].lower() != "true":
                problem = "The synthetic flag is missing"
        if problem:
            rejected.append({**entry, "reason": problem})
            continue
        row = {**v, **nums, "synthetic": "true"}
        changes = [{"field": k, "from": source[k], "to": str(row[k])} for k in COLUMNS if source[k] != str(row[k])]
        if changes:
            repaired.append({**entry, "changes": changes, "reason": "Removed extra spaces or thousands separators"})
        key = (row["county_fips"], row["year"])
        if key in kept:
            first, at = kept[key]
            if first == row:
                duplicates.append({**entry, "reason": f"Exact copy of row {at}"})
            else:
                conflicts.append({**entry, "reason": f"Different values from row {at} for the same county and year"})
            continue
        kept[key] = (row, n)
    missing = [
        {"county_fips": f, "county_name": counties[f], "year": y} for f in counties for y in SCOPE if (f, y) not in kept
    ]
    return {
        "incoming": len(table) - 1,
        "repaired": repaired,
        "duplicates": duplicates,
        "conflicts": conflicts,
        "rejected": rejected,
        "missing": missing,
        "valid": len(kept),
        "rows": [r for r, _ in kept.values()],
        "ready": not conflicts and not missing,
    }


def preview(db: sqlite3.Connection, report: dict) -> dict:
    """Compare the proposed rows with what is published now."""
    live = {(r["county_fips"], r["year"]): r for r in db.execute("SELECT * FROM observation")}
    names = dict(db.execute("SELECT fips,name FROM county"))
    changes, impact = [], {}
    for r in report["rows"]:
        old = live[r["county_fips"], r["year"]]
        if (old["total_residents"], old["aapi_residents"]) != (r["total_residents"], r["aapi_residents"]):
            before, after = (
                100 * old["aapi_residents"] / old["total_residents"],
                100 * r["aapi_residents"] / r["total_residents"],
            )
            changes.append(
                {
                    "fips": r["county_fips"],
                    "county": names[r["county_fips"]],
                    "year": r["year"],
                    "before": {"total": old["total_residents"], "aapi": old["aapi_residents"], "share": before},
                    "after": {"total": r["total_residents"], "aapi": r["aapi_residents"], "share": after},
                    "points": after - before,
                }
            )
    proposed = {(r["county_fips"], r["year"]): (r["total_residents"], r["aapi_residents"]) for r in report["rows"]}
    for y in SCOPE:
        old = [(r["total_residents"], r["aapi_residents"]) for (f, yy), r in live.items() if yy == y]
        new = [
            proposed.get((f, yy), (r["total_residents"], r["aapi_residents"])) for (f, yy), r in live.items() if yy == y
        ]
        (t0, a0), (t1, a1) = (tuple(map(sum, zip(*v, strict=True))) for v in (old, new))
        impact[y] = {
            "before": {"total": t0, "aapi": a0, "share": 100 * a0 / t0},
            "after": {"total": t1, "aapi": a1, "share": 100 * a1 / t1},
            "added": a1 - a0,
        }
    return {"changes": changes, "statewide": impact}


def publish(db: sqlite3.Connection, report: dict, note: str) -> dict:
    """Replace the three declared years. The caller's transaction makes it all or nothing."""
    if not report["ready"] or report["valid"] != 62 * len(SCOPE):
        raise ValueError("Resolve conflicts and missing county-years before publishing.")
    changes = preview(db, report)["changes"]
    if not changes:
        return {"changed": 0, "release": db.execute("SELECT release_no FROM release_info").fetchone()[0]}
    # Household totals follow residents. This update changes no resident totals, so they stay the same here.
    for c in changes:
        homes = db.execute(
            "SELECT total_households,total_residents FROM observation WHERE county_fips=? AND year=?",
            (c["fips"], c["year"]),
        ).fetchone()
        count = homes[0] if homes[1] == c["after"]["total"] else round(homes[0] * c["after"]["total"] / homes[1])
        db.execute(
            "UPDATE observation SET total_residents=?,aapi_residents=?,total_households=? WHERE county_fips=? AND year=?",
            (c["after"]["total"], c["after"]["aapi"], count, c["fips"], c["year"]),
        )
    recalibrate(db, [(c["fips"], c["year"]) for c in changes])
    verify(db)
    db.execute("UPDATE release_info SET release_no=release_no+1,revision=revision+1,digest=?", (digest(db),))
    number = db.execute("SELECT release_no FROM release_info").fetchone()[0]
    db.execute(
        "INSERT INTO release_log(release_no,at,note,changed_rows) VALUES(?,?,?,?)", (number, now(), note, len(changes))
    )
    return {"changed": len(changes), "release": number}


def verify(db: sqlite3.Connection) -> None:
    """Every area and person must still add up to its county total."""
    bad = db.execute("""SELECT 1 FROM observation o JOIN (SELECT z.county_fips,y.year,SUM(y.n_aapi) a,SUM(y.n_other) b,SUM(y.n_households) h FROM zone_year y JOIN zone z USING(zone_no) GROUP BY 1,2) s
        ON s.county_fips=o.county_fips AND s.year=o.year WHERE s.a<>o.aapi_residents OR s.a+s.b<>o.total_residents OR s.h<>o.total_households LIMIT 1""").fetchone()
    if bad or db.execute("SELECT COUNT(*) FROM observation").fetchone()[0] != 372:
        raise ValueError("The totals no longer agree, so nothing was published.")
