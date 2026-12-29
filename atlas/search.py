"""Accent-insensitive prefix search and typed connections over the published catalog."""

from __future__ import annotations

import re
import sqlite3
import unicodedata

KINDS = ("county", "place", "exhibit", "item", "subject", "organization", "service", "dataset", "report")
WORD = re.compile(r"[^\W_]+")


def fold(text: str) -> str:
    plain = unicodedata.normalize("NFKD", text.lower())
    # Drop Latin accents only. Vowel signs in scripts such as Bengali carry meaning.
    return "".join(c for c in plain if not 0x300 <= ord(c) <= 0x36F)


def words(text: str) -> list[str]:
    return list(dict.fromkeys(WORD.findall(fold(text))))


def reindex(db: sqlite3.Connection) -> None:
    db.execute("DELETE FROM search_token")
    rows = []
    for doc, title, body in db.execute("SELECT doc_id,title,body FROM catalog"):
        head = set(words(title))
        rows += [(w, doc, 4 if w in head else 1) for w in head | set(words(body))]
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


def snippet(text: str, terms: list[str], width: int = 170) -> list[dict]:
    """Return plain segments with a hit flag. The browser never receives HTML from here."""
    text = SEP.sub(" · ", text.strip())
    spans = [(m.start(), m.end()) for m in WORD.finditer(text) if any(fold(m.group()).startswith(t) for t in terms)]
    start = max(0, spans[0][0] - 50) if spans else 0
    if start:
        start = text.rfind(" ", 0, start) + 1
    end = min(len(text), start + width)
    out, at = [], start
    for a, b in spans:
        if a >= at and b <= end:
            if a > at:
                out.append({"t": text[at:a], "hit": False})
            out.append({"t": text[a:b], "hit": True})
            at = b
    out.append({"t": text[at:end] + ("…" if end < len(text) else ""), "hit": False})
    if start:
        out.insert(0, {"t": "…", "hit": False})
    return out


def search(
    db: sqlite3.Connection, q: str, kind: str | None = None, county: str | None = None, page: int = 1, size: int = 20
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
                "parts": snippet(r["body"], terms),
            }
            for r in rows
        ],
    }


def node(db: sqlite3.Connection, doc_id: str) -> dict | None:
    r = db.execute(
        "SELECT doc_id AS id,kind,title,county_fips AS fips,body FROM catalog WHERE doc_id=?", (doc_id,)
    ).fetchone()
    return dict(r) if r else None


def neighbors(db: sqlite3.Connection, doc_id: str, page: int = 1, size: int = 8) -> dict:
    """One hop in both directions. The stored direction is kept for the label."""
    base = """FROM (SELECT dst AS other,relation,'out' AS way FROM links WHERE src=? UNION ALL SELECT src,relation,'in' FROM links WHERE dst=?) l
        JOIN catalog c ON c.doc_id=l.other"""
    total = db.execute(f"SELECT COUNT(*) {base}", (doc_id, doc_id)).fetchone()[0]
    rows = db.execute(
        f"""SELECT c.doc_id AS id,c.kind,c.title,c.county_fips AS fips,l.relation,l.way {base}
        ORDER BY CASE c.kind WHEN 'exhibit' THEN 0 WHEN 'place' THEN 1 WHEN 'subject' THEN 2 WHEN 'item' THEN 3 WHEN 'county' THEN 4 ELSE 5 END,c.doc_id
        LIMIT ? OFFSET ?""",
        (doc_id, doc_id, size, (page - 1) * size),
    ).fetchall()
    return {"total": total, "page": page, "size": size, "neighbors": [dict(r) for r in rows]}
