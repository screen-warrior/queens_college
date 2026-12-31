"""Build the synthetic people, households, areas and geometry from one fixed seed.

Households are drawn first, with a roster that fits the household type. Every attribute is then
drawn for the whole snapshot at once. Nothing here comes from a survey.
"""

from __future__ import annotations

import csv
import json
import sqlite3
from pathlib import Path

import numpy as np

from . import fields as F
from .calibrate import largest_remainder, smallest, split_groups
from .config import ROOT

SEED = 60102
VERSION = "expanded-1"
Array = np.ndarray

REGIONS = {
    "New York City": "36005 36047 36061 36081 36085",
    "Long Island": "36059 36103",
    "Hudson Valley": "36027 36071 36079 36087 36105 36111 36119",
    "Capital Region": "36001 36021 36039 36083 36091 36093 36113 36115",
    "North Country": "36019 36031 36033 36041 36045 36049 36089",
    "Mohawk Valley": "36035 36043 36057 36065 36077 36095",
    "Central New York": "36011 36023 36053 36067 36075",
    "Southern Tier": "36007 36015 36017 36025 36097 36101 36107 36109",
    "Finger Lakes": "36037 36051 36055 36069 36073 36099 36117 36121 36123",
    "Western New York": "36003 36009 36013 36029 36063",
}
ALIAS = {"36047": "Brooklyn", "36061": "Manhattan", "36085": "Staten Island", "36005": "The Bronx"}

TYPES = ["alone", "couple", "married_children", "single_parent", "multigen", "roommates", "grandparent"]
TYPE_P = [0.19, 0.18, 0.28, 0.08, 0.12, 0.10, 0.05]
# origin code -> birthplace, language, share within the sample AAPI frame
ORIGIN = [
    ("KOR", "KR", "ko", 0.13),
    ("CHN", "CN", "zh", 0.24),
    ("IND", "IN", "hi", 0.17),
    ("JPN", "JP", "ja", 0.06),
    ("FIL", "PH", "tl", 0.11),
    ("VIE", "VN", "vi", 0.07),
    ("BGD", "BD", "bn", 0.08),
    ("PAK", "PK", "ur", 0.06),
    ("NPL", "NP", "ne", 0.04),
    ("SAM", "WS", "sm", 0.02),
    ("HAW", "US", "en", 0.02),
]


def region_of(fips: str) -> str:
    return next(name for name, codes in REGIONS.items() if fips in codes)


# ---------- geometry ----------


def county_features(topology: Path) -> list[dict]:
    """Decode the New York counties from us-atlas TopoJSON into plain GeoJSON."""
    topo = json.loads(topology.read_text(encoding="utf-8"))
    (sx, sy), (tx, ty) = topo["transform"]["scale"], topo["transform"]["translate"]
    arcs = []
    for arc in topo["arcs"]:
        pts = np.cumsum(np.array(arc, dtype=np.int64), axis=0)
        arcs.append([[round(x * sx + tx, 5), round(y * sy + ty, 5)] for x, y in pts.tolist()])

    def ring(refs: list[int]) -> list[list[float]]:
        out: list[list[float]] = []
        for ref in refs:
            pts = arcs[ref] if ref >= 0 else arcs[~ref][::-1]
            out += pts[1:] if out else pts
        return out

    features = []
    for g in topo["objects"]["counties"]["geometries"]:
        fips = str(g["id"]).zfill(5)
        if not fips.startswith("36"):
            continue
        polys = [g["arcs"]] if g["type"] == "Polygon" else g["arcs"]
        features.append(
            {
                "type": "Feature",
                "id": int(fips),
                "properties": {"fips": fips, "name": g["properties"]["name"]},
                "geometry": {"type": "MultiPolygon", "coordinates": [[ring(r) for r in poly] for poly in polys]},
            }
        )
    if len(features) != 62:
        raise ValueError(f"Expected 62 New York counties, found {len(features)}")
    return sorted(features, key=lambda f: f["properties"]["fips"])


def inside(geometry: dict, x: Array, y: Array) -> Array:
    """Even-odd test over every ring, so holes and islands work without special cases."""
    odd = np.zeros(len(x), dtype=bool)
    for poly in geometry["coordinates"]:
        for r in poly:
            pts = np.array(r)
            x1, y1, x2, y2 = pts[:-1, 0], pts[:-1, 1], pts[1:, 0], pts[1:, 1]
            crosses = (y1 > y[:, None]) != (y2 > y[:, None])
            with np.errstate(divide="ignore", invalid="ignore"):
                at = x1 + (y[:, None] - y1) * (x2 - x1) / (y2 - y1)
            odd ^= (np.count_nonzero(crosses & (x[:, None] < at), axis=1) % 2).astype(bool)
    return odd


def scatter(
    rng: np.random.Generator, geometry: dict, n: int, hubs: int = 5, spread: float = 0.09, loose: float = 0.22
) -> Array:
    """Place n points inside a county, most of them around a few invented centers."""
    pts = np.array([p for poly in geometry["coordinates"] for p in poly[0]])
    lo, hi = pts.min(axis=0), pts.max(axis=0)

    def fill(count: int, draw) -> Array:
        kept = np.empty((0, 2))
        for _ in range(400):
            c = draw(max(64, count * 3))
            kept = np.vstack([kept, c[inside(geometry, c[:, 0], c[:, 1])]])
            if len(kept) >= count:
                return kept[:count]
        raise ValueError("Could not place points inside a county")

    anywhere = lambda m: lo + rng.random((m, 2)) * (hi - lo)  # noqa: E731
    centers = fill(hubs, anywhere)
    n_loose = max(1, round(n * loose))
    near = (
        fill(n - n_loose, lambda m: centers[rng.integers(0, hubs, m)] + rng.normal(0, spread, (m, 2)) * (hi - lo))
        if n > n_loose
        else np.empty((0, 2))
    )
    return np.round(np.vstack([near, fill(n_loose, anywhere)]), 5)


# ---------- county controls and areas ----------


def observations(rng: np.random.Generator) -> tuple[list[tuple[str, str]], dict[tuple[str, int], tuple[int, int]]]:
    with (ROOT / "fixtures" / "published-v1.csv").open(newline="", encoding="utf-8") as fh:
        rows = list(csv.DictReader(fh))
    counties = sorted({(r["county_fips"], r["county_name"]) for r in rows})
    seen = {(r["county_fips"], int(r["year"])): (int(r["total_residents"]), int(r["aapi_residents"])) for r in rows}
    if len(counties) != 62 or len(seen) != 186:
        raise ValueError("The county fixture must hold 62 counties and 186 rows")
    for fips, _ in counties:
        rng.uniform()  # not used, but drawn so that the figures after it stay the same
        total, aapi = seen[fips, 2020]
        share = aapi / total
        for year in (2018, 2016, 2014):
            total = round(total * rng.uniform(0.988, 1.001) / 100) * 100
            share *= rng.uniform(0.945, 0.992)
            seen[fips, year] = (total, round(total * share))
    return counties, seen


def build_areas(db: sqlite3.Connection, rng: np.random.Generator, features: list[dict], n_zones: int) -> None:
    counties, obs = observations(rng)
    db.executemany("INSERT INTO county VALUES(?,?,?,?)", [(f, n, ALIAS.get(f, ""), region_of(f)) for f, n in counties])
    db.executemany(
        "INSERT INTO observation(county_fips,year,total_residents,aapi_residents) VALUES(?,?,?,?)",
        [(f, y, *v) for (f, y), v in sorted(obs.items())],
    )
    shape = {f["properties"]["fips"]: f["geometry"] for f in features}
    floor = max(4, n_zones // 250)
    pops = np.array([obs[f, 2024][0] for f, _ in counties])
    sizes = floor + largest_remainder(n_zones - floor * 62, pops)
    zone_no = 0
    for (fips, _), n in zip(counties, sizes.tolist(), strict=True):
        pts = scatter(rng, shape[fips], n)
        other = np.clip(rng.lognormal(3.3, 0.6, n), 2, 200).astype(int)
        aapi = np.clip(other * rng.lognormal(0, 0.8, n), 1, 600).astype(int)
        db.executemany(
            "INSERT INTO zone VALUES(?,?,?,?,?,?,?)",
            [
                (zone_no + i + 1, f"SIM-{fips}-{i + 1:04d}", fips, int(aapi[i]), int(other[i]), *pts[i].tolist())
                for i in range(n)
            ],
        )
        for year in F.YEARS:
            t, a = obs[fips, year]
            cols = (largest_remainder(a, aapi), largest_remainder(t - a, other))
            db.executemany(
                "INSERT INTO zone_year(zone_no,year,n_aapi,n_other) VALUES(?,?,?,?)",
                [(zone_no + i + 1, year, *(int(c[i]) for c in cols)) for i in range(n)],
            )
        zone_no += n


# ---------- people ----------


class Draw:
    """Small helpers so each attribute reads as one line."""

    def __init__(self, rng: np.random.Generator):
        self.rng = rng

    def pick(self, n: int, options: list[tuple[str, float]]) -> Array:
        p = np.array([w for _, w in options], dtype=float)
        return np.array([c for c, _ in options], dtype=object)[self.rng.choice(len(p), n, p=p / p.sum())]

    def chance(self, p: Array | float, n: int) -> Array:
        return self.rng.random(n) < p

    def where(self, values: Array, universe: Array, missing: float = 0.02) -> Array:
        """NULL outside the universe, plus a small share of genuine unknowns inside it."""
        out = np.asarray(values).astype(object)
        out[~universe | (self.rng.random(len(out)) < missing)] = None
        return out


def isin(a: Array, *values: str) -> Array:
    return np.isin(a.astype(str), values)


def household_frame(d: Draw, quota: int, zones: Array, tilt: Array, county_of: Array) -> dict[str, Array]:
    """Choose household types, sizes, areas and frames until the person quota is met exactly."""
    rng, n_zones = d.rng, len(zones)
    m = quota
    kind = rng.choice(len(TYPES), m, p=TYPE_P)
    kids = 1 + rng.choice(3, m, p=[0.42, 0.4, 0.18])
    elders = 1 + rng.integers(0, 2, m)
    kids = np.where(kind == 4, np.minimum(kids, 2), np.where(kind == 6, np.minimum(kids, 2), kids))
    size = np.select(
        [kind == 0, kind == 1, kind == 2, kind == 3, kind == 4, kind == 5, kind == 6],
        [1, 2, 2 + kids, 1 + kids, 2 + kids + elders, 2 + rng.choice(3, m, p=[0.5, 0.3, 0.2]), 1 + kids],
    )
    run = np.cumsum(size)
    keep = int(np.searchsorted(run, quota, side="right"))
    spare = quota - (int(run[keep - 1]) if keep else 0)
    kind, kids, size = (np.r_[a[:keep], np.full(spare, v)] for a, v in ((kind, 0), (kids, 0), (size, 1)))
    n = len(kind)
    if n < 2 * n_zones:
        raise ValueError("Too few households to cover every area")
    # Each area starts with one household from each frame, so weights always have somewhere to go.
    frame = rng.random(n) < 0.34
    frame[:n_zones], frame[n_zones : 2 * n_zones] = True, False
    p_aapi, p_other = zones[:, 0] ** 0.75, zones[:, 1] ** 0.75
    zone = np.where(
        frame, rng.choice(n_zones, n, p=p_aapi / p_aapi.sum()), rng.choice(n_zones, n, p=p_other / p_other.sum())
    )
    zone[:n_zones] = zone[n_zones : 2 * n_zones] = np.arange(n_zones)
    order = np.argsort(zone, kind="stable")
    kind, kids, size, frame, zone = (a[order] for a in (kind, kids, size, frame, zone))
    cum = np.cumsum(tilt, axis=1)[county_of[zone]]
    origin = np.minimum((rng.random(n)[:, None] > cum).sum(axis=1), len(ORIGIN) - 1)
    return {"kind": kind, "kids": kids, "size": size, "frame": frame, "zone": zone, "origin": origin}


def roster(d: Draw, hh: dict[str, Array]) -> dict[str, Array]:
    """Expand households into members with ages that fit their relationships."""
    rng, n = d.rng, len(hh["kind"])
    kind, size, kids = hh["kind"], hh["size"], hh["kids"]
    lo = np.array([18, 20, 26, 22, 28, 18, 54])[kind]
    hi = np.array([92, 89, 55, 54, 55, 33, 86])[kind]
    ref = (lo + rng.random(n) * (hi - lo + 1)).astype(int)
    young = (kind == 0) & (rng.random(n) < 0.22)
    ref = np.where(young, rng.integers(20, 30, n), ref)
    spouse = np.clip(ref + rng.integers(-6, 7, n), np.where(np.isin(kind, [2, 4]), 24, 19), 95)
    h = np.repeat(np.arange(n), size)
    start = np.cumsum(size) - size
    no = np.arange(len(h)) - start[h]
    k = kind[h]
    has_spouse = np.isin(k, [1, 2, 4])
    first_kid = np.where(has_spouse, 2, 1)
    is_kid = np.isin(k, [2, 3, 4, 6]) & (no >= first_kid) & (no < first_kid + kids[h])
    rel = np.full(len(h), "roommate", dtype=object)
    rel[no == 0] = "reference"
    rel[(no == 1) & has_spouse] = "spouse"
    rel[is_kid & (k != 6)] = "child"
    rel[is_kid & (k == 6)] = "grandchild"
    rel[(k == 4) & (no >= first_kid + kids[h])] = "parent"
    top = np.where(k == 6, ref[h] - 38, np.where(has_spouse, np.minimum(ref, spouse)[h], ref[h]) - 19)
    child = (rng.random(len(h)) * (np.clip(top, 0, 27) + 1)).astype(int)
    parent = np.minimum(ref[h] + 19 + rng.integers(0, 18, len(h)), 98)
    mate = np.clip(ref[h] + rng.integers(-7, 8, len(h)), 18, 60)
    age = np.select(
        [rel == "reference", rel == "spouse", is_kid, rel == "parent"], [ref[h], spouse[h], child, parent], mate
    )
    return {"h": h, "no": no, "rel": rel, "age": age.astype(int)}


def snapshot(
    rng: np.random.Generator, year: int, quota: int, zones: Array, tilt: Array, county_of: Array
) -> dict[str, dict[str, Array]]:
    d = Draw(rng)
    hh = household_frame(d, quota, zones, tilt, county_of)
    m = roster(d, hh)
    h, rel, age = m["h"], m["rel"], m["age"]
    n, nh = len(h), len(hh["kind"])

    # Identity and language. Birthplace, ancestry and language are drawn separately on purpose.
    aapi = hh["frame"][h] ^ (isin(rel, "spouse", "roommate") & d.chance(0.06, n))
    origin = hh["origin"][h].copy()
    other_origin = rng.choice(len(ORIGIN), n, p=[o[3] / sum(x[3] for x in ORIGIN) for o in ORIGIN])
    switch = isin(rel, "roommate") | (isin(rel, "spouse") & d.chance(0.2, n))
    origin[switch] = other_origin[switch]
    # Oversample young Korean adults living alone or with roommates, so the featured question always has every exact age.
    # Weights are fitted afterwards, so this adds profiles, not residents.
    solo = (hh["kind"][h] == 0) | (hh["kind"][h] == 5)
    boosted = aapi & solo & (age >= 20) & (age <= 25) & d.chance(0.3, n)
    origin[boosted] = 0
    anc = np.array([o[0] for o in ORIGIN], dtype=object)[origin]
    born = np.array([o[1] for o in ORIGIN], dtype=object)[origin]
    lang = np.array([o[2] for o in ORIGIN], dtype=object)[origin]
    p_abroad = np.select([isin(rel, "parent"), isin(rel, "child", "grandchild")], [0.92, 0.17], 0.66)
    p_abroad = np.where(boosted, 0.85, p_abroad)
    abroad = np.where(aapi, d.chance(p_abroad, n), d.chance(0.19, n))
    birth = np.where(abroad, np.where(aapi, born, "OTHER"), "US").astype(object)
    keeps = np.where(birth != "US", d.chance(0.84, n), d.chance(0.38, n))
    language = np.where(
        aapi, np.where(keeps, lang, "en"), np.where(d.chance(np.where(abroad, 0.7, 0.08), n), "other", "en")
    ).astype(object)
    ancestry = np.where(aapi, anc, "OTHER").astype(object)
    second = np.where(
        d.chance(np.where(isin(rel, "child", "grandchild"), 0.24, 0.1), n) & aapi,
        np.array([o[0] for o in ORIGIN] + ["OTHER"], dtype=object)[rng.integers(0, len(ORIGIN) + 1, n)],
        None,
    )
    second[~aapi & d.chance(0.012, n)] = "CHN"
    second[second == ancestry] = None
    has = lambda *c: isin(ancestry, *c) | isin(second, *c)  # noqa: E731
    asian = has("KOR", "CHN", "IND", "JPN", "FIL", "VIE", "BGD", "PAK", "NPL") & d.chance(0.97, n)
    hawaiian, islander = has("HAW") & d.chance(0.95, n), has("SAM") & d.chance(0.95, n)
    races = np.clip((asian).astype(int) + (hawaiian | islander) + has("OTHER"), 1, 3)

    english = d.pick(n, [("very_well", 0.52), ("well", 0.22), ("not_well", 0.17), ("not_at_all", 0.09)])
    older = (age >= 60) & abroad
    english[older] = d.pick(
        int(older.sum()), [("very_well", 0.22), ("well", 0.24), ("not_well", 0.32), ("not_at_all", 0.22)]
    )
    english[language == "en"] = "only"
    arrival = year - (rng.random(n) * (np.minimum(age, 48) + 1)).astype(int)
    stay = year - arrival
    citizen = np.where(
        birth == "US", "born", np.where(d.chance(np.clip(stay / 26, 0, 0.88), n), "naturalized", "not_citizen")
    ).astype(object)

    # School and work
    p_school = np.select([age < 3, age < 5, age < 18, age < 23, age < 30], [0, 0.55, 0.985, 0.55, 0.16], 0.025)
    enrolled = d.chance(p_school, n)
    school = np.where(enrolled, np.where(d.chance(0.8, n), "public", "private"), "not_enrolled").astype(object)
    e = rng.random(n)
    lift = np.where(aapi, 0.08, 0)
    edu = np.select(
        [e < 0.32 - lift, e < 0.58 - lift, e < 0.84 - lift / 2], ["secondary", "some_college", "bachelor"], "graduate"
    ).astype(object)
    edu[(edu == "graduate") & (age < 24)] = "bachelor"
    edu[isin(edu, "bachelor") & (age < 21)] = "some_college"
    grade = np.select(
        [age < 5, age < 14, age < 18, isin(edu, "bachelor", "graduate")],
        ["preschool", "k8", "high", "graduate"],
        "undergraduate",
    ).astype(object)
    degree1 = d.pick(
        n, [(c, w) for (c, _), w in zip(F.DEGREE, (0.2, 0.16, 0.13, 0.13, 0.13, 0.12, 0.08, 0.05), strict=True)]
    )
    degree2 = np.where(d.chance(0.12, n), d.pick(n, [(c, 1) for c, _ in F.DEGREE]), "none").astype(object)
    p_work = np.select([age < 16, age < 20, age < 25, age < 62, age < 70], [0, 0.3, 0.68, 0.82, 0.42], 0.1)
    u = rng.random(n)
    work = np.where(u < p_work, "employed", np.where(u < p_work + 0.05, "unemployed", "outside")).astype(object)
    adult, worker = age >= 16, (age >= 16) & (work == "employed")
    degreed = (age >= 18) & isin(edu, "bachelor", "graduate")
    industry = d.pick(
        n,
        [
            (c, w)
            for (c, _), w in zip(F.INDUSTRY, (0.18, 0.11, 0.12, 0.11, 0.1, 0.1, 0.07, 0.07, 0.07, 0.07), strict=True)
        ],
    )
    occ_hi = d.pick(
        n,
        [
            ("management", 0.25),
            ("technical", 0.24),
            ("care", 0.18),
            ("teaching", 0.15),
            ("sales", 0.08),
            ("office", 0.1),
        ],
    )
    occ_lo = d.pick(
        n,
        [
            ("food", 0.19),
            ("sales", 0.17),
            ("office", 0.17),
            ("construction", 0.14),
            ("transport", 0.14),
            ("personal", 0.12),
            ("care", 0.07),
        ],
    )
    occupation = np.where(degreed, occ_hi, occ_lo).astype(object)
    klass = d.pick(n, [("private", 0.74), ("public", 0.14), ("self", 0.11), ("family", 0.01)])
    hours = (
        np.clip(np.where(d.chance(np.where(enrolled, 0.7, 0.16), n), rng.normal(20, 6, n), rng.normal(41, 6, n)), 1, 80)
        .round()
        .astype(int)
    )
    weeks = np.where(d.chance(0.76, n), 52, rng.integers(4, 52, n))
    mode = d.pick(
        n, [("drove", 0.46), ("transit", 0.3), ("walked", 0.06), ("bicycle", 0.02), ("home", 0.13), ("other", 0.03)]
    )
    minutes = np.clip(rng.gamma(3.0, 11, n), 1, 150).round().astype(int)

    # Money. Earnings are always wages plus self-employment income.
    pay = np.select(
        [isin(edu, "graduate"), isin(edu, "bachelor"), isin(edu, "some_college")], [104000, 78000, 49000], 39000
    ) * np.where(
        isin(industry, "technology", "finance"), 1.22, np.where(isin(industry, "hospitality", "retail"), 0.8, 1.0)
    )
    pay = (
        pay
        * np.clip(0.62 + (age - 18) * 0.02, 0.62, 1.12)
        * (hours * weeks / 2080) ** 0.9
        * rng.lognormal(0, 0.38, n)
        * (1 + (year - 2014) * 0.022)
    )
    pay = np.where(d.chance(0.16, n), np.round(pay / 10000) * 10000, np.round(pay / 100) * 100).astype(int)
    selfe = klass == "self"
    side = np.where(selfe, pay, np.where(d.chance(0.04, n), rng.integers(5, 120, n) * 100, 0))
    side = np.where(selfe & d.chance(0.05, n), -rng.integers(5, 80, n) * 100, side)
    wages = np.where(selfe | (klass == "family"), 0, pay)
    wages, side = np.where(worker, wages, 0), np.where(worker, side, 0)
    earnings = wages + side
    extra = (
        np.where(
            age >= 65, rng.integers(60, 420, n) * 100, np.where(d.chance(0.22, n), rng.integers(2, 150, n) * 100, 0)
        )
        * adult
    )
    income = earnings + extra
    no_earn, no_inc = adult & d.chance(0.04, n), adult & d.chance(0.025, n)
    no_inc |= no_earn & d.chance(0.6, n)
    hh_inc = np.bincount(h, weights=income, minlength=nh).astype(int)
    hh_unknown = np.bincount(h, weights=no_inc, minlength=nh) > 0
    line = 15000 + 5400 * (hh["size"] - 1)
    poverty = np.clip(hh_inc * 100 // line, 0, 501)[h]

    # Health and support
    poor = poverty < 200
    private = np.where(age >= 65, d.chance(0.48, n), np.where(poor, d.chance(0.34, n), d.chance(0.8, n)))
    public = np.where(age >= 65, d.chance(0.95, n), np.where(poor, d.chance(0.52, n), d.chance(0.1, n)))
    employer = private & d.chance(0.82, n)
    old = np.clip((age - 45) / 100, 0, 0.5)
    hear, see, move, alone = (
        d.chance(base + old * slope, n) for base, slope in ((0.008, 0.5), (0.012, 0.22), (0.012, 0.75), (0.014, 0.55))
    )
    move, alone = move & (age >= 5), alone & (age >= 15)
    any_diff = hear | see | move | alone
    grand = np.isin(hh["kind"], [4, 6])[h] & isin(rel, "parent") | (hh["kind"][h] == 6) & (rel == "reference")
    responsible = np.where(hh["kind"][h] == 6, d.chance(0.8, n), d.chance(0.25, n))
    with_partner = np.isin(hh["kind"], [1, 2, 4])[h] & isin(rel, "reference", "spouse")
    single = np.where(age < 30, "never", d.pick(n, [("never", 0.45), ("divorced", 0.4), ("widowed", 0.15)])).astype(
        object
    )
    marital = np.where(
        with_partner & d.chance(0.86, n),
        "married",
        np.where(isin(rel, "parent"), d.pick(n, [("married", 0.5), ("widowed", 0.35), ("divorced", 0.15)]), single),
    ).astype(object)
    prior = d.pick(n, [("same", 0.87), ("within_us", 0.11), ("abroad", 0.02)])
    recent = (birth != "US") & (stay == 0)
    prior[recent], prior[(birth != "US") & (stay == 1) & (prior == "same")] = "abroad", "within_us"
    from_us = d.pick(n, [("ny", 0.66), ("nj", 0.12), ("ca", 0.06), ("other_us", 0.16)])
    from_abroad = np.where(aapi & d.chance(0.8, n), "asia", "other_abroad").astype(object)

    # Household attributes, held once per household
    own = d.chance(
        np.clip(0.18 + hh_inc / 330000 + np.isin(hh["kind"], [2, 4]) * 0.08 - (hh["kind"] == 5) * 0.3, 0.04, 0.82), nh
    )
    tenure = np.where(own, "own", "rent").astype(object)
    pricey = np.isin(
        county_of[hh["zone"]],
        [i for i, f in enumerate(COUNTY_ORDER) if region_of(f) in ("New York City", "Long Island", "Hudson Valley")],
    )
    rent = (
        np.clip((900 + hh["size"] * 190 + pricey * 750 + hh_inc * 0.0042) * rng.lognormal(0, 0.22, nh), 300, 7800) / 10
    ).round().astype(int) * 10
    value = (
        np.clip((210000 + pricey * 330000 + hh_inc * 1.3) * rng.lognormal(0, 0.32, nh), 60000, 1990000) / 1000
    ).round().astype(int) * 1000
    cost = (np.clip(value * 0.0052 * np.where(d.chance(0.3, nh), 0.38, 1) + 260, 250, 9900) / 10).round().astype(
        int
    ) * 10
    ratio = lambda monthly: np.clip(monthly * 1200 // np.maximum(hh_inc, 1), 0, 101)  # noqa: E731
    known_ratio = ~hh_unknown & (hh_inc > 0)
    beds = np.clip(np.round(hh["size"] * 0.62 + rng.normal(0.6, 0.7, nh)), 0, 7).astype(int)
    rooms = np.clip(beds + 2 + rng.integers(0, 3, nh), 1, 12)
    building = np.where(
        own & ~pricey,
        d.pick(nh, [("single", 0.86), ("small", 0.09), ("medium", 0.03), ("large", 0.02)]),
        d.pick(nh, [("single", 0.2), ("small", 0.27), ("medium", 0.22), ("large", 0.31)]),
    ).astype(object)
    has_old = np.bincount(h, weights=age >= 65, minlength=nh) > 0
    all_old = np.bincount(h, weights=age < 65, minlength=nh) == 0
    kidsy = np.bincount(h, weights=age < 18, minlength=nh) > 0
    offline = d.chance(np.clip(0.03 + all_old * 0.17 + (hh_inc < 30000) * 0.1, 0, 1), nh)
    net = np.where(offline, "none", np.where(d.chance(0.04, nh), "no_subscription", "subscription")).astype(object)
    fixed = (net == "subscription") & d.chance(np.where(hh_inc < 45000, 0.72, 0.91), nh)
    cell = (net == "subscription") & (~fixed | d.chance(0.78, nh))
    fluent = (age >= 14) & ((english == "only") | (english == "very_well"))
    limited = np.bincount(h, weights=fluent, minlength=nh) == 0
    ref_lang = language[m["no"] == 0]
    hh_lang = np.select(
        [
            isin(ref_lang, "en"),
            isin(ref_lang, "ko", "zh", "ja", "tl", "vi", "sm"),
            isin(ref_lang, "hi", "bn", "ur", "ne"),
        ],
        ["english", "asian_pacific", "indo_european"],
        "other",
    ).astype(object)
    everyone, homes = np.ones(n, bool), np.ones(nh, bool)
    flag = lambda a, uni=everyone, miss=0.02: d.where(a.astype(int), uni, miss)  # noqa: E731
    hflag = lambda a, miss=0.02: d.where(a.astype(int), homes, miss)  # noqa: E731

    adult_e = d.where(earnings, adult & ~no_earn, 0)
    dis = {
        k: flag(v, u)
        for k, v, u in (
            ("hearing", hear, everyone),
            ("vision", see, everyone),
            ("mobility", move, age >= 5),
            ("alone", alone, age >= 15),
        )
    }
    work_d, edu_d = d.where(work, adult), d.where(edu, age >= 18)
    # Later universes depend on the recorded answer, so an unknown job has no industry.
    worker_d, degreed_d = work_d == "employed", isin(edu_d, "bachelor", "graduate")
    mode_d, school_d, prior_d = d.where(mode, worker_d), d.where(school, age >= 3), d.where(prior, age >= 1)
    grand_d = flag(grand, age >= 30, 0.01)
    return {
        "household": {
            "zone_no": hh["zone"] + 1,
            "household_size": hh["size"],
            "tenure": tenure,
            "household_income": d.where(hh_inc, ~hh_unknown, 0),
            "factor": rng.integers(60, 141, nh),
        },
        "household_detail": {
            "household_type": np.array(TYPES, dtype=object)[hh["kind"]],
            "multigenerational": np.isin(hh["kind"], [4, 6]).astype(int),
            "presence_under_18": kidsy.astype(int),
            "presence_65_plus": has_old.astype(int),
            "limited_english_household": hflag(limited, 0.015),
            "household_language": d.where(hh_lang, homes),
            "monthly_gross_rent": d.where(rent, ~own),
            "rent_share_pct": d.where(ratio(rent), ~own & known_ratio, 0.01),
            "monthly_owner_costs": d.where(cost, own),
            "owner_cost_share_pct": d.where(ratio(cost), own & known_ratio, 0.01),
            "home_value": d.where(value, own),
            "room_count": d.where(rooms, homes, 0.01),
            "bedroom_count": d.where(beds, homes, 0.01),
            "structure_size": d.where(building, homes),
            "vehicle_count": d.where(np.minimum(rng.poisson(np.where(pricey, 0.75, 1.7)), 6), homes),
            "home_internet": d.where(net, homes, 0.03),
            "fixed_broadband": hflag(fixed, 0.035),
            "mobile_data_plan": hflag(cell, 0.035),
            "desktop_or_laptop": hflag(d.chance(np.where(hh_inc < 40000, 0.68, 0.92), nh)),
            "smartphone": hflag(d.chance(np.where(all_old, 0.74, 0.96), nh)),
            "tablet": hflag(d.chance(0.56, nh)),
            "snap_receipt": hflag((hh_inc < line * 1.6) & d.chance(0.55, nh)),
        },
        "person": {
            "h": h,
            "member_no": m["no"] + 1,
            "relationship": rel,
            "age": age,
            "aapi": aapi.astype(int),
            "birth": birth,
            "home_language": d.where(language, everyone, 0.01),
            "education": edu_d,
            "employment": work_d,
            "spare": rng.integers(60, 141, n),  # not used, but drawn so that the answers after it stay the same
        },
        "person_finance": {
            "earnings": adult_e,
            "personal_income": d.where(income, adult & ~no_inc, 0),
            "annual_wages": d.where(wages, adult & ~no_earn, 0),
            "self_employment_income": d.where(side, adult & ~no_earn, 0),
            "poverty_ratio_pct": d.where(poverty, ~hh_unknown[h], 0.005),
        },
        "person_detail": {
            "sex_as_collected": d.where(np.where(d.chance(0.51, n), "female", "male"), everyone, 0.01),
            "marital_status": d.where(marital, age >= 15),
            "citizenship_category": d.where(citizen, everyone),
            "arrival_year": d.where(arrival, birth != "US", 0.03),
            "prior_residence_status": prior_d,
            "prior_state_or_country": d.where(
                np.where(prior == "abroad", from_abroad, from_us), isin(prior_d, "within_us", "abroad")
            ),
            "english_proficiency": d.where(english, age >= 5),
            "school_enrollment": school_d,
            "grade_enrolled": d.where(grade, isin(school_d, "public", "private")),
            "degree_field_1": d.where(degree1, degreed_d),
            "degree_field_2": d.where(degree2, degreed_d),
            "occupation": d.where(occupation, worker_d),
            "industry": d.where(industry, worker_d),
            "class_of_worker": d.where(klass, worker_d),
            "hours_week": d.where(hours, worker_d),
            "weeks_year": d.where(weeks, worker_d),
            "commute_mode": mode_d,
            "commute_minutes": d.where(minutes, worker_d & (mode_d != "home")),
            "insured": flag(private | public),
            "private_coverage": flag(private),
            "public_coverage": flag(public),
            "employer_coverage": flag(employer),
            "disability_indicator": flag(any_diff),
            "hearing_difficulty": dis["hearing"],
            "vision_difficulty": dis["vision"],
            "mobility_difficulty": dis["mobility"],
            "independent_living_difficulty": dis["alone"],
            "grandparent_household": grand_d,
            "grandparent_responsibility": flag(responsible, grand_d == 1),
            "asian_identity_flag": flag(asian),
            "native_hawaiian_flag": flag(hawaiian),
            "other_pacific_islander_flag": flag(islander),
            "major_race_group_count": d.where(races, everyone, 0.01),
        },
        "ancestry": {"first": ancestry, "second": second},
    }


COUNTY_ORDER: list[str] = []


def build_people(db: sqlite3.Connection, rng: np.random.Generator, persons: int, log=print) -> None:
    for table, codes in (
        ("birthplace", F.BIRTHPLACE),
        ("ancestry", F.ANCESTRY),
        ("language", F.LANGUAGE),
        ("education", F.EDUCATION),
        ("employment", F.EMPLOYMENT),
    ):
        db.executemany(f"INSERT INTO {table} VALUES(?,?)", codes)
    zone_rows = db.execute("SELECT aapi_weight,other_weight,county_fips FROM zone ORDER BY zone_no").fetchall()
    COUNTY_ORDER[:] = [r[0] for r in db.execute("SELECT fips FROM county ORDER BY fips")]
    county_of = np.array([COUNTY_ORDER.index(r[2]) for r in zone_rows])
    base = np.array([o[3] for o in ORIGIN])
    tilt = rng.dirichlet(base / base.sum() * 26, 62)
    counts = {(z, y): (a, o) for z, y, a, o in db.execute("SELECT zone_no,year,n_aapi,n_other FROM zone_year")}
    hid = pid = 0
    quotas = largest_remainder(persons, np.ones(len(F.YEARS), dtype=int)).tolist()
    for year, quota in zip(F.YEARS, quotas, strict=True):
        ctl = np.array([counts[z + 1, year] for z in range(len(zone_rows))])
        weights = ctl.astype(float) + 1
        s = snapshot(rng, year, quota, weights, tilt, county_of)
        hh, pp = s["household"], s["person"]
        n, nh = len(pp["h"]), len(hh["zone_no"])
        zone_ix = hh["zone_no"] - 1
        del pp["spare"]
        pw = split_groups(zone_ix[pp["h"]] * 2 + pp["aapi"], ctl[:, [1, 0]].ravel(), hh["factor"][pp["h"]])
        hw = smallest(pp["h"], pw, nh)
        hids, pids = np.arange(hid + 1, hid + nh + 1), np.arange(pid + 1, pid + n + 1)
        db.execute("INSERT INTO snapshot VALUES(?,?,?,?,?)", (year, hid + 1, hid + nh, pid + 1, pid + n))
        load(db, "household", {"household_id": hids, "year": np.full(nh, year), **hh, "weight": hw})
        load(db, "household_detail", {"household_id": hids, **s["household_detail"]})
        link = {"person_id": pids, "household_id": hids[pp.pop("h")]}
        load(db, "person", {**link, **pp, "weight": pw})
        load(db, "person_finance", {"person_id": pids, **s["person_finance"]})
        load(db, "person_detail", {"person_id": pids, **s["person_detail"]})
        extra = s["ancestry"]["second"] != None  # noqa: E711
        load(
            db,
            "person_ancestry",
            {
                "person_id": np.r_[pids, pids[extra]],
                "ancestry_code": np.r_[s["ancestry"]["first"], s["ancestry"]["second"][extra]],
            },
        )
        hid, pid = hid + nh, pid + n
        homes = np.bincount(zone_ix, weights=hw, minlength=len(zone_rows)).astype(int)
        db.executemany(
            "UPDATE zone_year SET n_households=? WHERE zone_no=? AND year=?",
            [(h, z, year) for z, h in enumerate(homes.tolist(), 1)],
        )
        log(f"  {year}: {n:,} people in {nh:,} households")
    db.execute(
        "UPDATE observation SET total_households=(SELECT SUM(n_households) FROM zone_year y JOIN zone z USING(zone_no) WHERE z.county_fips=observation.county_fips AND y.year=observation.year)"
    )


def load(db: sqlite3.Connection, table: str, columns: dict[str, Array]) -> None:
    marks = ",".join("?" * len(columns))
    db.executemany(
        f"INSERT INTO {table}({','.join(columns)}) VALUES({marks})",
        zip(*(c.tolist() for c in columns.values()), strict=True),
    )
