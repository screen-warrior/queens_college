"""One versioned question, compiled to parameterized SQL.

Callers send documented field keys, operators and values. Identifiers and SQL text only ever
come from the data dictionary, and every value is bound.

SQLite's three-valued logic carries "unknown" through a condition: a comparison with a missing
answer is NULL, so it is neither a match nor a non-match and is reported separately.
"""

from __future__ import annotations

import sqlite3
from collections.abc import Iterable
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator, model_validator

from . import fields as F
from .fields import BY_KEY

SPARSE = 5  # fewer contributing profiles than this is illustrative only
COMPARE = {"eq": "=", "lt": "<", "lte": "<=", "gt": ">", "gte": ">="}
JOINS = {
    "f": "person_finance f ON f.person_id=p.person_id",
    "d": "person_detail d ON d.person_id=p.person_id",
    "hd": "household_detail hd ON hd.household_id=h.household_id",
}
Year = Literal[2014, 2016, 2018, 2020, 2022, 2024]


class QueryError(ValueError):
    """A message that is safe to show to the person building the question."""


class Leaf(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    field: str = Field(max_length=40)
    op: Literal["eq", "in", "between", "lt", "lte", "gt", "gte", "known", "missing"]
    value: int | str | list[int] | list[str] | None = None

    @model_validator(mode="after")
    def _valid(self) -> Leaf:
        f = BY_KEY.get(self.field)
        if f is None:
            raise ValueError(f"There is no field called “{self.field}”.")
        if self.op not in f.ops and not (self.field == "county" and self.op in ("eq", "in")):
            raise ValueError(f"{f.label} can’t use that comparison.")
        v = self.value
        if self.op in ("known", "missing"):
            if v is not None:
                raise ValueError("Known and missing take no value.")
        elif f.kind == "number":
            nums = v if self.op == "between" else [v]
            if (
                not isinstance(nums, list)
                or len(nums) != (2 if self.op == "between" else 1)
                or any(type(n) is not int or abs(n) > 10**9 for n in nums)
            ):
                raise ValueError(
                    f"{f.label} needs {'two whole numbers' if self.op == 'between' else 'one whole number'}."
                )
            if len(nums) == 2 and nums[0] > nums[1]:  # type: ignore[operator]
                raise ValueError(f"{f.label}: the first number must not be larger than the second.")
            if f.key == "age" and any(not 0 <= n <= 110 for n in nums):  # type: ignore[operator]
                raise ValueError("Age must be between 0 and 110.")
        else:
            vals = v if self.op == "in" else [v]
            if not isinstance(vals, list) or not 1 <= len(vals) <= 62:
                raise ValueError(f"Choose at least one option for {f.label}.")
            allowed = {c for c, _ in f.codes}
            if f.key == "county":
                if any(not isinstance(x, str) or len(x) != 5 or not x.startswith("36") for x in vals):
                    raise ValueError("Choose a New York county.")
            elif any(type(x) is not type(next(iter(allowed))) or x not in allowed for x in vals):
                raise ValueError(f"{f.label} doesn’t have that option.")
        return self


class Group(BaseModel):
    """All of these, at least one of these, and none of these."""

    model_config = ConfigDict(extra="forbid", strict=True)
    all: list[Leaf | Group] = Field(default_factory=list, max_length=24)
    any: list[Leaf | Group] = Field(default_factory=list, max_length=24)
    none: list[Leaf | Group] = Field(default_factory=list, max_length=24)

    def leaves(self) -> Iterable[Leaf]:
        for node in (*self.all, *self.any, *self.none):
            if isinstance(node, Leaf):
                yield node
            else:
                yield from node.leaves()

    def depth(self) -> int:
        return 1 + max((n.depth() for n in (*self.all, *self.any, *self.none) if isinstance(n, Group)), default=0)

    @property
    def empty(self) -> bool:
        return not (self.all or self.any or self.none)


class Spec(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    v: Literal[1] = 1
    dataset: Literal["expanded"] = "expanded"
    year: Year = 2024
    unit: Literal["people", "households"] = "people"
    counties: list[str] = Field(default_factory=list, max_length=62)
    base: Group = Field(default_factory=Group)
    match: Group = Field(default_factory=Group)
    row: str | None = "county"
    col: str | None = None
    measure: Literal["distribution", "rate", "count", "median"] = "distribution"
    metric: str | None = None
    member: Literal["any", "all", "reference"] = "any"
    order: Literal["value", "label"] = "value"
    view: Literal["split", "map", "bars", "trend", "table"] = "split"
    layers: list[Literal["organizations", "facilities", "routes", "jobs", "history"]] = Field(
        default_factory=list, max_length=5
    )

    @field_validator("counties")
    @classmethod
    def _counties(cls, v: list[str]) -> list[str]:
        if any(len(c) != 5 or not c.startswith("36") or not c.isdigit() for c in v):
            raise ValueError("Choose New York counties.")
        return sorted(set(v))

    @model_validator(mode="after")
    def _shape(self) -> Spec:
        for dim in (self.row, self.col):
            if dim is None:
                continue
            f = BY_KEY.get(dim)
            if f is None or not F.can_group(f):
                raise ValueError(
                    f"{f.label if f else dim} can’t be used to group results. Use it as a condition instead."
                )
            if self.unit == "households" and f.unit == "person":
                raise ValueError(
                    f"{f.label} describes a person, so it can’t group households. Count people, or choose a household field."
                )
        if self.row and self.row == self.col:
            raise ValueError("Rows and columns need two different fields.")
        if self.measure == "median":
            m = BY_KEY.get(self.metric or "")
            if m is None or not m.is_metric:
                raise ValueError("A median needs a numeric field, such as annual earnings.")
            if self.unit == "households" and m.unit == "person":
                raise ValueError(f"{m.label} belongs to a person. Count people to see its median.")
        elif self.metric is not None:
            raise ValueError("Only a median uses a numeric measure.")
        if self.base.depth() > 4 or self.match.depth() > 4 or len(list(self.leaves())) > 40:
            raise ValueError("This question has too many conditions.")
        return self

    def leaves(self) -> Iterable[Leaf]:
        yield from self.base.leaves()
        yield from self.match.leaves()

    @property
    def fields(self) -> list[F.Field]:
        keys = [leaf.field for leaf in self.leaves()] + [k for k in (self.row, self.col, self.metric) if k]
        return [BY_KEY[k] for k in dict.fromkeys(keys)]

    @property
    def sensitive(self) -> bool:
        return any(f.sensitive for f in self.fields)


def _apart(rules: list[Leaf | Group]) -> list[Group]:
    """What is excluded, one part at a time. Excluding "a or b" is excluding a and excluding b."""
    parts = []
    for n in rules:
        g = n if isinstance(n, Group) else Group(all=[n])
        parts += [Group.model_construct(all=[*g.all, x], any=[], none=g.none) for x in g.any] or [g]
    return parts


class Compiler:
    """Builds SQL for one Spec. The baseline check overrides the source tables and reuses the rest."""

    weights = {"people": "p.weight", "households": "h.weight"}

    def __init__(self, spec: Spec, db: sqlite3.Connection):
        self.s, self.db = spec, db
        self.args: list[int | str] = []
        self.gap = "0"  # how an excluded question that doesn't apply reads, see marked()

    # ----- conditions -----

    def _col(self, f: F.Field) -> str:
        return f.sql

    def _universe(self, f: F.Field) -> str:
        return f.universe

    def _leaf(self, leaf: Leaf) -> str:
        f = BY_KEY[leaf.field]
        if f.kind == "multi":
            codes = leaf.value if isinstance(leaf.value, list) else [leaf.value]
            return f"EXISTS(SELECT 1 FROM person_ancestry a WHERE a.person_id=p.person_id AND a.ancestry_code IN ({self._bind(codes)}))"
        col, uni = self._col(f), self._universe(f)
        inside = f"({uni}) AND " if uni else ""
        if leaf.op == "known":
            return f"({inside}{col} IS NOT NULL)"
        if leaf.op == "missing":
            return f"({inside}{col} IS NULL)"
        if leaf.op == "between":
            lo, hi = leaf.value  # type: ignore[misc]
            return f"({col} BETWEEN {self._bind([lo])} AND {self._bind([hi])})"
        if leaf.op == "in":
            return f"({col} IN ({self._bind(leaf.value)}))"  # type: ignore[arg-type]
        return f"({col}{COMPARE[leaf.op]}{self._bind([leaf.value])})"

    def _bind(self, values: list) -> str:
        self.args += values
        return ",".join("?" * len(values))

    def _node(self, node: Leaf | Group, gap: str = "") -> str:
        """`gap` is how a question that doesn't apply reads: "0" is no, "NULL" is no answer, and "" keeps the column's own."""
        if isinstance(node, Group):
            return self._group(node, gap)
        test, uni = self._leaf(node), self._universe(BY_KEY[node.field])
        return f"(CASE WHEN {uni} THEN {test} ELSE {gap} END)" if gap and uni else test

    def _group(self, g: Group, gap: str = "") -> str:
        parts = [self._node(n, gap) for n in g.all]
        if g.any:
            # Inside an "at least one of" list, a question that doesn't apply is simply not a match.
            parts.append(
                "(" + " OR ".join(self._node(n, gap or ("0" if isinstance(n, Leaf) else "")) for n in g.any) + ")"
            )
        parts += [f"(NOT {self._node(n, self.gap)})" for n in g.none]
        return "(" + " AND ".join(parts) + ")" if parts else "1"

    def _shelf(self, g: Group) -> str:
        """A condition for the counted unit. For households, person conditions become a member test."""
        if self.s.unit == "people" or not any(BY_KEY[x.field].unit == "person" for x in g.leaves()):
            return self._group(g)
        person = lambda n: any(BY_KEY[x.field].unit == "person" for x in ([n] if isinstance(n, Leaf) else n.leaves()))  # noqa: E731
        parts = [self._node(n) for n in g.all if not person(n)]
        # Everything under "all" and "any" must hold for the same member. A nested group is its own member test.
        same = Group(
            all=[n for n in g.all if isinstance(n, Leaf) and person(n)],
            any=g.any if any(person(n) for n in g.any) else [],
        )
        if not same.empty:
            parts.append(self._member(same))
        if g.any and not same.any:
            parts.append(self._group(Group(any=g.any)))
        parts += [self._member(n) for n in g.all if isinstance(n, Group) and person(n)]
        for n in _apart(g.none):  # "none" removes a household when any member matches
            parts.append(f"(NOT {self._member(n, 'any', self.gap) if person(n) else self._group(n, self.gap)})")
        return "(" + " AND ".join(parts) + ")"

    def _member(self, g: Group, rule: str | None = None, gap: str = "") -> str:
        rule = rule or self.s.member
        used = {t for x in g.leaves() for t in BY_KEY[x.field].tables} & {"f", "d"}
        joins = "".join(f" JOIN {JOINS[t]}" for t in sorted(used))
        # Members a question doesn't apply to are left out, and when nobody can be asked there is no answer.
        # What "Start with" excludes is the exception: they stay, as members who don't match.
        asked = [] if gap == "0" else g.all if self.gap == "0" else [*g.all, *g.none]
        needs = [u for x in asked if isinstance(x, Leaf) and (u := self._universe(BY_KEY[x.field]))]
        test = self._group(g, gap)
        where = "p.household_id=h.household_id" + "".join(f" AND COALESCE(({u}),0)" for u in dict.fromkeys(needs))
        if rule == "reference":
            return f"(SELECT {test} FROM person p{joins} WHERE {where} AND p.member_no=1)"
        if rule == "all":
            pick = "CASE WHEN COUNT(*)=0 THEN NULL WHEN MIN(t)=0 THEN 0 WHEN COUNT(t)<COUNT(*) THEN NULL ELSE 1 END"
        else:
            pick = "CASE WHEN COUNT(*)=0 THEN NULL WHEN MAX(t)=1 THEN 1 WHEN COUNT(t)<COUNT(*) THEN NULL ELSE 0 END"
        return f"(SELECT {pick} FROM (SELECT {test} AS t FROM person p{joins} WHERE {where}))"

    def _outside(self, g: Group, inner: bool = False) -> str:
        """True when a rule that must hold, or must not, asks this record a question that doesn't apply to it."""
        tests, people = [], []
        for x in (*g.all, *g.none) if inner else g.all:  # an inner group asks one member all its questions
            if isinstance(x, Leaf) and (u := self._universe(BY_KEY[x.field])):
                own = self.s.unit == "people" or BY_KEY[x.field].unit != "person"
                (tests if own else people).append(u)
        parts = [f"NOT COALESCE(({u}),0)" for u in dict.fromkeys(tests)]
        if people:  # nobody in the household can be asked this
            text = " AND ".join(f"COALESCE(({u}),0)" for u in dict.fromkeys(people))
            joins = "".join(f" JOIN {JOINS[t]}" for t in ("f", "d") if f"{t}." in text)
            parts.append(f"NOT EXISTS(SELECT 1 FROM person p{joins} WHERE p.household_id=h.household_id AND {text})")
        parts += [self._outside(n, True) for n in (*g.all, *_apart(g.none)) if isinstance(n, Group)]
        return "(" + " OR ".join(parts) + ")" if parts else "0"

    # ----- source -----

    def _dim(self, key: str) -> str:
        f = BY_KEY[key]
        col, uni = self._col(f), self._universe(f)
        na = f"WHEN NOT COALESCE(({uni}),0) THEN '~na' " if uni else ""
        return f"CASE {na}WHEN {col} IS NULL THEN '~unknown' ELSE {col} END"

    def _from(self, tables: set[str]) -> str:
        if self.s.unit == "people":
            sql = "FROM person p CROSS JOIN household h ON h.household_id=p.household_id CROSS JOIN zone z ON z.zone_no=h.zone_no"
        else:
            sql = "FROM household h CROSS JOIN zone z ON z.zone_no=h.zone_no"
            tables = tables - {"f", "d"}
        return sql + "".join(f" CROSS JOIN {JOINS[t]}" for t in ("hd", "f", "d") if t in tables)

    def _scope(self) -> str:
        first, last = ("person_id", "p") if self.s.unit == "people" else ("household_id", "h")
        kind = "person" if self.s.unit == "people" else "household"
        lo, hi = self.db.execute(
            f"SELECT first_{kind},last_{kind} FROM snapshot WHERE year=?", (self.s.year,)
        ).fetchone()
        sql = f"WHERE {last}.{first} BETWEEN {self._bind([lo])} AND {self._bind([hi])} AND {last}.weight>0"
        if self.s.counties:
            sql += f" AND z.county_fips IN ({self._bind(self.s.counties)})"
        return sql

    def marked(self, dims: list[str]) -> str:
        """One row per counted unit: group keys, weight, base test, match test, applicability and metric."""
        self.args = []
        weight = self.weights[self.s.unit]
        cols = "".join(f"{self._dim(d) if d in BY_KEY else d} AS g{i}," for i, d in enumerate(dims))
        # "Start with" keeps people an excluded question doesn't apply to: a child is not an employed person.
        # "Count those who" can't count them, because nobody asked them. A missing answer is never a match.
        self.gap = "0"
        base = self._shelf(self.s.base)
        self.gap = "NULL"
        match = self._shelf(self.s.match)
        metric = BY_KEY[self.s.metric] if self.s.metric else None
        value = self._col(metric) if metric else "NULL"
        away = self._outside(self.s.match)
        if metric and (u := self._universe(metric)):
            away = f"NOT COALESCE(({u}),0)"
        tables = {t for f in self.s.fields for t in f.tables}
        return f"SELECT {cols}{weight} AS w,{base} AS b,{match} AS k,{away} AS o,{value} AS v {self._from(tables)} {self._scope()}"

    # ----- results -----

    def cells(self, dims: list[str]) -> list[dict]:
        keys = ",".join(f"g{i}" for i in range(len(dims)))
        lead, by = (keys + ",", f"GROUP BY {keys}") if dims else ("", "")
        if self.s.measure == "median":
            sql = f"""WITH m AS ({self.marked(dims)}), s AS (SELECT {lead}SUM(w) AS scope,SUM(CASE WHEN b THEN w ELSE 0 END) AS base,SUM(CASE WHEN b IS NULL THEN w ELSE 0 END) AS base_unknown,
              SUM(CASE WHEN b AND k AND v IS NOT NULL THEN w ELSE 0 END) AS known,COUNT(CASE WHEN b AND k AND v IS NOT NULL THEN 1 END) AS profiles,
              SUM(CASE WHEN b AND k AND v IS NULL AND NOT o THEN w ELSE 0 END) AS missing,SUM(CASE WHEN b AND k AND v IS NULL AND o THEN w ELSE 0 END) AS inapplicable FROM m {by}),
              x AS (SELECT {lead}v,SUM(w) AS w FROM m WHERE b AND k AND v IS NOT NULL GROUP BY {lead}v),
              c AS (SELECT {lead}v,SUM(w) OVER ({"PARTITION BY " + keys if dims else ""} ORDER BY v) AS run,SUM(w) OVER ({"PARTITION BY " + keys if dims else ""}) AS whole FROM x),
              q AS (SELECT {lead}MIN(v) AS median FROM c WHERE 2*run>=whole {by})
              SELECT s.*,q.median FROM s LEFT JOIN q {"ON " + " AND ".join(f"s.g{i}=q.g{i}" for i in range(len(dims))) if dims else "ON 1"}"""
        else:
            sql = f"""WITH m AS ({self.marked(dims)}) SELECT {lead}COALESCE(SUM(w),0) AS scope,COALESCE(SUM(CASE WHEN b IS NULL THEN w ELSE 0 END),0) AS base_unknown,
              COALESCE(SUM(CASE WHEN b THEN w ELSE 0 END),0) AS base,COALESCE(SUM(CASE WHEN b AND k IS NOT NULL THEN w ELSE 0 END),0) AS known,
              COALESCE(SUM(CASE WHEN b AND k IS NULL AND NOT o THEN w ELSE 0 END),0) AS missing,COALESCE(SUM(CASE WHEN b AND k IS NULL AND o THEN w ELSE 0 END),0) AS inapplicable,
              COALESCE(SUM(CASE WHEN b AND k THEN w ELSE 0 END),0) AS matched,COUNT(CASE WHEN b AND k THEN 1 END) AS profiles,COUNT(CASE WHEN b AND k IS NOT NULL THEN 1 END) AS known_profiles FROM m {by}"""
        return [dict(r) for r in self.db.execute(sql, self.args)]


SUMS = ("scope", "base", "base_unknown", "known", "missing", "inapplicable", "matched", "profiles", "known_profiles")


def finish(spec: Spec, cell: dict, whole: int) -> dict:
    """Turn raw weights into the reported value. Percentages always come from raw weights."""
    if spec.measure == "median":
        value, denominator, basis = cell["median"], None, cell["profiles"]
    else:
        denominator = {"distribution": whole, "rate": cell["known"], "count": None}[spec.measure]
        value = (
            cell["matched"]
            if spec.measure == "count"
            else (100 * cell["matched"] / denominator if denominator else None)
        )
        # No matches among plenty of eligible records is a measured zero, not a thin sample.
        basis = cell["profiles"] if spec.measure != "rate" and cell["profiles"] else cell["known_profiles"]
    out = {**cell, "denominator": denominator, "value": value, "sparse": basis < SPARSE}
    if spec.sensitive and 0 < min(cell["profiles"], basis) < SPARSE:
        out |= {"value": None, "matched": None, "profiles": None, "known_profiles": None, "suppressed": True}
    return out


def order_key(f: F.Field, code: object, names: dict[str, str]):
    if isinstance(code, str) and code.startswith("~"):
        return (2, code)
    if f.key == "county":
        return (0, names.get(str(code), ""))
    if f.kind == "number":
        return (0, code)
    return (0, next((i for i, (c, _) in enumerate(f.codes) if c == code), 999))


def label(f: F.Field, code: object, names: dict[str, str]) -> str:
    if f.key == "county":
        return names.get(str(code), str(code))
    return f.label_of(code)


def run(db: sqlite3.Connection, spec: Spec) -> dict:
    names = dict(db.execute("SELECT fips,name FROM county").fetchall())
    if any(c not in names for c in spec.counties):
        raise QueryError("That county isn’t in New York.")
    c = Compiler(spec, db)
    dims = [d for d in (spec.row, spec.col) if d]
    raw = c.cells(dims)
    if spec.measure == "median":
        total = c.cells([])[0] if dims else raw[0]
        row_raw = c.cells([dims[0]]) if len(dims) == 2 else []
        col_raw = [{**r, "g1": r.pop("g0")} for r in c.cells([dims[1]])] if len(dims) == 2 else []
    else:
        total = {k: sum(r[k] for r in raw) for k in SUMS}
        row_raw, col_raw = (_roll(raw, g) if len(dims) == 2 else [] for g in ("g0", "g1"))
    whole = total.get("matched") or 0

    def dress(r: dict) -> dict:
        out = finish(spec, r, whole)
        for i, d in enumerate(dims):
            if f"g{i}" in r:
                out[f"l{i}"] = label(BY_KEY[d], r[f"g{i}"], names)
        return out

    def by_label(r: dict):
        return tuple(order_key(BY_KEY[d], r[f"g{i}"], names) for i, d in enumerate(dims) if f"g{i}" in r)

    rows = sorted((dress(r) for r in raw), key=by_label)
    if len(dims) == 1 and spec.order == "value" and not (spec.row and BY_KEY[spec.row].kind == "number"):
        rows.sort(key=lambda r: (r["sparse"], r["value"] is None, -(r["value"] or 0)))
    return {
        "rows": rows,
        "rowTotals": sorted((dress(r) for r in row_raw), key=by_label),
        "colTotals": sorted((dress(r) for r in col_raw), key=by_label),
        "total": dress(total) if not dims else {**finish(spec, total, whole)},
        "text": describe(spec, names),
    }


def _roll(raw: list[dict], g: str) -> list[dict]:
    out: dict[object, dict] = {}
    for r in raw:
        slot = out.setdefault(r[g], {g: r[g], **dict.fromkeys(SUMS, 0)})
        for k in SUMS:
            slot[k] += r[k]
    return list(out.values())


def by_zone(db: sqlite3.Connection, spec: Spec) -> list[tuple[str, int]]:
    """Matching weight per synthetic area, for clusters and heat. Areas with no weight are left out."""
    c = Compiler(spec, db)
    sql = f"SELECT z.zone_id,m.n FROM (SELECT g0,SUM(w) AS n FROM ({c.marked(['h.zone_no'])}) WHERE b AND k GROUP BY g0) m JOIN zone z ON z.zone_no=m.g0 ORDER BY z.zone_no"
    return [tuple(r) for r in db.execute(sql, c.args)]


# ---------- plain language ----------


def money(n: int) -> str:
    return f"−${-n:,}" if n < 0 else f"${n:,}"


def amount(f: F.Field, n: int) -> str:
    return {"usd": money(n), "pct": f"{n}%", "year": str(n)}.get(f.fmt, f"{n:,}")


def either(said: list[str]) -> str:
    """Reads "a, b or c". When a value holds an "or" itself, a comma keeps the values apart."""
    *rest, last = said
    return f"{', '.join(rest)}{',' if any(' or ' in s for s in said) else ''} or {last}" if rest else last


def say_leaf(leaf: Leaf, names: dict[str, str], home: bool = False) -> str:
    """`home`: a household is counted, so "in households of 4" is just "of 4"."""
    f = BY_KEY[leaf.field]
    phrase = home and f.home or f.phrase
    if leaf.op in ("known", "missing"):
        return f"with {f.label.lower()} {'recorded' if leaf.op == 'known' else 'unknown'}"
    if f.kind == "number":
        v = leaf.value
        if f.key == "age":
            return {
                "between": lambda: f"ages {v[0]} through {v[1]}" if v[0] != v[1] else f"age {v[0]}",
                "eq": lambda: f"exactly age {v}",
                "gte": lambda: f"ages {v} and over",  # type: ignore[index]
                "gt": lambda: f"over age {v}",
                "lte": lambda: f"ages {v} and under",
                "lt": lambda: f"under age {v}",
            }[leaf.op]()
        year = f.fmt == "year"
        say = {
            "between": lambda: f"{'from ' if year else ''}{amount(f, v[0])} to {amount(f, v[1])}",
            "eq": lambda: f"in {v}" if year else f"exactly {amount(f, v)}",
            "gte": lambda: f"in {v} or later" if year else f"at least {amount(f, v)}",  # type: ignore[index,arg-type]
            "gt": lambda: f"after {v}" if year else f"more than {amount(f, v)}",
            "lte": lambda: f"in {v} or earlier" if year else f"{amount(f, v)} or less",
            "lt": lambda: f"before {v}" if year else f"less than {amount(f, v)}",
        }[leaf.op]()  # type: ignore[arg-type]
        return phrase.replace("{v}", say) if phrase else f"with {f.label.lower()} {say}"
    codes = leaf.value if isinstance(leaf.value, list) else [leaf.value]
    said = [label(f, c, names) for c in codes]
    if f.kind == "flag" and not phrase:
        return f"with “{f.label}” marked {either(said).lower()}"
    lower = f.key in F.SPOKEN_LOWER
    text = either([s[0].lower() + s[1:] if lower else s for s in said])
    return phrase.replace("{v}", text) if phrase else f"with {f.label.lower()}: {text}"


def say_group(g: Group, names: dict[str, str], home: bool = False, bare: bool = False) -> str:
    """`bare`: the words follow "member", so "who are employed" is just "employed"."""

    def say(n: Leaf | Group) -> str:
        if isinstance(n, Group):
            return f"({say_group(n, names, home, bare)})"
        said = say_leaf(n, names, home)
        return said.removeprefix("who are ") if bare else said

    parts = [", ".join(say(n) for n in g.all)] if g.all else []
    if g.any:
        parts.append("either " + " or ".join(say(n) for n in g.any) if len(g.any) > 1 else say(g.any[0]))
    if g.none:
        said = [say(n).removeprefix("who are ") for n in g.none]  # after "not", "who are employed" is just "employed"
        said = [f"those {s}" if s.startswith("who ") else s for s in said]
        but = "but " if parts or said[0].startswith("those ") else ""
        parts.append(f"{but}not {' or '.join(said)}")
    return ", ".join(parts)


MEMBER = {
    "any": "with any member",
    "all": "where every applicable member is",
    "reference": "whose reference person is",
}


def say_shelf(spec: Spec, g: Group, names: dict[str, str]) -> str:
    """A household's own rules come first, then the rules one of its members must meet, then those no member may meet."""
    if spec.unit == "people":
        return say_group(g, names)
    personal = lambda n: any(BY_KEY[x.field].unit == "person" for x in ([n] if isinstance(n, Leaf) else n.leaves()))  # noqa: E731
    theirs = any(map(personal, g.any))  # then the whole "at least one of" list is about one member
    own = Group(
        all=[n for n in g.all if not personal(n)],
        any=[] if theirs else g.any,
        none=[n for n in g.none if not personal(n)],
    )
    same = Group(all=[n for n in g.all if personal(n) and isinstance(n, Leaf)], any=g.any if theirs else [])
    apart = [n for n in g.all if personal(n) and isinstance(n, Group)]  # each may be met by a different member
    parts = [] if own.empty else [say_group(own, names, home=True)]
    for x in (same, *apart):
        if not x.empty:
            said = say_group(x, names, bare=True)
            one = "one " if spec.member != "any" and said.startswith("who ") else ""
            parts.append(f"{MEMBER[spec.member]} {one}{said}")
    if nobody := [say_group(Group(all=[n]), names, bare=True) for n in g.none if personal(n)]:
        parts.append(f"{'but ' if parts else ''}with no member {' or '.join(nobody)}")
    return ", ".join(parts)


def describe(spec: Spec, names: dict[str, str]) -> dict:
    """The title, sentence and formula, all derived from the same question."""
    unit = spec.unit
    base, match = (say_shelf(spec, g, names) for g in (spec.base, spec.match))
    group = f"{unit} {base}" if base else unit
    where = (
        "New York State"
        if not spec.counties
        else " and ".join(names[c] for c in spec.counties)
        if len(spec.counties) < 4
        else f"{len(spec.counties)} selected counties"
    )
    dims = [BY_KEY[d].label.lower() for d in (spec.row, spec.col) if d]
    across = " by " + " and ".join(dims) if dims else ""
    counted = f"{group}, {match}" if match and base else f"{group} {match}".strip()
    weight = "person" if unit == "people" else "household"
    if spec.measure == "median":
        m = BY_KEY[spec.metric or ""]
        title = f"Median {m.label.lower()} for {counted}{across}"
        formula = f"Sort {counted} with a known value by {m.label.lower()}. The median is the first value where the running {weight} weight reaches half the total."
        denom = f"{unit.capitalize()} with a known {m.label.lower()}"
    elif spec.measure == "count":
        title, denom = f"Number of {counted}{across}", ""
        formula = f"Add the {weight} weights of {counted}."
    elif spec.measure == "distribution":
        title, denom = (
            f"Where {counted} {'live' if spec.row == 'county' else 'fall'}{across if spec.row != 'county' or spec.col else ''}",
            f"All matching {unit} in {where}",
        )
        formula = f"100 × matching {unit} in each group ÷ all matching {unit} in {where}."
    else:
        title = f"Share of {group}{f' {match}' if match else ''}{across}"
        denom = (
            f"{group[0].upper() + group[1:]} in each group whose answer is known"
            if match
            else f"{group[0].upper() + group[1:]} in each group"
        )
        formula = f"100 × {unit} {match or 'counted'} ÷ {group} in the same group whose answer is known."
    return {
        "title": title[0].upper() + title[1:],
        "where": where,
        "year": spec.year,
        "formula": formula,
        "denominator": denom,
        "sentence": f"{title[0].upper() + title[1:]} in {where}, {spec.year}.",
        "unit": unit,
    }
