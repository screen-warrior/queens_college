"""County figures, geometry, map layers, the directory and the statewide report."""

from __future__ import annotations

import json
from concurrent.futures import ThreadPoolExecutor
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import FileResponse

from ..config import ROOT
from ..db import reading, release
from ..fields import YEARS
from ..query import Spec, run
from .common import DISCLOSURE, cfg, csv_file, missing

router = APIRouter()
Fips = Annotated[str, Query(pattern=r"^36\d{3}$")]
Year = Literal["2014", "2016", "2018", "2020", "2022", "2024"]


def pct(a: int, b: int) -> float | None:
    return 100 * a / b if b else None


def state_series(db) -> list[dict]:
    """Statewide share is summed counts over summed residents, never an average of county shares."""
    return [
        {"year": y, "total": t, "aapi": a, "share": pct(a, t)}
        for y, t, a in db.execute(
            "SELECT year,SUM(total_residents),SUM(aapi_residents) FROM observation GROUP BY year ORDER BY year"
        )
    ]


def moved(by: float, unit: str = "") -> str:
    """A change in words. One too small to show isn't called 0.0, and no change at all says so."""
    if not by:
        return "stayed the same"
    size = f"{abs(by):.1f}" if unit else f"{abs(by):,}"
    return f"{'rose' if by > 0 else 'fell'} by {'less than 0.1' if size == '0.0' else size}{unit}"


@router.get("/api/health")
def health(request: Request):
    with reading(cfg(request).db) as db:
        return {"ok": True, "synthetic": True, **release(db)}


@router.get("/api/manifest")
def manifest(request: Request):
    with reading(cfg(request).db) as db:
        return {**json.loads(db.execute("SELECT value FROM manifest").fetchone()[0]), **release(db)}


@router.get("/api/atlas")
def atlas(request: Request):
    with reading(cfg(request).db) as db:
        series: dict[str, list] = {}
        for r in db.execute("SELECT * FROM observation ORDER BY county_fips,year"):
            series.setdefault(r["county_fips"], []).append(
                {
                    "year": r["year"],
                    "total": r["total_residents"],
                    "aapi": r["aapi_residents"],
                    "share": pct(r["aapi_residents"], r["total_residents"]),
                }
            )
        counties = [{**dict(c), "series": series[c["fips"]]} for c in db.execute("SELECT * FROM county ORDER BY name")]
        return {"counties": counties, "state": state_series(db), "release": release(db), "synthetic": True}


@router.get("/api/atlas/zones")
def zones(request: Request, year: Year = "2024"):
    with reading(cfg(request).db) as db:
        rows = db.execute(
            "SELECT zone_id,county_fips,lon,lat,n_aapi FROM zone JOIN zone_year USING(zone_no) WHERE year=? ORDER BY zone_id",
            (int(year),),
        ).fetchall()
        return {"year": int(year), "zones": [tuple(r) for r in rows], "release": release(db), "synthetic": True}


@router.get("/api/geo/counties")
def geometry():
    return FileResponse(ROOT / "fixtures" / "ny-counties.geojson", media_type="application/geo+json")


@router.get("/api/atlas/evidence")
def evidence(
    request: Request,
    county: Fips,
    year: Year = "2024",
    compare: Annotated[str | None, Query(pattern=r"^36\d{3}$")] = None,
):
    """The comparison panel's figures and its plain sentence."""
    if compare == county:
        raise HTTPException(422, "Choose two different counties to compare.")
    with reading(cfg(request).db) as db:

        def one(f: str) -> dict:
            c = db.execute("SELECT fips,name FROM county WHERE fips=?", (f,)).fetchone()
            if not c:
                raise missing("county")
            s = [
                {"year": r[0], "total": r[1], "aapi": r[2], "share": pct(r[2], r[1])}
                for r in db.execute(
                    "SELECT year,total_residents,aapi_residents FROM observation WHERE county_fips=? ORDER BY year",
                    (f,),
                )
            ]
            now = next(x for x in s if x["year"] == int(year))
            first = s[0]
            return {
                **dict(c),
                "series": s,
                "now": now,
                "first": first,
                "points": now["share"] - first["share"],
                "change": pct(now["aapi"] - first["aapi"], first["aapi"]),
            }

        a = one(county)
        b = one(compare) if compare else None
        state = next(x for x in state_series(db) if x["year"] == int(year))
        gap = a["now"]["share"] - (b["now"]["share"] if b else state["share"])
        other = f"{b['name']} County" if b else "the state as a whole"
        way = (
            "the same share as"
            if abs(gap) < 0.05
            else f"{abs(gap):.1f} percentage points {'above' if gap > 0 else 'below'}"
        )
        text = f"In the {year} sample, {a['now']['aapi']:,} of {a['now']['total']:,} residents in {a['name']} County are in the AAPI group. That is {a['now']['share']:.1f}%, {way} {other}."
        places = [
            dict(r)
            for r in db.execute(
                """SELECT p.name,e.exhibit_id,e.title,e.introduction,p.county_fips AS fips FROM exhibit e JOIN place p USING(place_id)
            WHERE p.county_fips IN (?,?) ORDER BY e.position""",
                (county, compare or ""),
            )
        ]
        return {
            "county": a,
            "compare": b,
            "state": state,
            "gap": gap,
            "sentence": text,
            "stories": places,
            "release": release(db),
            "synthetic": True,
            "formula": "Share = 100 × people in the sample AAPI group ÷ all residents in the county",
        }


def observation_rows(db, counties: list[str], years: list[int]):
    rel = release(db)["release_no"]
    yield [
        "county_fips",
        "county_name",
        "year",
        "total_residents",
        "aapi_residents",
        "aapi_share_percent",
        "synthetic",
        "release",
        "note",
    ]
    for r in db.execute(
        "SELECT o.*,c.name FROM observation o JOIN county c ON c.fips=o.county_fips ORDER BY year,county_fips"
    ):
        if (not counties or r["county_fips"] in counties) and (not years or r["year"] in years):
            yield [
                r["county_fips"],
                r["name"],
                r["year"],
                r["total_residents"],
                r["aapi_residents"],
                pct(r["aapi_residents"], r["total_residents"]),
                "true",
                rel,
                DISCLOSURE,
            ]


@router.get("/api/atlas/export.csv")
def export(
    request: Request,
    counties: Annotated[str, Query(pattern=r"^(36\d{3}(,36\d{3})*)?$", max_length=400)] = "",
    years: Annotated[str, Query(pattern=r"^(20\d\d(,20\d\d)*)?$")] = "",
):
    with reading(cfg(request).db) as db:
        return csv_file(
            "synthetic-county-data.csv",
            list(
                observation_rows(
                    db, counties.split(",") if counties else [], [int(y) for y in years.split(",")] if years else []
                )
            ),
        )


@router.get("/api/report")
def report(request: Request, start: Year = "2020", end: Year = "2024", spotlight: Fips = "36081"):
    a, b = int(start), int(end)
    if a >= b:
        raise HTTPException(422, "The first year must be earlier than the last year.")
    with reading(cfg(request).db) as db:
        rows = [
            dict(r)
            for r in db.execute(
                """SELECT c.fips,c.name,c.region,x.aapi_residents AS a0,x.total_residents AS t0,y.aapi_residents AS a1,y.total_residents AS t1
            FROM county c JOIN observation x ON x.county_fips=c.fips AND x.year=? JOIN observation y ON y.county_fips=c.fips AND y.year=?""",
                (a, b),
            )
        ]
        spot = next((r for r in rows if r["fips"] == spotlight), None)
        if len(rows) != 62 or spot is None:
            raise HTTPException(409, "This snapshot is incomplete, so the report isn’t shown.")
        for r in rows:
            r |= {
                "s0": pct(r["a0"], r["t0"]),
                "s1": pct(r["a1"], r["t1"]),
                "added": r["a1"] - r["a0"],
                "change": pct(r["a1"] - r["a0"], r["a0"]),
            }
            r["points"] = r["s1"] - r["s0"]
        state = state_series(db)
        s0, s1 = (next(x for x in state if x["year"] == y) for y in (a, b))
        rows.sort(key=lambda r: -r["s1"])
        top, most = rows[0], max(rows, key=lambda r: r["added"])
        five = sorted(rows, key=lambda r: -r["a1"])[:5]
        regions: dict[str, list[int]] = {}
        for r in rows:
            v = regions.setdefault(r["region"], [0, 0])
            v[0] += r["a1"]
            v[1] += r["t1"]
        up, points = sum(r["points"] > 0 for r in rows), s1["share"] - s0["share"]
        summary = [
            f"In the {b} sample, {s1['aapi']:,} of New York’s {s1['total']:,} residents are in the AAPI group. That is {s1['share']:.1f}% of the state.",
            f"The share {moved(points, ' percentage points')} {'from' if points else 'as in'} {a}, and the count {moved(s1['aapi'] - s0['aapi'])}. The share went up in {up} of 62 counties.",
        ]
        if s1["aapi"]:
            summary += [
                f"{top['name']} County has the highest share, at {top['s1']:.1f}%. "
                + (
                    f"{most['name']} County added the most people, {most['added']:,}."
                    if most["added"] > 0
                    else "No county added people."
                ),
                f"Five counties ({', '.join(r['name'] for r in five[:-1])} and {five[-1]['name']}) hold {100 * sum(r['a1'] for r in five) / s1['aapi']:.0f}% of the statewide group.",
            ]
        else:
            summary.append("No county has anyone in the group.")
        ex = [
            dict(r)
            for r in db.execute(
                """SELECT e.exhibit_id,e.title,e.introduction,p.name AS place,c.name AS county FROM exhibit e JOIN place p USING(place_id) JOIN county c ON c.fips=p.county_fips
            ORDER BY (p.county_fips=?) DESC,e.position LIMIT 3""",
                (spotlight,),
            )
        ]
        return {
            "start": a,
            "end": b,
            "state": state,
            "counties": rows,
            "summary": summary,
            "spotlight": spot,
            "exhibits": ex,
            "release": release(db),
            "synthetic": True,
            "regions": sorted(
                ({"region": k, "aapi": v[0], "total": v[1], "share": pct(*v)} for k, v in regions.items()),
                key=lambda r: -r["share"],
            ),
            "history": [
                dict(r) for r in db.execute("SELECT release_no,at,note,changed_rows FROM release_log ORDER BY id DESC")
            ],
        }


# ---------- map layers ----------

RENT, OWN = ({"field": "tenure", "op": "eq", "value": v} for v in ("rent", "own"))
THEMES = {
    "rent": ("Rent burden", "households", [RENT], lambda n: [{"field": "rent_share_pct", "op": "gte", "value": n}]),
    "owner": (
        "Owner cost burden",
        "households",
        [OWN],
        lambda n: [{"field": "owner_cost_share_pct", "op": "gte", "value": n}],
    ),
    "language": (
        "Speaks English less than very well",
        "people",
        [{"field": "age", "op": "gte", "value": 5}],
        lambda n: [{"field": "english_proficiency", "op": "in", "value": ["well", "not_well", "not_at_all"]}],
    ),
    "offline": (
        "No internet at home",
        "households",
        [],
        lambda n: [{"field": "home_internet", "op": "eq", "value": "none"}],
    ),
    "broadband": (
        "No fixed broadband",
        "households",
        [],
        lambda n: [{"field": "fixed_broadband", "op": "eq", "value": 0}],
    ),
    "cellular": (
        "Cellular data only",
        "households",
        [],
        lambda n: [
            {"field": "fixed_broadband", "op": "eq", "value": 0},
            {"field": "mobile_data_plan", "op": "eq", "value": 1},
        ],
    ),
}


POOL = ThreadPoolExecutor(max_workers=len(YEARS), thread_name_prefix="theme")


@router.get("/api/layers/theme/{name}")
def theme(request: Request, name: str, year: Year = "2024", threshold: Annotated[int, Query(ge=10, le=80)] = 30):
    """One year’s figures, with the county values of all six years, so a map color means the same in each of them."""
    if name not in THEMES:
        raise missing("map layer")
    title, unit, base, match = THEMES[name]

    def one(y: int) -> dict:
        spec = Spec.model_validate(
            {
                "year": y,
                "unit": unit,
                "base": {"all": base},
                "match": {"all": match(threshold)},
                "measure": "rate",
                "row": "county",
            }
        )
        with reading(cfg(request).db) as db:
            rel = release(db)
            key = (rel["revision"], "run", spec.model_dump_json())
            return {
                "spec": spec.model_dump(),
                **request.app.state.cache.get(key, lambda: run(db, spec)),
                "release": rel,
            }

    # The six run side by side, so the first load takes little longer than one, and each stays ready for playback.
    years: list[dict] = []
    while len({a["release"]["revision"] for a in years}) != 1:  # once more, if a publication came between them
        years = list(POOL.map(one, YEARS))
    every = [r["value"] for a in years for r in a["rows"]]
    return {"name": name, "title": title, **years[YEARS.index(int(year))], "every": every, "synthetic": True}


Lang = Annotated[str | None, Query(pattern=r"^[a-z]{2,5}$")]
Access = Literal["yes", "no", "unknown"]


@router.get("/api/layers/sites")
def sites(
    request: Request,
    service: Annotated[str | None, Query(pattern=r"^[a-z]{2,20}$")] = None,
    language: Lang = None,
    access: Access | None = None,
    unknown_language: bool = False,
):
    where, args = ["1"], []
    if service:
        where.append("EXISTS(SELECT 1 FROM offering f WHERE f.site_id=s.site_id AND f.service_id=?)")
        args.append(service)
    if language:
        where.append(
            "EXISTS(SELECT 1 FROM offering f JOIN offering_language l USING(offering_id) WHERE f.site_id=s.site_id AND l.language_code=? AND (? IS NULL OR f.service_id=?))"
        )
        args += [language, service, service]
    if unknown_language:
        where.append(
            "EXISTS(SELECT 1 FROM offering f WHERE f.site_id=s.site_id AND f.languages_known=0 AND (? IS NULL OR f.service_id=?))"
        )
        args += [service, service]
    if access:
        where.append("s.step_free=?")
        args.append(access)
    with reading(cfg(request).db) as db:
        rows = [
            dict(r)
            for r in db.execute(
                f"""SELECT s.site_id,s.org_id,o.name,s.label,s.county_fips AS fips,s.lon,s.lat,s.step_free,s.checked_on,s.status,
            (SELECT group_concat(v.label,', ') FROM offering f JOIN service v USING(service_id) WHERE f.site_id=s.site_id) AS services,
            (SELECT COUNT(*) FROM offering f WHERE f.site_id=s.site_id AND f.languages_known=0) AS unknown_languages
            FROM site s JOIN organization o USING(org_id) WHERE {" AND ".join(where)} ORDER BY o.name,s.site_id""",
                args,
            )
        ]
        per: dict[str, int] = {}
        for r in rows:
            per[r["fips"]] = per.get(r["fips"], 0) + 1
        return {
            "sites": rows,
            "organizations": len({r["org_id"] for r in rows}),
            "byCounty": per,
            "synthetic": True,
            "services": [dict(r) for r in db.execute("SELECT service_id AS code,label FROM service ORDER BY label")],
            "languages": [
                dict(r) for r in db.execute("SELECT code,label FROM language WHERE code<>'other' ORDER BY label")
            ],
        }


@router.get("/api/layers/facilities")
def facilities(
    request: Request,
    kind: Literal["school", "clinic", "library"] | None = None,
    language: Lang = None,
    access: Access | None = None,
):
    with reading(cfg(request).db) as db:
        rows = db.execute(
            """SELECT facility_id AS id,kind,f.name,county_fips AS fips,c.name AS county,lon,lat,program,COALESCE(l.label,'Unknown') AS language,step_free,period FROM facility f
            JOIN county c ON c.fips=f.county_fips LEFT JOIN language l ON l.code=f.language_code WHERE (?1 IS NULL OR kind=?1) AND (?2 IS NULL OR language_code=?2) AND (?3 IS NULL OR step_free=?3) ORDER BY facility_id""",
            (kind, language, access),
        )
        return {"facilities": [dict(r) for r in rows], "synthetic": True}


@router.get("/api/layers/routes")
def routes(request: Request):
    with reading(cfg(request).db) as db:
        out = [
            dict(r) | {"stops": []}
            for r in db.execute("SELECT route_id AS id,name,mode,period FROM route ORDER BY route_id")
        ]
        for r in out:
            r["stops"] = [
                dict(s)
                for s in db.execute(
                    "SELECT name,county_fips AS fips,lon,lat FROM stop WHERE route_id=? ORDER BY position", (r["id"],)
                )
            ]
        return {"routes": out, "synthetic": True}


@router.get("/api/layers/jobs")
def jobs(request: Request, year: Year = "2024", county: Annotated[str | None, Query(pattern=r"^36\d{3}$")] = None):
    y = max(2020, int(year))
    with reading(cfg(request).db) as db:
        rows = db.execute(
            """SELECT origin_fips AS origin,a.name AS origin_name,dest_fips AS dest,b.name AS dest_name,jobs FROM job_flow JOIN county a ON a.fips=origin_fips JOIN county b ON b.fips=dest_fips
            WHERE year=? AND (? IS NULL OR ? IN (origin_fips,dest_fips)) ORDER BY jobs DESC LIMIT ?""",
            (y, county, county, 60 if county else 40),
        )
        return {
            "year": y,
            "flows": [dict(r) for r in rows],
            "note": "" if y == int(year) else "Job flows start in 2020, so 2020 is shown.",
            "synthetic": True,
        }


@router.get("/api/layers/history")
def history(
    request: Request,
    start: Annotated[int, Query(ge=1900, le=2030)] = 1960,
    end: Annotated[int, Query(ge=1900, le=2030)] = 2030,
    subject: Annotated[str | None, Query(max_length=60)] = None,
):
    with reading(cfg(request).db) as db:
        rows = db.execute(
            """SELECT p.place_id,p.name,p.county_fips AS fips,p.lon,p.lat,e.exhibit_id,e.title,COUNT(DISTINCT i.item_id) AS items,MIN(i.year) AS first,MAX(i.year) AS last
            FROM place p JOIN exhibit e USING(place_id) JOIN item i USING(exhibit_id) WHERE i.year BETWEEN ? AND ? AND (? IS NULL OR EXISTS(SELECT 1 FROM item_subject s WHERE s.item_id=i.item_id AND s.subject_id=?))
            GROUP BY e.exhibit_id ORDER BY e.position""",
            (start, end, subject, subject),
        )
        return {"places": [dict(r) for r in rows], "synthetic": True}


@router.get("/api/organizations")
def organizations(
    request: Request,
    county: Annotated[str | None, Query(pattern=r"^36\d{3}$")] = None,
    service: Annotated[str | None, Query(pattern=r"^[a-z]{2,20}$")] = None,
    page: Annotated[int, Query(ge=1, le=500)] = 1,
):
    with reading(cfg(request).db) as db:
        # Both filters must hold at the same site.
        where = """WHERE EXISTS(SELECT 1 FROM site s WHERE s.org_id=o.org_id AND (?1 IS NULL OR s.county_fips=?1)
            AND (?2 IS NULL OR EXISTS(SELECT 1 FROM offering f WHERE f.site_id=s.site_id AND f.service_id=?2)))"""
        total = db.execute(f"SELECT COUNT(*) FROM organization o {where}", (county, service)).fetchone()[0]
        rows = db.execute(
            f"SELECT o.org_id,o.name,o.about,(SELECT COUNT(*) FROM site s WHERE s.org_id=o.org_id) AS sites FROM organization o {where} ORDER BY o.name LIMIT 24 OFFSET ?3",
            (county, service, (page - 1) * 24),
        )
        return {
            "total": total,
            "page": page,
            "size": 24,
            "organizations": [dict(r) for r in rows],
            "services": [dict(r) for r in db.execute("SELECT service_id AS code,label FROM service ORDER BY label")],
            "synthetic": True,
        }


@router.get("/api/organizations/{org_id}")
def organization(request: Request, org_id: str):
    with reading(cfg(request).db) as db:
        o = db.execute("SELECT * FROM organization WHERE org_id=?", (org_id,)).fetchone()
        if not o:
            raise missing("organization")
        places = []
        for s in db.execute(
            "SELECT s.*,c.name AS county FROM site s JOIN county c ON c.fips=s.county_fips WHERE org_id=? ORDER BY site_id",
            (org_id,),
        ).fetchall():
            offers = [
                {
                    "service": f["label"],
                    "hours": f["hours"],
                    # Always a list. It is empty when nobody has confirmed the languages.
                    "languages_known": bool(f["languages_known"]),
                    "languages": [
                        r[0]
                        for r in db.execute(
                            "SELECT label FROM offering_language JOIN language ON code=language_code WHERE offering_id=? ORDER BY label",
                            (f["offering_id"],),
                        )
                    ],
                }
                for f in db.execute(
                    "SELECT f.*,v.label FROM offering f JOIN service v USING(service_id) WHERE site_id=? ORDER BY v.label",
                    (s["site_id"],),
                ).fetchall()
            ]
            places.append(
                {
                    "site_id": s["site_id"],
                    "label": s["label"],
                    "county": s["county"],
                    "fips": s["county_fips"],
                    "step_free": s["step_free"],
                    "checked_on": s["checked_on"],
                    "offers": offers,
                }
            )
        return {**dict(o), "sites": places, "synthetic": True}
