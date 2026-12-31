"""Archive items, exhibits, illustrations, search and connections."""

from __future__ import annotations

import json
from typing import Annotated, Literal

from fastapi import APIRouter, Query, Request
from fastapi.responses import JSONResponse, Response

from ..art import draw
from ..db import reading, release
from ..search import KINDS, neighbors, node, search, shorten, snippet, words
from .common import DISCLOSURE, cfg, missing

router = APIRouter()
NodeId = r"^[a-z]+:[A-Za-z0-9_-]{1,60}$"
CARD = "item_id AS id,title,description,kind,format,year,place,county,county_fips AS fips,exhibit_id,exhibit_title,alt,excerpt"


@router.get("/api/archive")
def archive(
    request: Request,
    q: Annotated[str, Query(max_length=120)] = "",
    kind: Annotated[str | None, Query(max_length=40)] = None,
    place: Annotated[str | None, Query(max_length=8)] = None,
    subject: Annotated[str | None, Query(max_length=80)] = None,
    start: Annotated[int | None, Query(ge=1900, le=2030)] = None,
    end: Annotated[int | None, Query(ge=1900, le=2030)] = None,
    sort: Literal["relevance", "oldest", "newest", "title"] = "relevance",
    page: Annotated[int, Query(ge=1, le=200)] = 1,
):
    terms = words(q)[:24]
    with reading(cfg(request).db) as db:
        where, args, rank = ["1"], [], ""
        if q.strip() and not terms:
            return {
                "total": 0,
                "items": [],
                "page": 1,
                "size": 24,
                "terms": [],
                "facets": facets(db),
                "synthetic": True,
            }
        for t in terms:
            where.append(
                "EXISTS(SELECT 1 FROM search_token t WHERE t.doc_id='item:'||i.item_id AND t.token>=? AND t.token<?)"
            )
            args += [t, t + "\U0010ffff"]
        for clause, value in (
            ("kind=?", kind),
            ("place_id=?", place),
            ("EXISTS(SELECT 1 FROM item_subject s WHERE s.item_id=i.item_id AND s.subject_id=?)", subject),
            ("year>=?", start),
            ("year<=?", end),
        ):
            if value is not None:
                where.append(clause)
                args.append(value)
        order_args: list[str] = []
        if terms and sort == "relevance":
            rank = "+".join(
                "COALESCE((SELECT MAX(score) FROM search_token t WHERE t.doc_id='item:'||i.item_id AND t.token>=? AND t.token<?),0)"
                for _ in terms
            )
            rank += " DESC,"
            order_args = [x for t in terms for x in (t, t + "\U0010ffff")]
        order = {
            "relevance": f"{rank}item_id",
            "oldest": "year,item_id",
            "newest": "year DESC,item_id",
            "title": "title COLLATE NOCASE,item_id",
        }[sort]
        body = f"FROM item_context i WHERE {' AND '.join(where)}"
        total = db.execute(f"SELECT COUNT(*) {body}", args).fetchone()[0]
        rows = [
            dict(r)
            for r in db.execute(
                f"SELECT {CARD} {body} ORDER BY {order} LIMIT 24 OFFSET ?",
                [*args, *order_args, (page - 1) * 24],
            )
        ]
        for r in rows:
            r["parts"] = snippet(f"{r['description']} {r['excerpt'] or ''}", terms) if terms else None
            r["excerpt"] = r["excerpt"] and shorten(r["excerpt"], 190)
        return {
            "total": total,
            "items": rows,
            "page": page,
            "size": 24,
            "terms": terms,
            "facets": facets(db),
            "synthetic": True,
        }


def facets(db) -> dict:
    one = lambda sql: [dict(r) for r in db.execute(sql)]  # noqa: E731
    return {
        "kinds": one("SELECT kind AS code,kind AS label,COUNT(*) AS n FROM item GROUP BY kind ORDER BY kind"),
        "places": one(
            "SELECT p.place_id AS code,p.name||', '||c.name AS label,COUNT(*) AS n FROM item JOIN exhibit USING(exhibit_id) JOIN place p USING(place_id) JOIN county c ON c.fips=p.county_fips GROUP BY p.place_id ORDER BY p.name"
        ),
        "subjects": one(
            "SELECT s.subject_id AS code,s.label,COUNT(*) AS n FROM item_subject JOIN subject s USING(subject_id) GROUP BY s.subject_id ORDER BY s.label"
        ),
        "years": dict(db.execute("SELECT MIN(year) AS first,MAX(year) AS last FROM item").fetchone()),
    }


def full_item(db, item_id: str) -> dict:
    r = db.execute("SELECT * FROM item_context WHERE item_id=?", (item_id,)).fetchone()
    if not r:
        raise missing("archive item")
    subjects = [
        dict(s)
        for s in db.execute(
            "SELECT subject_id AS id,label FROM item_subject JOIN subject USING(subject_id) WHERE item_id=? ORDER BY label",
            (item_id,),
        )
    ]
    near = {
        way: db.execute(
            f"SELECT item_id AS id,title FROM item_context WHERE exhibit_id=? AND position{op}? ORDER BY position {o} LIMIT 1",
            (r["exhibit_id"], r["position"]),
        ).fetchone()
        for way, op, o in (("previous", "<", "DESC"), ("next", ">", "ASC"))
    }
    return {
        "id": r["item_id"],
        "title": r["title"],
        "kind": r["kind"],
        "format": r["format"],
        "year": r["year"],
        "excerpt": r["excerpt"],
        "alt": r["alt"],
        "description": r["description"],
        "creator": r["creator"],
        "place": r["place"],
        "county": r["county"],
        "fips": r["county_fips"],
        "exhibit": {"id": r["exhibit_id"], "title": r["exhibit_title"], "position": r["position"]},
        "subjects": subjects,
        "dc": json.loads(r["dc_json"]),
        **{k: dict(v) if v else None for k, v in near.items()},
        "synthetic": True,
        "label": "Fictional demonstration item",
    }


@router.get("/api/archive/{item_id}")
def item(request: Request, item_id: str):
    with reading(cfg(request).db) as db:
        return {**full_item(db, item_id), "release": release(db)}


@router.get("/api/archive/{item_id}/metadata.json")
def metadata(request: Request, item_id: str):
    with reading(cfg(request).db) as db:
        r = full_item(db, item_id)
        body = {
            "synthetic": True,
            "disclosure": DISCLOSURE,
            "standard": "Dublin Core Metadata Element Set 1.1",
            "dc": r["dc"],
            "association": {"exhibit_id": r["exhibit"]["id"], "county_fips": r["fips"]},
        }
        return JSONResponse(body, headers={"Content-Disposition": f'attachment; filename="{r["id"]}-metadata.json"'})


@router.get("/api/media/{item_id}.svg")
def media(request: Request, item_id: str):
    with reading(cfg(request).db) as db:
        r = db.execute("SELECT art_json,alt FROM item WHERE item_id=?", (item_id,)).fetchone()
        if not r or not r["art_json"]:
            raise missing("illustration")
        return Response(
            draw(json.loads(r["art_json"]), r["alt"]),
            media_type="image/svg+xml",
            headers={
                "Content-Security-Policy": "default-src 'none'; style-src 'unsafe-inline'; frame-ancestors 'none'"
            },
        )


COVER = "(SELECT item_id FROM item i WHERE i.exhibit_id=e.exhibit_id AND i.format='image' ORDER BY i.position LIMIT 1)"


@router.get("/api/exhibits")
def exhibits(request: Request):
    with reading(cfg(request).db) as db:
        rows = db.execute(f"""SELECT e.exhibit_id AS id,e.title,e.title_other,e.introduction,e.theme,e.featured,p.name AS place,c.name AS county,c.fips,c.region,{COVER} AS cover,(SELECT alt FROM item WHERE item_id={COVER}) AS alt,
            (SELECT COUNT(*) FROM item i WHERE i.exhibit_id=e.exhibit_id) AS items FROM exhibit e JOIN place p USING(place_id) JOIN county c ON c.fips=p.county_fips ORDER BY e.position""")
        return {"exhibits": [dict(r) for r in rows], "synthetic": True}


@router.get("/api/exhibits/{exhibit_id}")
def exhibit(request: Request, exhibit_id: str):
    with reading(cfg(request).db) as db:
        e = db.execute(
            f"SELECT e.exhibit_id AS id,e.*,p.name AS place,p.place_id,c.name AS county,c.fips,{COVER} AS cover FROM exhibit e JOIN place p USING(place_id) JOIN county c ON c.fips=p.county_fips WHERE exhibit_id=?",
            (exhibit_id,),
        ).fetchone()
        if not e:
            raise missing("exhibit")
        items = [
            dict(r)
            for r in db.execute(
                f"SELECT {CARD},excerpt AS text,position FROM item_context WHERE exhibit_id=? ORDER BY position",
                (exhibit_id,),
            )
        ]
        for r in items:
            r["excerpt"], r["text"] = (r["text"] and shorten(r["text"], n) for n in (190, 240))
        near = {
            w: db.execute(
                f"SELECT exhibit_id AS id,title FROM exhibit WHERE position{op}? ORDER BY position {o} LIMIT 1",
                (e["position"],),
            ).fetchone()
            for w, op, o in (("previous", "<", "DESC"), ("next", ">", "ASC"))
        }
        out = {
            k: e[k]
            for k in (
                "id",
                "title",
                "title_other",
                "introduction",
                "theme",
                "place",
                "place_id",
                "county",
                "fips",
                "cover",
            )
        }
        return {
            **out,
            "essay": json.loads(e["essay_json"]),
            "items": items,
            **{k: dict(v) if v else None for k, v in near.items()},
            "synthetic": True,
        }


@router.get("/api/search")
def find(
    request: Request,
    q: Annotated[str, Query(max_length=120)] = "",
    kind: Annotated[str | None, Query(max_length=20)] = None,
    county: Annotated[str | None, Query(pattern=r"^36\d{3}$")] = None,
    page: Annotated[int, Query(ge=1, le=100)] = 1,
    size: Annotated[int, Query(ge=1, le=50)] = 20,
    width: Annotated[int, Query(ge=40, le=400)] = 170,
):
    with reading(cfg(request).db) as db:
        return {
            **search(db, q, kind if kind in KINDS else None, county, page, size, width),
            "page": page,
            "size": size,
            "release": release(db),
            "synthetic": True,
        }


@router.get("/api/connections/{node_id}")
def connections(request: Request, node_id: str, page: Annotated[int, Query(ge=1, le=200)] = 1, via: str = ""):
    with reading(cfg(request).db) as db:
        n = node(db, node_id)
        if n is None:
            raise missing("record")
        counties = [n["fips"]] if n["fips"] else []
        if n["kind"] in ("subject", "organization"):  # these can span several counties
            counties = [
                r[0]
                for r in db.execute(
                    "SELECT DISTINCT c.county_fips FROM (SELECT src AS other FROM links WHERE dst=?1 UNION ALL SELECT dst FROM links WHERE src=?1) l JOIN catalog c ON c.doc_id=l.other WHERE c.county_fips IS NOT NULL ORDER BY 1",
                    (node_id,),
                )
            ]
        n["body"] = n["body"].split("\n")[0]
        # The steps that led here, each one once. A step that doesn't exist is left out.
        steps = [s for s in dict.fromkeys(via.split(",")) if s != node_id][-6:]
        titles = dict(
            db.execute(f"SELECT doc_id,title FROM catalog WHERE doc_id IN ({','.join('?' * len(steps))})", steps)
        )
        path = [{"id": s, "title": titles[s]} for s in steps if s in titles]
        return {"node": n, "counties": counties, "path": path, **neighbors(db, node_id, page), "synthetic": True}
