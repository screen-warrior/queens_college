"""Clean a county CSV, keep an audit trail and publish it as one transaction."""

from __future__ import annotations

import csv
import io
import re
import sqlite3
from datetime import UTC, datetime
from hashlib import sha256
from urllib.parse import unquote

from .build import digest
from .calibrate import recalibrate

COLUMNS = ["county_fips", "county_name", "year", "total_residents", "aapi_residents", "synthetic"]
SCOPE = (2020, 2022, 2024)
NUMBER = re.compile(r"\d{1,3}(,\d{3})+|\d+")
MAX_TOTAL = 20_000_000  # about as many people as the whole state, and far below what the weights can carry


class Refused(ValueError):
    """A reason written for the person who loaded the file. The text of any other error is never shown."""


def now() -> str:
    return datetime.now(UTC).strftime("%Y-%m-%dT%H:%M:%SZ")


def file_name(sent: str) -> str:
    """The file's name as the browser sent it, safe to show. Only the last part of a path is kept."""
    name = " ".join(re.split(r"[\\/]", unquote(sent))[-1].split())
    # Hindi, Bengali and Nepali names can need the two joiners, which count as control characters.
    name = "".join(c for c in name if c.isprintable() or c in "\u200c\u200d")
    return name[:80].strip(" \u200c\u200d") or "Uploaded file"


def preview_name(raw: bytes, revision: int) -> str:
    """Names one file beside one state of the live figures, so an out-of-date window can be told apart. Not a secret."""
    return sha256(f"{revision}:".encode() + raw).hexdigest()[:16]


def clean(raw: bytes, counties: dict[str, str]) -> dict:
    """Return proposed rows plus every change, duplicate, conflict and rejection with its reason."""
    try:
        reader = csv.reader(io.StringIO(raw.decode("utf-8-sig"), newline=""), strict=True)
        table = list(reader)
    except (UnicodeDecodeError, csv.Error) as e:
        raise Refused("This file isn’t a readable UTF-8 CSV.") from e
    if not table or [c.strip() for c in table[0]] != COLUMNS:
        raise Refused("The columns must be " + ", ".join(COLUMNS) + ".")
    # Spreadsheets leave empty rows behind. They are skipped, but the others keep their place in the file.
    rows = [(n, cells) for n, cells in enumerate(table[1:], 2) if any(c.strip() for c in cells)]
    if len(rows) > 2000:
        raise Refused("This file has too many rows.")
    repaired, duplicates, conflicts, rejected = [], [], [], []
    kept: dict[tuple[str, int], tuple[dict, int]] = {}
    for n, cells in rows:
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
            digits = {k: v[k].replace(",", "") for k in ("year", "total_residents", "aapi_residents")}
            # A number of more than 12 digits is above every limit, and Python refuses to read thousands of them.
            nums = {k: int(d) if len(d) <= 12 else 10**12 for k, d in digits.items()}
            if counties.get(v["county_fips"]) is None:
                problem = f"County code {v['county_fips'] or '(blank)'} is not a New York county"
            elif counties[v["county_fips"]] != v["county_name"]:
                problem = f"The name doesn’t match county code {v['county_fips']}"
            elif nums["year"] not in SCOPE:
                problem = "The year is outside this update (2020, 2022, 2024)"
            elif not 1 <= nums["total_residents"] <= MAX_TOTAL:
                problem = f"total_residents must be from 1 to {MAX_TOTAL:,}"
            elif nums["aapi_residents"] > nums["total_residents"]:
                problem = "aapi_residents is larger than total_residents"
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
        "incoming": len(rows),
        "repaired": repaired,
        "duplicates": duplicates,
        "conflicts": conflicts,
        "rejected": rejected,
        "missing": missing,
        "valid": len(kept),
        "rows": [{**r, "row": n} for r, n in kept.values()],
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
                    "row": r["row"],
                    "fips": r["county_fips"],
                    "county": names[r["county_fips"]],
                    "year": r["year"],
                    "before": {"total": old["total_residents"], "aapi": old["aapi_residents"], "share": before},
                    "after": {"total": r["total_residents"], "aapi": r["aapi_residents"], "share": after},
                    "points": after - before,
                }
            )
    changes.sort(key=lambda c: (c["county"], c["year"]))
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
        raise Refused("Resolve conflicts and missing county-years before publishing.")
    compared = preview(db, report)
    changes = compared["changes"]
    live = db.execute("SELECT release_no FROM release_info").fetchone()[0]
    if not changes:
        return {"changed": 0, "release": live}
    db.executemany(
        "UPDATE observation SET total_residents=?,aapi_residents=? WHERE county_fips=? AND year=?",
        [(c["after"]["total"], c["after"]["aapi"], c["fips"], c["year"]) for c in changes],
    )
    recalibrate(db, [(c["fips"], c["year"]) for c in changes])
    verify(db)
    db.execute("UPDATE release_info SET release_no=release_no+1,revision=revision+1,digest=?", (digest(db),))
    number = db.execute("SELECT release_no FROM release_info").fetchone()[0]
    db.execute(
        "INSERT INTO release_log(release_no,at,note,changed_rows) VALUES(?,?,?,?)", (number, now(), note, len(changes))
    )
    return {"changed": len(changes), "release": number, "compared": {**compared, "from": live, "to": number}}


def verify(db: sqlite3.Connection) -> None:
    """Every area and person must still add up to its county total."""
    bad = db.execute("""SELECT 1 FROM observation o JOIN (SELECT z.county_fips,y.year,SUM(y.n_aapi) a,SUM(y.n_other) b,SUM(y.n_households) h FROM zone_year y JOIN zone z USING(zone_no) GROUP BY 1,2) s
        ON s.county_fips=o.county_fips AND s.year=o.year WHERE s.a<>o.aapi_residents OR s.a+s.b<>o.total_residents OR s.h<>o.total_households LIMIT 1""").fetchone()
    if bad or db.execute("SELECT COUNT(*) FROM observation").fetchone()[0] != 372:
        raise Refused("The totals no longer agree, so nothing was published.")
