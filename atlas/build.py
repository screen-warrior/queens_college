"""Create the local database. Run once with `python -m atlas setup`; never at page load."""

from __future__ import annotations

import hashlib
import json
import os
import sqlite3
import time
from pathlib import Path

import numpy as np

from . import fields as F
from .archive_build import build_archive
from .community import build_community
from .config import ROOT
from .generate import SEED, VERSION, build_areas, build_people
from .presets import PRESETS

HERE = Path(__file__).parent
# Decoded once from us-atlas 3.0.1 with generate.county_features, so a server build needs no Node.
SHAPES = ROOT / "fixtures" / "ny-counties.geojson"
SIZES = {"full": (1_000_000, 5_000), "small": (60_000, 1_000)}
# Everything staff can change. Reset copies these back from the seed file.
MUTABLE = (
    "release_info",
    "release_log",
    "observation",
    "item",
    "subject",
    "item_subject",
    "import_batch",
    "item_draft",
    "consultation",
    "milestone",
    "analysis",
    "search_token",
)


def digest(db: sqlite3.Connection) -> str:
    rows = db.execute("SELECT county_fips,year,total_residents,aapi_residents FROM observation ORDER BY 1,2").fetchall()
    return hashlib.sha256(json.dumps([tuple(r) for r in rows]).encode()).hexdigest()


def add_workspace(db: sqlite3.Connection) -> None:
    ws = json.loads((ROOT / "fixtures" / "workspace.json").read_text(encoding="utf-8"))
    c = ws["consultation"]
    db.execute(
        "INSERT INTO consultation VALUES(?,?,?,?)", (c["id"], json.dumps(c, ensure_ascii=False), c["status"], c["note"])
    )
    deliver = [
        "Quality log and reviewed county file",
        "Checked figures, tables and exhibits",
        "Published statewide report",
    ]
    for i, (m, d) in enumerate(zip(ws["project"]["milestones"], deliver, strict=True), 1):
        db.execute("INSERT INTO milestone VALUES(?,?,?,?,?,?)", (i, m["task"], m["owner"], m["due"], d, m["state"]))
    for name, spec, note in PRESETS:
        db.execute(
            "INSERT INTO analysis(name,spec_json,release_no,saved_at,note,preset) VALUES(?,?,1,'2026-12-29T09:00:00Z',?,1)",
            (name, json.dumps(spec), note),
        )


def build(folder: Path, size: str = "full", log=print) -> dict:
    persons, zones = SIZES[size]
    folder.mkdir(parents=True, exist_ok=True)
    started = time.perf_counter()
    temp = folder / "building.sqlite"
    temp.unlink(missing_ok=True)
    features = json.loads(SHAPES.read_text(encoding="utf-8"))["features"]
    db = sqlite3.connect(temp)
    db.execute("PRAGMA journal_mode=OFF")
    db.execute("PRAGMA synchronous=OFF")
    db.executescript((HERE / "schema.sql").read_text(encoding="utf-8"))
    streams = [np.random.Generator(np.random.PCG64(s)) for s in np.random.SeedSequence(SEED).spawn(3)]
    log("Areas and county totals")
    build_areas(db, streams[0], features, zones)
    log("People and households")
    build_people(db, streams[1], persons, log)
    log("Community layers and archive")
    build_community(db, streams[2], features)
    build_archive(db)
    add_workspace(db)
    db.execute("INSERT INTO release_info VALUES(1,1,1,1,?)", (digest(db),))
    db.execute("INSERT INTO release_log VALUES(1,1,'2026-12-29T09:00:00Z','First synthetic release',372)")
    log("Indexes and checks")
    db.executescript((HERE / "indexes.sql").read_text(encoding="utf-8"))
    if db.execute("PRAGMA foreign_key_check").fetchone():
        raise ValueError("Broken links between tables")
    counts = {
        t: db.execute(f"SELECT COUNT(*) FROM {t}").fetchone()[0]
        for t in (
            "county",
            "observation",
            "zone",
            "zone_year",
            "household",
            "person",
            "person_ancestry",
            "organization",
            "site",
            "offering",
            "facility",
            "route",
            "stop",
            "job_flow",
            "exhibit",
            "item",
            "place",
            "subject",
        )
    }
    info = {
        "edition": VERSION,
        "configuration": size,
        "seed": SEED,
        "numpy": np.__version__,
        "generator_version": VERSION,
        "synthetic": True,
        "snapshots": list(F.YEARS),
        "counts": counts,
        "fields": {
            "original": sum(f.stage == 0 for f in F.FIELDS),
            "added": sum(f.stage in (1, 2) for f in F.FIELDS),
            "calculated": sum(f.stage == 3 for f in F.FIELDS),
            "total": len(F.FIELDS),
        },
        "units": "People carry person weights. A household carries the smallest weight among its members.",
        "boundaries": "us-atlas 3.0.1, counties-10m. 2017 Census cartographic boundaries. ISC license.",
        "missing": "An empty answer is unknown when the question applies to the person or household, and not applicable when it doesn’t.",
        "money": "Invented dollars. Values in different snapshots are not adjusted for inflation.",
        "source": "Generated on this computer. No survey or archive data.",
    }
    db.execute("INSERT INTO manifest VALUES('release',?)", (json.dumps(info, ensure_ascii=False),))
    db.commit()
    db.execute("ANALYZE")
    db.execute("PRAGMA journal_mode=WAL")
    db.close()
    save_seed(temp, folder / "seed.sqlite")
    for tail in ("-wal", "-shm"):
        (folder / f"atlas.sqlite{tail}").unlink(missing_ok=True)
        (folder / f"building.sqlite{tail}").unlink(missing_ok=True)
    os.replace(temp, folder / "atlas.sqlite")
    info["build_seconds"] = round(time.perf_counter() - started, 1)
    info["database_mb"] = round((folder / "atlas.sqlite").stat().st_size / 1e6)
    (folder / "manifest.json").write_text(json.dumps(info, indent=2, ensure_ascii=False), encoding="utf-8")
    log(f"Done in {info['build_seconds']} s, {info['database_mb']} MB")
    return info


def save_seed(source: Path, target: Path) -> None:
    target.unlink(missing_ok=True)
    db = sqlite3.connect(target)
    db.execute("ATTACH ? AS src", (str(source),))
    for t in MUTABLE:
        db.execute(f"CREATE TABLE {t} AS SELECT * FROM src.{t}")
    db.commit()
    db.close()
