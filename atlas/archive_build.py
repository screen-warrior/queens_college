"""Load the three starter exhibits and write the other twenty-two into the archive tables."""

from __future__ import annotations

import json
import random
import re
import sqlite3
import unicodedata
from hashlib import sha256
from pathlib import Path

from .config import ROOT
from .search import reindex

CONTENT = Path(__file__).parent / "content" / "exhibits.txt"
RIGHTS = "Synthetic demonstration item. No historical authenticity or third-party rights claim."
ORIGINAL_ART = {
    "DEMO-001": (
        "sketchbook",
        "A notebook page. Three sign layouts sit above a drawing of a storefront. The middle layout gives three lines equal space and an arrow points from it to the shop.",
    ),
    "DEMO-004": (
        "proof",
        "Three overlapping proof sheets with correction marks. A small checked box marks the agreed layout.",
    ),
    "DEMO-005": ("room", "A floor plan with six chairs around a low table and a shelf of books by the entrance."),
    "DEMO-008": ("bookmarks", "Four narrow bookmarks showing a window, a book, a paper boat and an open door."),
    "DEMO-009": ("delivery", "A red line connects five city blocks, with a circle at the first and last stops."),
    "DEMO-012": ("closing", "A bell beside three boxes with short lines of text. The first box is checked."),
}
ESSAYS = {
    "EX01": [
        "The shop in this story had one window and three groups of regular customers. The apprentice’s first job was to measure the glass, and every new line of lettering meant that another line had to shrink. The notebook shows the owner trying three layouts for the same narrow space.",
        "The answer was three paper strips of equal height. It looks obvious on the final proof. The transcript shows how many conversations it took, and how the same table later printed cards for a Saturday market where anyone could add another language.",
    ],
    "EX02": [
        "The room was empty after six, so a few neighbors asked for the key. The floor plan begins with six chairs and a shelf for return slips. The ledger shows what people borrowed first: picture books, then a dictionary.",
        "The change that mattered was small. A parent asked to sit beside the children instead of behind them. The chairs were moved into pairs, and the volunteer’s transcript describes a reading group that sounded different from then on.",
    ],
    "EX03": [
        "Before the market opened, someone had to walk the route. The delivery diagram follows one cart past five blocks, and the vendor’s transcript tells the hour by the sound of shutters.",
        "New vendors were met at a corner table with a map and a pen. The invitation asks them to add their language to a welcome board. The closing card, drawn with a bell, explains how the street was handed back.",
    ],
}
# Approximate public place positions, for a neighborhood label only.
SPOTS = {
    "Jackson Heights": (-73.883, 40.756),
    "Flushing": (-73.830, 40.759),
    "Sunset Park": (-74.004, 40.646),
    "Parkchester": (-73.860, 40.838),
    "Chinatown": (-73.997, 40.716),
    "Tompkinsville": (-74.080, 40.636),
    "Hicksville": (-73.525, 40.768),
    "Riverhead": (-72.662, 40.930),
    "Hartsdale": (-73.800, 41.019),
    "Nanuet": (-74.013, 41.089),
    "Poughkeepsie": (-73.915, 41.700),
    "Albany": (-73.770, 42.660),
    "Schenectady": (-73.935, 42.810),
    "Troy": (-73.675, 42.728),
    "Plattsburgh": (-73.470, 44.695),
    "Canton": (-75.169, 44.596),
    "Utica": (-75.233, 43.101),
    "Syracuse": (-76.147, 43.048),
    "Ithaca": (-76.497, 42.440),
    "Binghamton": (-75.918, 42.099),
    "Rochester": (-77.610, 43.156),
    "Buffalo": (-78.860, 42.890),
    "Niagara Falls": (-79.020, 43.095),
    "Elmhurst": (-73.880, 40.737),
    "Bensonhurst": (-73.990, 40.612),
}


def slug(label: str) -> str:
    return "-".join(re.findall(r"[a-z0-9]+", label.lower()))


def article(words: str) -> str:
    """Sound decides, not spelling: an hour, but a university and a one-page note."""
    vowel = re.match(r"(?!one\b|once\b|uni[^dmn]|u[brst][aeiou]|uk|eu|ew)[aeiou]|hour|honest|honor|heir", words.lower())
    return f"{'an' if vowel else 'a'} {words}"


def parse(text: str) -> list[dict]:
    out: list[dict] = []
    for line in text.splitlines():
        mark, rest = line[:1], line[2:].strip()
        if mark == "#":
            keys = ("id", "fips", "place", "title", "other", "theme", "subjects")
            out.append(dict(zip(keys, rest.split("|"), strict=True)) | {"essay": [], "o": [], "q": [], "n": []})
        elif mark == ">":
            out[-1]["intro"] = rest
        elif mark == "=":
            out[-1]["essay"].append(rest)
        elif mark in ("o", "q", "n"):
            out[-1][mark].append(rest.split("|"))
    return out


def compose(ex: dict, count: int, rng: random.Random) -> list[dict]:
    """Eight drawings, four voices and four notes are written by hand. The rest reuse them in new documents."""
    subjects, objs, notes = ex["subjects"].split(";"), ex["o"], ex["n"]
    first, last = 1968 + rng.randint(0, 14), 2008 + rng.randint(0, 10)
    items: list[dict] = []

    def add(title, kind, subject, text, art=None, alt=None, about=None):
        items.append(
            {"title": title, "kind": kind, "subject": subject, "text": text, "art": art, "alt": alt, "about": about}
        )

    for i in range(4):
        name, motif, detail = objs[i]
        add(name, "Drawing", subjects[i % 2], None, motif, f"Line drawing in black and red. {detail}", detail)
        role, title, quote = ex["q"][i]
        add(
            title,
            "Transcript",
            "Oral history",
            f"Sample narrator, {role} — {quote}",
            about=f"A fictional transcript. The narrator is {article(role)}.",
        )
    for i in range(4):
        name, motif, detail = objs[i + 4]
        add(name, "Drawing", subjects[(i + 1) % 2], None, motif, f"Line drawing in black and red. {detail}", detail)
        title, text = notes[i]
        add(
            title,
            "Notebook page",
            subjects[i % 2],
            text,
            about=f"A page from the invented notebook kept for “{ex['title']}”.",
        )
    short = lambda i: objs[i][0][0].lower() + objs[i][0][1:]  # noqa: E731
    extra = [
        (
            f"Open evening in {ex['place']}",
            "Handbill",
            "Community events",
            f"Come and see the {short(0)} and the {short(5)}. {notes[3][1]} Tea at seven. Everyone who reads this is invited.",
            f"A made-up handbill for an open evening in {ex['place']}.",
        ),
        (
            f"Minutes: {notes[0][0].lower()}",
            "Minutes",
            subjects[1],
            f"Item one. {notes[0][1]} Item two. {objs[6][2]} Agreed, with one person asking for it to be written down twice.",
            "Short minutes from an invented meeting.",
        ),
        (
            f"Letter about the {short(1)}",
            "Letter",
            subjects[0],
            f"Dear neighbor, you asked what happened to the {short(1)}. {objs[1][2]} We still have it. {notes[2][1]}",
            "A fictional letter between two neighbors.",
        ),
        (
            "What was in the box",
            "Inventory",
            "Everyday objects",
            " ".join(f"{k}. {o[0]}." for k, o in enumerate(objs, 1)) + " Nine. A pencil, unclaimed.",
            f"An inventory of eight objects connected with “{ex['title']}”.",
        ),
        (
            f"Notes for the {objs[4][0].lower()}",
            "Exhibit label",
            subjects[0],
            f"{objs[4][2]} {ex['essay'][1].split('. ')[0]}.",
            "A draft label written for this fictional exhibit.",
        ),
        (
            f"How we got here, {ex['place']}",
            "Timeline",
            "Local history",
            f"{first}: the first note is written. {first + 9}: the group outgrows its first table. {last - 6}: a second language is added to the sign. {last}: the box is closed and labeled.",
            "A short invented timeline.",
        ),
        (
            f"Second letter about the {short(2)}",
            "Letter",
            subjects[1],
            f"You were right about the {short(2)}. {objs[2][2]} I have copied the rule on the back: {notes[1][1]}",
            "A reply to an earlier fictional letter.",
        ),
    ]
    for title, kind, subject, text, about in extra[: count - 16]:
        add(title, kind, subject, text, about=about)
    years = sorted(rng.randint(first, last) for _ in items)
    for it, year in zip(items, years, strict=True):
        it["year"] = year
    return items


def build_archive(db: sqlite3.Connection) -> None:
    rng = random.Random(1969)
    fixture = {i["id"]: i for i in json.loads((ROOT / "fixtures" / "archive.json").read_text(encoding="utf-8"))}
    originals = json.loads((ROOT / "fixtures" / "exhibits.json").read_text(encoding="utf-8"))
    places: dict[tuple[str, str], str] = {}
    county = dict(db.execute("SELECT fips,name FROM county"))

    def place(fips: str, name: str) -> str:
        if (fips, name) not in places:
            places[fips, name] = f"P{len(places) + 1:02d}"
            db.execute("INSERT INTO place VALUES(?,?,?,?,?)", (places[fips, name], fips, name, *SPOTS[name]))
        return places[fips, name]

    def item(key: str, ex_id: str, pos: int, kind: str, fmt: str, dc: dict, excerpt, art, alt) -> None:
        db.execute(
            "INSERT INTO item VALUES(?,?,?,?,?,?,?,?,?,?)",
            (
                key,
                ex_id,
                pos,
                kind,
                fmt,
                int(dc["date"][:4]),
                excerpt,
                json.dumps(art) if art else None,
                alt,
                json.dumps(dc, ensure_ascii=False),
            ),
        )
        link_subjects(db, key, dc["subject"])

    for n, ex in enumerate(originals, 1):
        db.execute(
            "INSERT INTO exhibit VALUES(?,?,?,?,?,?,?,?,?)",
            (
                ex["id"],
                place(ex["county_fips"], ex["neighborhood"]),
                ex["title"],
                None,
                ex["introduction"],
                json.dumps(ESSAYS[ex["id"]], ensure_ascii=False),
                ("Language and storefronts", "Reading rooms", "Markets and routes")[n - 1],
                1,
                n,
            ),
        )
        for pos, key in enumerate(ex["ordered_item_ids"], 1):
            rec = fixture[key]
            art = ORIGINAL_ART.get(key)
            kind = (
                "Drawing"
                if art
                else (
                    "Transcript"
                    if (rec["sample_text"] or "").startswith("Sample narrator")
                    else "Notebook page"
                    if key == "DEMO-006"
                    else "Handbill"
                )
            )
            item(
                key,
                ex["id"],
                pos,
                kind,
                "image" if art else "text",
                rec["dc"],
                rec["sample_text"],
                {"motif": art[0]} if art else None,
                art[1] if art else None,
            )

    serial = len(fixture)
    parsed = parse(CONTENT.read_text(encoding="utf-8"))
    base, spare = divmod(500 - serial, len(parsed))
    for n, ex in enumerate(parsed):
        db.execute(
            "INSERT INTO exhibit VALUES(?,?,?,?,?,?,?,?,?)",
            (
                ex["id"],
                place(ex["fips"], ex["place"]),
                ex["title"],
                ex["other"] or None,
                ex["intro"],
                json.dumps(ex["essay"], ensure_ascii=False),
                ex["theme"],
                0,
                n + 4,
            ),
        )
        for pos, it in enumerate(compose(ex, base + (n < spare), rng), 1):
            serial += 1
            key = f"DEMO-{serial:03d}"
            image = it["art"] is not None
            dc = {
                "title": it["title"],
                "creator": f"Fictional contributors, {ex['place']}",
                "subject": [it["subject"], ex["place"]],
                "description": it["about"],
                "publisher": "Synthetic demo collection",
                "contributor": ["Sample editorial team"],
                "date": str(it["year"]),
                "type": "Image" if image else "Text",
                "format": "image/svg+xml" if image else "text/plain",
                "identifier": key,
                "source": "Original fictional demo material",
                "language": "en",
                "relation": ex["id"],
                "coverage": f"{ex['place']}, {county[ex['fips']]} County, NY",
                "rights": RIGHTS,
            }
            art = {"motif": it["art"], "layout": serial * 2 + n, "seed": serial} if image else None
            item(key, ex["id"], pos, it["kind"], "image" if image else "text", dc, it["text"], art, it["alt"])
    reindex(db)


def same_name(label: str) -> str:
    """Equal for one name in another case, or typed with separate accent or letter parts."""
    return unicodedata.normalize("NFC", label).lower()


def link_subjects(db: sqlite3.Connection, item_id: str, labels: list[str]) -> None:
    """Replace an item's subjects. The same name is always the same subject, so no duplicates appear."""
    db.execute("DELETE FROM item_subject WHERE item_id=?", (item_id,))
    known = {same_name(label): sid for sid, label in db.execute("SELECT subject_id,label FROM subject")}
    for label in labels:
        name = same_name(label)
        if name not in known:
            # A name in another script has no plain id, and two names can share one. A hash of the name is stable and free.
            mark, used = sha256(name.encode()).hexdigest(), set(known.values())
            ids = (slug(label), *(f"subject-{mark[:n]}" for n in (8, 16, 64)))
            known[name] = next(sid for sid in ids if sid and sid not in used)
            db.execute("INSERT INTO subject VALUES(?,?)", (known[name], unicodedata.normalize("NFC", label)))
        db.execute("INSERT OR IGNORE INTO item_subject VALUES(?,?)", (item_id, known[name]))
