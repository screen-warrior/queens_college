"""Check this engine against the known answers for the supplied v3 fixture.

The baseline database is separate from the expanded one and is opened read-only. Its results are
only ever printed here. They are never shown on the site.
"""

from __future__ import annotations

import sqlite3

from .config import ROOT
from .query import BY_KEY, SUMS, Compiler, Spec, finish

DB = ROOT / "aaari-brief" / "database" / "atlas.sqlite"


class Baseline(Compiler):
    weights = {"people": "p.person_weight"}

    def _col(self, f):
        return "p.county_fips" if f.key == "county" else f"p.{f.key}"

    def _universe(self, f):
        return ""

    def _from(self, tables):
        return "FROM person_facts p"

    def _scope(self):
        sql = f"WHERE p.year={self._bind([self.s.year])} AND p.person_weight>0"
        return sql + (f" AND p.county_fips IN ({self._bind(self.s.counties)})" if self.s.counties else "")


def ask(db: sqlite3.Connection, **kw) -> dict:
    spec = Spec.model_validate(kw)
    raw = Baseline(spec, db).cells([d for d in (spec.row, spec.col) if d])
    total = {k: sum(r[k] for r in raw) for k in SUMS}
    return {
        "rows": {tuple(r[k] for k in ("g0", "g1") if k in r): finish(spec, r, total["matched"]) for r in raw},
        "total": finish(spec, total, total["matched"]),
    }


def results() -> list[tuple[str, object, object]]:
    db = sqlite3.connect(DB.as_uri() + "?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    kr, young = {"field": "birth", "op": "eq", "value": "KR"}, {"field": "age", "op": "between", "value": [20, 25]}
    pay = {"field": "earnings", "op": "gte", "value": 50000}
    where = ask(db, match={"all": [kr, young]})
    local = ask(db, match={"all": [kr, young]}, measure="rate")
    earn = ask(db, base={"all": [kr, young]}, match={"all": [pay]}, measure="rate")
    one = ask(db, match={"all": [kr, {"field": "age", "op": "eq", "value": 23}]})
    cross = ask(db, match={"all": [kr, young]}, col="age")
    q = ("36081",)
    assert BY_KEY["age"]
    return [
        ("Profiles, born in South Korea, ages 20–25", where["total"]["profiles"], 222),
        ("Residents they represent", where["total"]["matched"], 21596),
        ("Queens residents in the group", where["rows"][q]["matched"], 6457),
        ("Queens share of the statewide group", round(where["rows"][q]["value"], 2), 29.90),
        ("Group share of Queens residents", round(local["rows"][q]["value"], 2), 0.27),
        ("Age 23 profiles", one["total"]["profiles"], 34),
        ("Age 23 residents", one["total"]["matched"], 3785),
        ("Known earnings", earn["total"]["known"], 21320),
        ("Earning at least $50,000", earn["total"]["matched"], 11850),
        ("Unknown earnings", earn["total"]["missing"], 276),
        ("Statewide earnings share", round(earn["total"]["value"], 2), 55.58),
        ("Queens earnings share", round(earn["rows"][q]["value"], 2), 44.96),
        ("County by exact age adds up", sum(r["matched"] for r in cross["rows"].values()), 21596),
        ("Age 23 column adds up", sum(r["matched"] for k, r in cross["rows"].items() if k[1] == 23), 3785),
    ]


def check() -> bool:
    print("BASELINE FIXTURE (v3). These results are separate from the site's expanded dataset.")
    if not DB.exists():
        print("The aaari-brief folder isn't here, so the baseline checks were skipped.")
        return True
    rows = results()
    for name, got, want in rows:
        print(f"  {'ok  ' if got == want else 'FAIL'} {name}: {got}" + ("" if got == want else f", expected {want}"))
    return all(g == w for _, g, w in rows)
