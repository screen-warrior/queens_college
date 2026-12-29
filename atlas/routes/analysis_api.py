"""Self-service questions: run, map, trend, compare, save and export."""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from typing import Annotated

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field, ValidationError

from ..db import reading, release, writing
from ..fields import BY_KEY, YEARS, public_dictionary
from ..importer import now
from ..parse import parse
from ..query import SPARSE, Spec, by_zone, run
from .common import DISCLOSURE, cfg, csv_file, missing

router = APIRouter()
POOL = ThreadPoolExecutor(max_workers=3, thread_name_prefix="trend")


def answer(request: Request, db, spec: Spec) -> dict:
    """One committed question gives one answer everywhere: table, map, export and saved copy."""
    rel = release(db)
    core = Spec.model_validate(
        {**spec.model_dump(), "view": "split", "layers": []}
    )  # presentation never changes a result
    result = request.app.state.cache.get((rel["revision"], "run", core.model_dump_json()), lambda: run(db, core))
    return {"spec": spec.model_dump(), **result, "release": rel, "sparseBelow": SPARSE, "synthetic": True}


@router.get("/api/dictionary")
def dictionary(request: Request):
    with reading(cfg(request).db) as db:
        fields = [dict(f) for f in public_dictionary()]
        for f in fields:
            if f["key"] == "county":
                f["codes"] = [
                    {"code": r["fips"], "label": r["name"]}
                    for r in db.execute("SELECT fips,name FROM county ORDER BY name")
                ]
        return {"fields": fields, "years": list(YEARS), "synthetic": True}


@router.post("/api/analyze")
def analyze(request: Request, spec: Spec):
    with reading(cfg(request).db) as db:
        return answer(request, db, spec)


@router.post("/api/analyze/map")
def analyze_map(request: Request, spec: Spec):
    """The same conditions by county and by synthetic area."""
    core = Spec.model_validate({**spec.model_dump(), "row": "county", "col": None, "view": "split", "layers": []})
    with reading(cfg(request).db) as db:
        rel = release(db)
        counties = answer(request, db, core)
        zones = (
            request.app.state.cache.get((rel["revision"], "zone", core.model_dump_json()), lambda: by_zone(db, core))
            if not spec.sensitive
            else []
        )
        return {
            "counties": counties["rows"],
            "total": counties["total"],
            "text": counties["text"],
            "zones": zones,
            "release": rel,
            "synthetic": True,
        }


@router.post("/api/analyze/trend")
def trend(request: Request, spec: Spec):
    """Rerun the question for every snapshot. Each snapshot is a different invented population."""
    apart = 1 < len(spec.counties) <= 5
    # A distribution always adds to 100% on its own, so a trend shows the count instead.
    measure = "count" if spec.measure == "distribution" else spec.measure
    path = cfg(request).db

    def one(year: int) -> dict:
        with reading(path) as db:
            s = Spec.model_validate(
                {
                    **spec.model_dump(),
                    "year": year,
                    "row": "county" if apart else None,
                    "col": None,
                    "measure": measure,
                    "order": "label",
                    "view": "split",
                    "layers": [],
                }
            )
            r = answer(request, db, s)
            return {"year": year, "total": r["total"], "rows": r["rows"] if apart else [], "release": r["release"]}

    points = list(POOL.map(one, YEARS))
    return {
        "points": points,
        "measure": measure,
        "apart": apart,
        "note": "Shown as a count, because a distribution adds to 100% in every year."
        if spec.measure == "distribution"
        else "",
        "synthetic": True,
    }


class Pair(BaseModel):
    model_config = ConfigDict(extra="forbid")
    a: Spec
    b: Spec


@router.post("/api/analyze/compare")
def compare(request: Request, pair: Pair):
    a, b = pair.a, pair.b
    why = []
    if a.unit != b.unit:
        why.append("One counts people and the other counts households.")
    if a.measure != b.measure:
        why.append("They use different measures.")
    elif a.measure in ("count", "median"):
        why.append("Percentage-point differences apply to percentages only.")
    if a.base != b.base:
        why.append("They start with different populations, so the denominators differ.")
    if (a.row, a.col) != (b.row, b.col):
        why.append("They are grouped differently.")
    if a.measure == b.measure == "distribution" and a.counties != b.counties:
        why.append("Each distribution is measured inside a different area.")
    with reading(cfg(request).db) as db:
        ra, rb = answer(request, db, a), answer(request, db, b)
        differences = None
        if not why:
            key = lambda r: (r.get("g0"), r.get("g1"))  # noqa: E731
            right = {key(r): r for r in rb["rows"]}
            differences = [
                {
                    "label": " · ".join(str(r[k]) for k in ("l0", "l1") if k in r) or "Total",
                    "a": r["value"],
                    "b": o["value"],
                    "points": o["value"] - r["value"] if r["value"] is not None and o["value"] is not None else None,
                }
                for r in ra["rows"]
                if (o := right.get(key(r)))
            ]
        changed = [
            k
            for k in ("year", "unit", "counties", "base", "match", "row", "col", "measure", "metric", "member")
            if getattr(a, k) != getattr(b, k)
        ]
        return {
            "a": ra,
            "b": rb,
            "compatible": not why,
            "why": why,
            "differences": differences,
            "changed": changed,
            "synthetic": True,
        }


class Ask(BaseModel):
    model_config = ConfigDict(extra="forbid")
    text: str = Field(min_length=1, max_length=300)


@router.post("/api/parse")
def understand(request: Request, ask: Ask):
    with reading(cfg(request).db) as db:
        return parse(ask.text, dict(db.execute("SELECT fips,name FROM county").fetchall()))


def read_spec(q: str) -> Spec:
    try:
        return Spec.model_validate_json(q)
    except ValidationError as e:
        raise HTTPException(
            422, "This link holds a question the demo can’t read: " + e.errors()[0]["msg"].removeprefix("Value error, ")
        ) from None


@router.get("/api/analyze/export.csv")
def export(request: Request, q: Annotated[str, Query(max_length=6000)]):
    spec = read_spec(q)
    with reading(cfg(request).db) as db:
        r = answer(request, db, spec)
        dims = [BY_KEY[d].label for d in (spec.row, spec.col) if d]
        t, total = r["text"], r["total"]
        cols = [
            "scope",
            "base",
            "known",
            "missing",
            "inapplicable",
            "matched",
            "denominator",
            "value",
            "profiles",
            "sparse",
        ]
        if spec.measure == "median":
            cols = ["scope", "base", "known", "missing", "inapplicable", "value", "profiles", "sparse"]
        names = {
            "scope": "weight in area",
            "base": "weight in starting group",
            "known": "weight with a known answer",
            "missing": "weight unknown",
            "inapplicable": "weight not applicable",
            "matched": "weight matching",
            "denominator": "denominator weight",
            "profiles": "contributing fictional profiles",
            "sparse": "fewer than 5 profiles",
            "value": {
                "count": "weighted count",
                "median": f"weighted median {BY_KEY[spec.metric].label.lower()}" if spec.metric else "",
            }.get(spec.measure, "percent (unrounded)"),
        }
        rows: list[list] = [
            ["Title", t["title"]],
            ["Area", t["where"]],
            ["Snapshot", spec.year],
            ["Counting unit", spec.unit],
            ["Formula", t["formula"]],
            ["Denominator", t["denominator"]],
            ["Data release", r["release"]["release_no"]],
            ["Disclosure", DISCLOSURE],
            ["Question", spec.model_dump_json()],
            [],
            [*dims, *(names[c] for c in cols)],
        ]
        rows += [
            [
                *(row[f"l{i}"] for i in range(len(dims))),
                *("suppressed" if row.get("suppressed") and row.get(c) is None else row.get(c) for c in cols),
            ]
            for row in r["rows"]
        ]
        if dims:
            rows.append(["Total", *[""] * (len(dims) - 1), *(total.get(c) for c in cols)])
        return csv_file("synthetic-analysis.csv", rows)


# ---------- saved analyses ----------


class Save(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=120)
    spec: Spec


class Rename(BaseModel):
    model_config = ConfigDict(extra="forbid")
    name: str = Field(min_length=1, max_length=120)


def saved(r) -> dict:
    spec, problem = json.loads(r["spec_json"]), None
    try:
        spec = Spec.model_validate(spec).model_dump()
    except ValidationError as e:
        problem = e.errors()[0]["msg"].removeprefix("Value error, ")
    return {
        "id": r["analysis_id"],
        "name": r["name"],
        "spec": spec,
        "release": r["release_no"],
        "saved_at": r["saved_at"],
        "note": r["note"],
        "preset": bool(r["preset"]),
        "problem": problem,
    }


def clean_name(name: str) -> str:
    if not name.strip():
        raise HTTPException(422, "Give the analysis a name.")
    return name.strip()


@router.get("/api/analyses")
def analyses(request: Request):
    with reading(cfg(request).db) as db:
        return {
            "analyses": [saved(r) for r in db.execute("SELECT * FROM analysis ORDER BY preset,analysis_id DESC")],
            "release": release(db),
        }


@router.post("/api/analyses", status_code=201)
def save(request: Request, body: Save):
    with writing(cfg(request).db) as db:
        if db.execute("SELECT COUNT(*) FROM analysis").fetchone()[0] >= 200:
            raise HTTPException(409, "This demo holds 200 saved analyses. Delete one first.")
        cur = db.execute(
            "INSERT INTO analysis(name,spec_json,release_no,saved_at) VALUES(?,?,?,?)",
            (clean_name(body.name), body.spec.model_dump_json(), release(db)["release_no"], now()),
        )
        return saved(db.execute("SELECT * FROM analysis WHERE analysis_id=?", (cur.lastrowid,)).fetchone())


@router.patch("/api/analyses/{analysis_id}")
def rename(request: Request, analysis_id: int, body: Rename):
    with writing(cfg(request).db) as db:
        if not db.execute(
            "UPDATE analysis SET name=? WHERE analysis_id=?", (clean_name(body.name), analysis_id)
        ).rowcount:
            raise missing("saved analysis")
        return saved(db.execute("SELECT * FROM analysis WHERE analysis_id=?", (analysis_id,)).fetchone())


@router.delete("/api/analyses/{analysis_id}")
def remove(request: Request, analysis_id: int):
    with writing(cfg(request).db) as db:
        if not db.execute("DELETE FROM analysis WHERE analysis_id=?", (analysis_id,)).rowcount:
            raise missing("saved analysis")
        return {"deleted": analysis_id}
