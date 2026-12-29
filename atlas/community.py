"""Fictional organizations, facilities, routes and aggregate job flows for the map overlays."""

from __future__ import annotations

import sqlite3
from itertools import product

import numpy as np

from .generate import scatter

SERVICES = [
    ("legal", "Legal help"),
    ("esl", "English classes"),
    ("health", "Health navigation"),
    ("housing", "Housing advice"),
    ("senior", "Older adult programs"),
    ("youth", "Youth programs"),
    ("jobs", "Job support"),
    ("interpreting", "Interpreting"),
    ("food", "Food support"),
    ("tax", "Tax help"),
    ("mental", "Counseling"),
    ("research", "Community research"),
    ("arts", "Arts and culture"),
    ("digital", "Computer skills"),
]
FIRST = [
    "Harborlight",
    "Fernhill",
    "Paper Crane",
    "Riverbend",
    "Lantern Row",
    "Millstone",
    "Quiet Bridge",
    "Applegate",
    "Open Window",
    "Cedar Loop",
    "Northfield",
    "Blue Kettle",
    "Longtable",
    "Second Bell",
    "Stonepath",
    "Copper Leaf",
    "Greenstair",
    "Tidewell",
    "Common Thread",
    "Maple Turn",
    "Sparrow Lane",
    "Two Rivers",
    "Early Bus",
    "Wintergarden",
    "Halfmoon",
]
SECOND = [
    "Community Table",
    "Neighbors Network",
    "Learning Room",
    "Family Center",
    "Language Exchange",
    "Mutual Aid Circle",
    "Welcome Desk",
    "Story Project",
    "Youth Workshop",
    "Elders’ House",
    "Work Center",
    "Health Partners",
    "Tenants’ Room",
    "Reading Club",
    "Resource Hub",
    "Arts Collective",
    "Research Lab",
    "Civic Forum",
    "Kitchen Project",
    "Digital Desk",
]
LANGS = ["ko", "zh", "hi", "ja", "tl", "vi", "bn", "ur", "ne", "sm"]
HOURS = ["Mon–Fri 9:00–17:00", "Mon–Thu 12:00–20:00", "Tue–Sat 10:00–18:00", "Sat 9:00–14:00", "By appointment"]


def build_community(db: sqlite3.Connection, rng: np.random.Generator, features: list[dict], n_orgs: int = 500) -> None:
    shape = {f["properties"]["fips"]: f["geometry"] for f in features}
    names = dict(db.execute("SELECT fips,name FROM county"))
    fips = sorted(names)
    pop = np.array(
        [
            db.execute("SELECT aapi_residents FROM observation WHERE county_fips=? AND year=2024", (f,)).fetchone()[0]
            for f in fips
        ],
        float,
    )
    p = pop**0.55 / (pop**0.55).sum()

    def spot(f: str) -> list[float]:
        return scatter(rng, shape[f], 1, hubs=1, loose=1)[0].tolist()

    db.executemany("INSERT INTO service VALUES(?,?)", SERVICES)
    titles = [f"{a} {b}" for a, b in product(FIRST, SECOND)]
    order = rng.permutation(len(titles))[:n_orgs]
    site_no = offer_no = 0
    for i, t in enumerate(order.tolist(), 1):
        org = f"ORG-{i:03d}"
        home = fips[rng.choice(62, p=p)] if i > 62 else fips[i - 1]
        picks = rng.choice(len(SERVICES), int(rng.integers(2, 5)), replace=False).tolist()
        words = ", ".join(SERVICES[k][1].lower() for k in picks[:-1]) + " and " + SERVICES[picks[-1]][1].lower()
        words = words.replace("english", "English")
        db.execute(
            "INSERT INTO organization VALUES(?,?,?,?,1)",
            (
                org,
                titles[t],
                f"A fictional community organization based in {names[home]} County. It lists {words}.",
                "Synthetic directory, demo release 1",
            ),
        )
        for s in range(1 + int(rng.random() < 0.38) + int(rng.random() < 0.12)):
            site_no += 1
            at = home if s == 0 or rng.random() < 0.6 else fips[rng.choice(62, p=p)]
            site = f"SITE-{site_no:04d}"
            u = rng.random()
            checked = None if u < 0.08 else f"2026-{int(rng.integers(1, 13)):02d}-{int(rng.integers(1, 28)):02d}"
            db.execute(
                "INSERT INTO site VALUES(?,?,?,?,?,?,?,?,?)",
                (
                    site,
                    org,
                    at,
                    "Main site" if s == 0 else f"{names[at]} site",
                    *spot(at),
                    ("yes", "no", "unknown")[rng.choice(3, p=[0.62, 0.2, 0.18])],
                    checked,
                    "listed" if checked else "not checked",
                ),
            )
            for k in picks if s == 0 else picks[: max(1, len(picks) - 1)]:
                offer_no += 1
                known = rng.random() > 0.17
                hours = HOURS[rng.integers(0, len(HOURS))] if rng.random() > 0.1 else None
                db.execute(
                    "INSERT INTO offering VALUES(?,?,?,?,?)", (offer_no, site, SERVICES[k][0], hours, int(known))
                )
                if known:
                    spoken = ["en", *rng.choice(LANGS, int(rng.integers(0, 4)), replace=False).tolist()]
                    db.executemany("INSERT INTO offering_language VALUES(?,?)", [(offer_no, c) for c in spoken])

    n = 0
    programs = {
        "school": ["Dual-language classes", "After-school program", "Adult evening classes"],
        "clinic": ["Primary care", "Dental care", "Vaccination"],
        "library": ["Reading room", "Homework help", "Local history desk"],
    }
    for kind, count in (("school", 220), ("clinic", 150), ("library", 130)):
        for _ in range(count):
            n += 1
            f = fips[rng.choice(62, p=p)] if n > 62 else fips[n - 1]
            prog = programs[kind][rng.integers(0, 3)]
            lang = LANGS[rng.integers(0, len(LANGS))] if rng.random() < 0.55 else None
            db.execute(
                "INSERT INTO facility VALUES(?,?,?,?,?,?,?,?,?,?,?,1)",
                (
                    f"FAC-{n:03d}",
                    kind,
                    f"Sample {names[f]} {kind} {n}",
                    f,
                    *spot(f),
                    prog,
                    lang,
                    ("yes", "no", "unknown")[rng.choice(3, p=[0.7, 0.15, 0.15])],
                    "2026",
                    "Synthetic facility list, demo release 1",
                ),
            )

    center = {f: np.mean([pt for poly in shape[f]["coordinates"] for pt in poly[0]], axis=0) for f in fips}
    dist = np.array([[np.hypot(*(center[a] - center[b])) for b in fips] for a in fips])
    lines = [
        ("Harbor Loop", "Ferry", ["36085", "36061", "36047", "36081"]),
        ("Sound Line", "Rail", ["36061", "36081", "36059", "36103"]),
        ("Valley Line", "Rail", ["36061", "36119", "36079", "36027", "36021", "36001"]),
        ("Canal Coach", "Bus", ["36001", "36093", "36057", "36035", "36043", "36065", "36053", "36067"]),
        ("Lakes Coach", "Bus", ["36067", "36011", "36099", "36069", "36055", "36037", "36029", "36063"]),
        ("Tier Coach", "Bus", ["36007", "36107", "36015", "36101", "36003", "36009", "36013"]),
        ("Mountain Coach", "Bus", ["36001", "36091", "36113", "36031", "36019"]),
        ("Border Coach", "Bus", ["36019", "36033", "36089", "36045", "36075"]),
    ]
    for i, (name, mode, through) in enumerate(lines, 1):
        db.execute("INSERT INTO route VALUES(?,?,?,?,1)", (f"RT-{i:02d}", f"Sample {name}", mode, "2026"))
        for pos, f in enumerate(through, 1):
            db.execute("INSERT INTO stop VALUES(?,?,?,?,?,?)", (f"RT-{i:02d}", pos, f"{names[f]} stop", f, *spot(f)))
    total = np.array(
        [
            db.execute("SELECT total_residents FROM observation WHERE county_fips=? AND year=2024", (f,)).fetchone()[0]
            for f in fips
        ],
        float,
    )
    for i, f in enumerate(fips):
        pull = total**0.8 * np.exp(-dist[i] * 2.6)
        pull[i] = 0
        for j in np.argsort(-pull)[:5].tolist():
            for year in (2020, 2022, 2024):
                jobs = int(total[i] * 0.28 * pull[j] / pull.sum() * rng.uniform(0.9, 1.1))
                db.execute("INSERT INTO job_flow VALUES(?,?,?,?)", (f, fips[j], year, max(jobs, 1)))
