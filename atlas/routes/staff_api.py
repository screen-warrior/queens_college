"""Simulated staff work: data review, publication, archive editing, research requests and reset."""

from __future__ import annotations

import json
import logging
import sqlite3
from typing import Annotated, Literal

from fastapi import APIRouter, HTTPException, Query, Request
from pydantic import BaseModel, ConfigDict, Field

from ..archive_build import link_subjects, same_name
from ..build import MUTABLE
from ..calibrate import recalibrate
from ..config import ROOT
from ..db import connect, reading, release, writing
from ..fields import BY_KEY
from ..importer import Refused, clean, file_name, now, preview, preview_name, publish, verify
from ..query import Compiler, Group, Leaf, Spec, say_group
from ..search import reindex
from .archive_api import full_item
from .common import cfg, csv_file, missing

router = APIRouter(prefix="/api/staff")
MAX_UPLOAD = 1_000_000


class Strict(BaseModel):
    model_config = ConfigDict(extra="forbid")


# ---------- data review ----------


def current(db: sqlite3.Connection) -> sqlite3.Row | None:
    """The loaded file. One kept from an earlier version has no preview name to act on, so it counts as not loaded."""
    return db.execute(
        "SELECT * FROM import_batch WHERE json_extract(report_json,'$.preview') IS NOT NULL ORDER BY batch_id DESC LIMIT 1"
    ).fetchone()


def compared(db: sqlite3.Connection, r: dict) -> dict:
    """What the file changes. Once it is live the figures match it, so the comparison saved while publishing is shown."""
    if saved := r.get("published"):
        return saved
    return preview(db, r) if r["ready"] else {"changes": [], "statewide": {}}


def batch_view(db: sqlite3.Connection) -> dict:
    b = current(db)
    out = {
        "release": release(db),
        "history": [
            dict(r) for r in db.execute("SELECT release_no,at,note,changed_rows FROM release_log ORDER BY id DESC")
        ],
        "batch": None,
        "synthetic": True,
    }
    if b:
        r = json.loads(b["report_json"])
        out["batch"] = {
            "preview": r["preview"],
            "source": b["source"],
            "loaded_at": b["loaded_at"],
            "status": b["status"],
            "reviewed": bool(b["reviewed"]),
            "incoming": r["incoming"],
            "valid": r["valid"],
            "ready": r["ready"],
            **{k: r[k] for k in ("repaired", "duplicates", "conflicts", "rejected", "missing")},
            **compared(db, r),
        }
    return out


def stage(request: Request, raw: bytes, source: str) -> dict:
    with writing(cfg(request).db) as db:
        try:
            report = clean(raw, dict(db.execute("SELECT fips,name FROM county").fetchall()))
        except Refused as e:
            raise HTTPException(422, str(e)) from None
        report["preview"] = preview_name(raw, release(db)["revision"])
        db.execute("DELETE FROM import_batch")
        db.execute(
            "INSERT INTO import_batch(loaded_at,source,raw,report_json,status) VALUES(?,?,?,?,'preview')",
            (now(), source, raw, json.dumps(report, ensure_ascii=False)),
        )
        return batch_view(db)


@router.get("/import")
def import_state(request: Request):
    with reading(cfg(request).db) as db:
        return batch_view(db)


@router.post("/import/sample")
def load_sample(request: Request):
    return stage(request, (ROOT / "fixtures" / "incoming-v2.csv").read_bytes(), "Sample update, incoming-v2.csv")


@router.post("/import/upload")
async def upload(request: Request):
    from starlette.concurrency import run_in_threadpool

    if request.headers.get("content-type", "").split(";")[0].strip() != "text/csv":
        raise HTTPException(415, "Choose a CSV file.")
    raw = b""
    async for chunk in request.stream():
        raw += chunk
        if len(raw) > MAX_UPLOAD:
            raise HTTPException(413, "The file is larger than 1 MB.")
    # The name comes in a header, percent-encoded, because an address could end up in a log.
    return await run_in_threadpool(stage, request, raw, file_name(request.headers.get("x-file-name", "")))


def need_batch(db: sqlite3.Connection, shown: str | None = None) -> sqlite3.Row:
    """The one current preview. A window that shows another one may not act on this one."""
    b = current(db)
    if not b:
        raise HTTPException(
            409,
            "Load an update first."
            if shown is None
            else "This preview is gone. Another window discarded it or reset the demo. Load the update again.",
        )
    if shown not in (None, json.loads(b["report_json"])["preview"]):
        raise HTTPException(
            409,
            "This preview is out of date. Another window loaded a different file or published a release. Check the current preview before you go on.",
        )
    return b


@router.get("/import/raw.csv")
def raw_file(request: Request):
    from fastapi.responses import Response

    with reading(cfg(request).db) as db:
        b = current(db)
        raw = b["raw"] if b else (ROOT / "fixtures" / "incoming-v2.csv").read_bytes()
        return Response(
            raw,
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": 'attachment; filename="incoming-update.csv"'},
        )


@router.get("/import/quality.csv")
def quality(request: Request):
    with reading(cfg(request).db) as db:
        r = json.loads(need_batch(db)["report_json"])
        seen = compared(db, r)
        live = seen.get("from") or release(db)["release_no"]
        rows: list[list] = [["row", "result", "reason", "field", "original", "proposed", "synthetic"]]
        for kind in ("repaired", "duplicates", "conflicts", "rejected"):
            for e in r[kind]:
                changes = e.get("changes") or [
                    {"field": "", "from": json.dumps(e["original"], ensure_ascii=False), "to": ""}
                ]
                rows += [
                    [
                        e["row"],
                        {"duplicates": "duplicate removed", "rejected": "quarantined", "conflicts": "conflict"}.get(
                            kind, kind
                        ),
                        e["reason"],
                        c["field"],
                        c["from"],
                        c["to"],
                        "true",
                    ]
                    for c in changes
                ]
        rows += [
            ["", "missing", f"No row for {m['county_name']} {m['year']}", "", "", "", "true"] for m in r["missing"]
        ]
        rows += [
            [
                c["row"],
                "changed",
                f"{c['county']} {c['year']} differs from release {live}",
                f"{k}_residents",
                c["before"][k],
                c["after"][k],
                "true",
            ]
            for c in seen["changes"]
            for k in ("total", "aapi")
            if c["before"][k] != c["after"][k]
        ]
        return csv_file("quality-log.csv", rows)


class Shown(Strict):
    """Every action names the preview its window shows."""

    preview: str = Field(max_length=64)


class Reviewed(Shown):
    reviewed: bool


@router.post("/import/reviewed")
def reviewed(request: Request, body: Reviewed):
    with writing(cfg(request).db) as db:
        b = need_batch(db, body.preview)
        db.execute("UPDATE import_batch SET reviewed=? WHERE batch_id=?", (body.reviewed, b["batch_id"]))
        return batch_view(db)


@router.delete("/import")
def discard(request: Request, body: Shown):
    with writing(cfg(request).db) as db:
        need_batch(db, body.preview)
        db.execute("DELETE FROM import_batch")
        return batch_view(db)


class Confirm(Strict):
    confirm: Literal[True]


class ConfirmShown(Shown, Confirm):
    pass


@router.post("/import/publish")
def publish_import(request: Request, body: ConfirmShown):
    with writing(cfg(request).db) as db:
        b = need_batch(db, body.preview)
        r = json.loads(b["report_json"])
        if b["status"] == "published":  # a second click, or a second window that shows the same file
            return {**batch_view(db), "changed": 0}
        if r["rejected"] and not b["reviewed"]:
            raise HTTPException(409, "Review the quarantined rows before publishing.")
        try:
            done = publish(db, r, b["source"])
        except Refused as e:
            raise HTTPException(409, str(e)) from None
        except Exception:
            logging.getLogger("uvicorn.error").exception("An update could not be published")
            raise HTTPException(
                500,
                "This update could not be calculated, so nothing was published. Readers still see the live release.",
            ) from None
        if done["changed"]:
            r["published"] = done["compared"]
            db.execute(
                "UPDATE import_batch SET status='published',report_json=? WHERE batch_id=?",
                (json.dumps(r, ensure_ascii=False), b["batch_id"]),
            )
        return {**batch_view(db), "changed": done["changed"]}


@router.get("/census")
def census(request: Request):
    """A field-mapping exercise. These invented values never touch the published figures."""
    doc = json.loads((ROOT / "fixtures" / "acs5-schema-demo.json").read_text(encoding="utf-8"))
    head, *rows = doc["response"]
    with reading(cfg(request).db) as db:
        names = dict(db.execute("SELECT fips,name FROM county").fetchall())
    mapped = []
    for r in rows:
        v = dict(zip(head, r, strict=True))
        geoid = v["state"] + v["county"]
        mapped.append(
            {
                "geoid": geoid,
                "name": names.get(geoid),
                "raw": r,
                "total": int(v["B02001_001E"]),
                "asian_alone": int(v["B02001_005E"]),
                "nhpi_alone": int(v["B02001_006E"]),
                "margins": {k: v[k] for k in ("B02001_001M", "B02001_005M", "B02001_006M")},
            }
        )
    keys = {m["geoid"] for m in mapped}
    return {
        "header": head,
        "rows": mapped,
        "distinct": len(keys),
        "matched": len(keys & set(names)),
        "source": doc["intended_source"],
        "period": doc["example_period"],
        "limitations": doc["limitations"],
        "level": "County",
        "owner": "Data analyst (sample role)",
        "synthetic": True,
    }


# ---------- inspectors ----------

ANCESTRIES = "(SELECT group_concat(a.label,', ') FROM person_ancestry j JOIN ancestry a ON a.code=j.ancestry_code WHERE j.person_id=p.person_id)"


class Inspect(Strict):
    spec: Spec
    group: Literal["match", "base"] = "match"
    page: int = Field(1, ge=1, le=100000)
    size: int = Field(25, ge=5, le=100)


def member_rules(
    db: sqlite3.Connection, spec: Spec, group: str, homes: list[int], names: dict[str, str]
) -> dict[int, list[dict]]:
    """What a household question asks of members, in words, with the members who meet it when one is enough."""
    personal = lambda n: any(BY_KEY[x.field].unit == "person" for x in ([n] if isinstance(n, Leaf) else n.leaves()))  # noqa: E731
    parts: list[tuple[str, Group]] = []
    for g in (spec.base, spec.match) if group == "match" else (spec.base,):  # split as in Compiler._shelf
        same = Group(
            all=[n for n in g.all if isinstance(n, Leaf) and personal(n)],
            any=g.any if any(personal(n) for n in g.any) else [],
        )
        parts += [(spec.member, n) for n in (same, *g.all) if isinstance(n, Group) and personal(n)]
        parts += [("none", n if isinstance(n, Group) else Group(all=[n])) for n in g.none if personal(n)]
    c, met = Compiler(spec, db), {h: [[] for _ in parts] for h in homes}
    tests = "".join(f",{c._group(g)}" for _, g in parts)
    for h, member, *answers in db.execute(
        f"""SELECT p.household_id,p.member_no{tests} FROM person p JOIN household h USING(household_id) JOIN household_detail hd USING(household_id) JOIN zone z USING(zone_no)
        JOIN person_finance f USING(person_id) JOIN person_detail d USING(person_id) WHERE p.household_id IN ({",".join("?" * len(homes))}) ORDER BY 1,2""",
        [*c.args, *homes],
    ):
        for found, yes in zip(met[h], answers, strict=True):
            found += [member] if yes else []

    def who(rule: str, found: list[int]) -> str:
        if rule == "any" and found:
            *rest, last = found
            return f"Members {', '.join(map(str, rest))} and {last} meet" if rest else f"Member {last} meets"
        return {
            "any": "A member meets",
            "all": "Every applicable member meets",
            "reference": "The reference person meets",
            "none": "No member meets",
        }[rule]

    return {
        h: [{"label": who(rule, f), "value": say_group(g, names)} for (rule, g), f in zip(parts, found, strict=True)]
        for h, found in met.items()
    }


@router.post("/inspect")
def inspect(request: Request, body: Inspect):
    spec = body.spec
    with reading(cfg(request).db) as db:
        c = Compiler(spec, db)
        people = spec.unit == "people"
        marked = c.marked(["p.person_id" if people else "h.household_id"])
        cond = "b AND k" if body.group == "match" else "b"
        args = c.args
        n, w = db.execute(f"SELECT COUNT(*),COALESCE(SUM(w),0) FROM ({marked}) WHERE {cond}", args).fetchone()
        ids = [
            r[0]
            for r in db.execute(
                f"SELECT g0 FROM ({marked}) WHERE {cond} ORDER BY g0 LIMIT ? OFFSET ?",
                [*args, body.size, (body.page - 1) * body.size],
            )
        ]
        asked = [
            BY_KEY[k] for k in dict.fromkeys(x.field for x in spec.leaves()) if people or BY_KEY[k].unit != "person"
        ]
        extra = "".join(f",{f.sql or ANCESTRIES} AS q{i}" for i, f in enumerate(asked))
        marks = ",".join("?" * len(ids))
        if people:
            rows = db.execute(
                f"""SELECT 'DEMO-P'||printf('%07d',p.person_id) AS id,p.age,h.year,c.name AS county,bp.label AS birthplace,{ANCESTRIES} AS ancestry,
                f.earnings,f.personal_income,h.household_income,p.employment,p.weight,h.household_id{extra} FROM person p JOIN household h USING(household_id) JOIN household_detail hd USING(household_id) JOIN zone z USING(zone_no)
                JOIN county c ON c.fips=z.county_fips JOIN birthplace bp ON bp.code=p.birth JOIN person_finance f USING(person_id) JOIN person_detail d USING(person_id) WHERE p.person_id IN ({marks}) ORDER BY p.person_id""",
                ids,
            )
        else:
            rows = db.execute(
                f"""SELECT 'DEMO-H'||printf('%07d',h.household_id) AS id,h.year,c.name AS county,h.household_size,h.tenure,h.household_income,hd.household_type,h.weight,h.household_id{extra}
                FROM household h JOIN household_detail hd USING(household_id) JOIN zone z USING(zone_no) JOIN county c ON c.fips=z.county_fips WHERE h.household_id IN ({marks}) ORDER BY h.household_id""",
                ids,
            )
        names = dict(db.execute("SELECT fips,name FROM county").fetchall())
        met = {} if people else member_rules(db, spec, body.group, ids, names)
        out = []
        for r in rows:
            d = dict(r)
            d["because"] = [
                {
                    "label": f.label,
                    "value": "Unknown"
                    if (v := d.pop(f"q{i}")) is None
                    else names.get(str(v), str(v))
                    if f.key == "county"
                    else f.label_of(v),
                }
                for i, f in enumerate(asked)
            ] + met.get(d["household_id"], [])
            for k in ("employment", "tenure", "household_type"):
                if k in d:
                    d[k] = (
                        "Not applicable"
                        if k == "employment" and d["age"] < 16
                        else BY_KEY[k].label_of(d[k])
                        if d[k] is not None
                        else "Unknown"
                    )
            out.append(d)
        return {
            "rows": out,
            "profiles": n,
            "weight": w,
            "page": body.page,
            "size": body.size,
            "unit": spec.unit,
            "release": release(db),
            "synthetic": True,
        }


@router.get("/households/{household_id}")
def roster(request: Request, household_id: int):
    with reading(cfg(request).db) as db:
        rows = [
            dict(r)
            for r in db.execute(
                """SELECT 'DEMO-P'||printf('%07d',person_id) AS id,member_no,relationship,age,b.label AS birthplace,l.label AS language,f.earnings,p.weight FROM person p JOIN birthplace b ON b.code=p.birth
            LEFT JOIN language l ON l.code=p.home_language JOIN person_finance f USING(person_id) WHERE household_id=? ORDER BY member_no""",
                (household_id,),
            )
        ]
        if not rows:
            raise missing("household")
        for r in rows:
            r["relationship"] = BY_KEY["relationship_to_reference"].label_of(r["relationship"])
        return {"members": rows, "synthetic": True}


# ---------- archive editor ----------


class Draft(Strict):
    description: str = Field(max_length=2000)
    rights: str = Field(max_length=500)
    subjects: list[Annotated[str, Field(max_length=60)]] = Field(max_length=8)


def tidy(d: Draft) -> dict:
    subjects, seen = [], set()
    for s in (" ".join(x.split()) for x in d.subjects):
        if s and same_name(s) not in seen:
            seen.add(same_name(s))
            subjects.append(s)
    if not d.description.strip() or not d.rights.strip() or not subjects:
        raise HTTPException(422, "Description, rights and at least one subject are required.")
    return {"description": d.description.strip(), "rights": d.rights.strip(), "subjects": subjects}


@router.get("/drafts")
def drafts(request: Request):
    with reading(cfg(request).db) as db:
        return {
            "drafts": [
                {"id": r["item_id"], "saved_at": r["saved_at"], **json.loads(r["payload"])}
                for r in db.execute("SELECT * FROM item_draft ORDER BY saved_at DESC")
            ],
            "release": release(db),
        }


@router.put("/drafts/{item_id}")
def save_draft(request: Request, item_id: str, body: Draft):
    payload, at = tidy(body), now()
    with writing(cfg(request).db) as db:
        full_item(db, item_id)
        db.execute("REPLACE INTO item_draft VALUES(?,?,?)", (item_id, json.dumps(payload, ensure_ascii=False), at))
        return {"id": item_id, "saved_at": at, **payload}


@router.delete("/drafts/{item_id}")
def drop_draft(request: Request, item_id: str):
    with writing(cfg(request).db) as db:
        db.execute("DELETE FROM item_draft WHERE item_id=?", (item_id,))
        return {"id": item_id}


@router.post("/drafts/{item_id}/publish")
def publish_draft(request: Request, item_id: str, body: Confirm):
    with writing(cfg(request).db) as db:
        row = db.execute("SELECT payload FROM item_draft WHERE item_id=?", (item_id,)).fetchone()
        if not row:
            raise HTTPException(409, "Save a draft first.")
        d = json.loads(row[0])
        link_subjects(db, item_id, d["subjects"])
        labels = [
            r[0]
            for r in db.execute(
                "SELECT label FROM item_subject JOIN subject USING(subject_id) WHERE item_id=? ORDER BY label",
                (item_id,),
            )
        ]
        dc = full_item(db, item_id)["dc"] | {"description": d["description"], "rights": d["rights"], "subject": labels}
        db.execute("UPDATE item SET dc_json=? WHERE item_id=?", (json.dumps(dc, ensure_ascii=False), item_id))
        db.execute("DELETE FROM subject WHERE subject_id NOT IN (SELECT subject_id FROM item_subject)")
        db.execute("DELETE FROM item_draft WHERE item_id=?", (item_id,))
        reindex(db)
        db.execute("UPDATE release_info SET archive_revision=archive_revision+1")
        return {**full_item(db, item_id), "release": release(db)}


# ---------- research requests and milestones ----------


@router.get("/workspace")
def workspace(request: Request):
    with reading(cfg(request).db) as db:
        return {
            "consultations": [
                {**json.loads(r["body_json"]), "status": r["status"], "note": r["note"]}
                for r in db.execute("SELECT * FROM consultation")
            ],
            "milestones": [
                dict(r)
                for r in db.execute(
                    "SELECT milestone_id AS id,task,owner,due,deliverable,state FROM milestone ORDER BY milestone_id"
                )
            ],
            "release": release(db),
            "synthetic": True,
        }


class Request_(Strict):
    status: Literal["Open", "In progress", "Answered"]
    note: str = Field(max_length=2000)


@router.put("/consultations/{key}")
def update_consultation(request: Request, key: str, body: Request_):
    with writing(cfg(request).db) as db:
        if not db.execute(
            "UPDATE consultation SET status=?,note=? WHERE consultation_id=?", (body.status, body.note.strip(), key)
        ).rowcount:
            raise missing("research request")
    return workspace(request)


class Milestone(Strict):
    state: Literal["Pending", "In progress", "Ready for review", "Complete"]


@router.put("/milestones/{key}")
def update_milestone(request: Request, key: int, body: Milestone):
    with writing(cfg(request).db) as db:
        if not db.execute("UPDATE milestone SET state=? WHERE milestone_id=?", (body.state, key)).rowcount:
            raise missing("milestone")
    return workspace(request)


# ---------- reset ----------


@router.post("/reset")
def reset(request: Request, body: Confirm):
    """Put every staff-editable table back to its first state. Sign-in is not affected."""
    s = cfg(request)
    db = connect(s.db, write=True)
    try:
        db.execute("ATTACH ? AS seed", (str(s.seed),))
        db.execute("BEGIN IMMEDIATE")
        db.execute("PRAGMA defer_foreign_keys=ON")
        changed = db.execute(
            "SELECT a.county_fips,a.year FROM observation a JOIN seed.observation b USING(county_fips,year) WHERE (a.total_residents,a.aapi_residents)<>(b.total_residents,b.aapi_residents)"
        ).fetchall()
        revision = db.execute("SELECT revision FROM release_info").fetchone()[0]
        for t in reversed(MUTABLE):
            db.execute(f"DELETE FROM main.{t}")
        for t in MUTABLE:
            db.execute(f"INSERT INTO main.{t} SELECT * FROM seed.{t}")
        recalibrate(db, [tuple(r) for r in changed])
        verify(db)
        db.execute("UPDATE release_info SET revision=?", (revision + 1,))
        db.execute("COMMIT")
        return {"reset": True, "release": release(db)}
    except BaseException:
        if db.in_transaction:
            db.execute("ROLLBACK")
        raise
    finally:
        db.close()


@router.get("/profile")
def quick_check(request: Request, page: Annotated[int, Query(ge=1)] = 1):
    """Row counts for the data owner's checklist."""
    with reading(cfg(request).db) as db:
        return {
            "snapshots": [
                dict(r)
                for r in db.execute(
                    "SELECT year,last_person-first_person+1 AS people,last_household-first_household+1 AS households FROM snapshot ORDER BY year"
                )
            ],
            "synthetic": True,
        }
