"""Accent-insensitive prefix search and typed connections over the published catalog."""

from __future__ import annotations

import re
import sqlite3
import unicodedata

KINDS = ("county", "place", "exhibit", "item", "subject", "organization", "service", "dataset", "report")
# A word keeps its vowel signs, other marks and the two invisible joiners, as in Hindi, Bengali, Tamil and Urdu.
JOINERS = "\u200c\u200d"
MARKS = "".join(c for c in map(chr, range(0x300, 0x10000)) if unicodedata.category(c) in ("Mn", "Mc")) + JOINERS
WORD = re.compile(f"[^\\W_]+(?:[{MARKS}]+[^\\W_]*)*")
# Chinese and Japanese put no spaces between words, so a word can begin at any of these characters.
UNSPACED = re.compile("[\u3040-\u30ff\u3400-\u9fff\uf900-\ufaff\U00020000-\U0003ffff]")


def fold(text: str) -> str:
    plain = unicodedata.normalize("NFKD", text.lower())
    # Drop Latin accents only. Vowel signs in scripts such as Bengali carry meaning.
    return "".join(c for c in plain if not (0x300 <= ord(c) <= 0x36F or c in JOINERS))


def words(text: str) -> list[str]:
    return list(dict.fromkeys(WORD.findall(fold(text))))


def starts(word: str) -> list[int]:
    return [i for i, c in enumerate(word) if not i or UNSPACED.match(c)]


def reindex(db: sqlite3.Connection) -> None:
    db.execute("DELETE FROM search_token")
    rows = []
    for doc, title, body in db.execute("SELECT doc_id,title,body FROM catalog"):
        head, rest = ({w[i:] for w in words(text) for i in starts(w)} for text in (title, body))
        rows += [(w, doc, 4 if w in head else 1) for w in head | rest]
    db.executemany("INSERT INTO search_token VALUES(?,?,?)", rows)


def _matches(terms: list[str]) -> tuple[str, list[str]]:
    """Every term must match the start of some word in the document."""
    parts, args = [], []
    for t in terms:
        parts.append(
            "SELECT doc_id,MAX(score+(token=?)*2) AS s FROM search_token WHERE token>=? AND token<? GROUP BY doc_id"
        )
        args += [t, t, t + "\U0010ffff"]
    return (
        f"SELECT doc_id,SUM(s) AS score FROM ({' UNION ALL '.join(parts)}) GROUP BY doc_id HAVING COUNT(*)={len(terms)}",
        args,
    )


SEP = re.compile(r"\s*\n\s*")
TO_NEXT_WORD = re.compile(r"\S*[\s·—]+")


def shorten(text: str, end: int, start: int = 0) -> str:
    """Cut between two words and show that more follows. Text without spaces, such as Chinese, is cut where it is."""
    if len(text) <= end:
        return text[start:]
    gap = text.rfind(" ", max(0, end - 40), end + 1)
    return text[start : gap if gap > 0 else end].rstrip(" .,;:·—") + "…"


def hits(text: str, terms: list[str]) -> list[tuple[int, int, str]]:
    """Where a typed word begins a word of the text. The whole word counts, or in unspaced writing just what was typed."""
    out = []
    for m in WORD.finditer(text):
        for i in starts(m.group()):
            rest = m.group()[i:]
            plain = fold(rest)
            typed = max((t for t in terms if plain.startswith(t)), key=len, default="")
            if typed:
                sizes = range(1, len(rest) + 1) if UNSPACED.match(rest) else [len(rest)]
                size = next(n for n in sizes if len(fold(rest[:n])) >= len(typed))
                out.append((m.start() + i, m.start() + i + size, typed))
    return out


def snippet(text: str, terms: list[str], width: int = 170) -> list[dict]:
    """Return plain segments with a hit flag. The browser never receives HTML from here."""
    text = SEP.sub(" · ", text.strip())
    spans, lead = hits(text, terms), width // 4

    def together(at: int) -> tuple[int, int]:
        seen: dict[str, int] = {}
        for a, b, term in spans:
            if at <= a and b <= at + width - lead:
                seen.setdefault(term, b)
        return len(seen), at - max(seen.values(), default=at)

    # Start where the most typed words fit, at the place where they are closest together.
    start = max(0, max((a for a, _, _ in spans), key=together, default=0) - lead)
    if start and (gap := TO_NEXT_WORD.match(text, start - 1, start + lead)):
        start = gap.end()
    end = min(len(text), start + width)
    out, at = [], start
    for a, b, _ in spans:
        if a >= at and b <= end:
            if a > at:
                out.append({"t": text[at:a], "hit": False})
            out.append({"t": text[a:b], "hit": True})
            at = b
    out.append({"t": shorten(text, end, at), "hit": False})
    if start:
        out.insert(0, {"t": "…", "hit": False})
    return out


def search(
    db: sqlite3.Connection,
    q: str,
    kind: str | None = None,
    county: str | None = None,
    page: int = 1,
    size: int = 20,
    width: int = 170,
) -> dict:
    terms = words(q)[:24]
    empty = {"total": 0, "results": [], "terms": terms, "kinds": {}}
    if not terms:
        return empty
    sql, args = _matches(terms)
    scope, extra = "", []
    if county:
        scope, extra = " AND c.county_fips=?", [county]
    base = f"FROM ({sql}) m JOIN catalog c ON c.doc_id=m.doc_id WHERE 1{scope}"
    kinds = dict(db.execute(f"SELECT c.kind,COUNT(*) {base} GROUP BY c.kind", args + extra))
    if kind:
        base, extra = base + " AND c.kind=?", [*extra, kind]
    rows = db.execute(
        f"""SELECT c.doc_id,c.kind,c.title,c.county_fips,c.body,m.score,(SELECT name FROM county WHERE fips=c.county_fips) AS county
        {base} ORDER BY m.score DESC,length(c.title),c.doc_id LIMIT ? OFFSET ?""",
        [*args, *extra, size, (page - 1) * size],
    ).fetchall()
    return {
        "total": kinds.get(kind, 0) if kind else sum(kinds.values()),
        "kinds": kinds,
        "terms": terms,
        "results": [
            {
                "id": r["doc_id"],
                "kind": r["kind"],
                "title": r["title"],
                "county": r["county"],
                "fips": r["county_fips"],
                "titleParts": snippet(r["title"], terms),
                "parts": snippet(r["body"], terms, width) if r["body"] != r["title"] else [],
            }
            for r in rows
        ],
    }


# How each kind of link reads from its other end.
BACK = {
    "is in": "is in this county",
    "is set in": "is set in this place",
    "is part of": "belongs to this exhibit",
    "has the subject": "uses this subject",
    "has a site in": "has a site in this county",
    "offers": "offers this service",
    "is measured in": "is measured in this dataset",
    "uses": "uses this dataset",
}


def node(db: sqlite3.Connection, doc_id: str) -> dict | None:
    r = db.execute(
        "SELECT doc_id AS id,kind,title,county_fips AS fips,body FROM catalog WHERE doc_id=?", (doc_id,)
    ).fetchone()
    return dict(r) if r else None


def neighbors(db: sqlite3.Connection, doc_id: str, page: int = 1, size: int = 8) -> dict:
    """One hop in both directions. The label says how the other record is linked to this one."""
    base = """FROM (SELECT dst AS other,relation,'out' AS way FROM links WHERE src=? UNION ALL SELECT src,relation,'in' FROM links WHERE dst=?) l
        JOIN catalog c ON c.doc_id=l.other"""
    total = db.execute(f"SELECT COUNT(*) {base}", (doc_id, doc_id)).fetchone()[0]
    rows = db.execute(
        f"""SELECT c.doc_id AS id,c.kind,c.title,c.county_fips AS fips,l.relation,l.way {base}
        ORDER BY CASE c.kind WHEN 'exhibit' THEN 0 WHEN 'place' THEN 1 WHEN 'subject' THEN 2 WHEN 'item' THEN 3 WHEN 'county' THEN 4 ELSE 5 END,c.doc_id
        LIMIT ? OFFSET ?""",
        (doc_id, doc_id, size, (page - 1) * size),
    ).fetchall()
    near = [{**dict(r), "label": r["relation"] if r["way"] == "out" else BACK[r["relation"]]} for r in rows]
    return {"total": total, "page": page, "size": size, "neighbors": near}
