"""Data review, publication, archive editing, search, connections and reset."""

from __future__ import annotations

import csv
import io
import json
import sqlite3

from conftest import ORIGIN, WRITE

from atlas.config import ROOT

STAFF = "/api/staff/import"
KR = {"match": {"all": [{"field": "birth", "op": "eq", "value": "KR"}]}}
HEAD = "county_fips,county_name,year,total_residents,aapi_residents,synthetic"


def post(web, url, body=None, method="POST"):
    return web.request(method, url, json=body, headers=WRITE)


def upload(web, text):
    return web.post(f"{STAFF}/upload", content=text.encode(), headers={**WRITE, "Content-Type": "text/csv"})


def state(web, year=2024):
    return next(s for s in web.get("/api/atlas").json()["state"] if s["year"] == year)


def publish(web):
    post(web, f"{STAFF}/sample")
    post(web, f"{STAFF}/reviewed")
    return post(web, f"{STAFF}/publish", {"confirm": True})


def test_sample_update_counts_and_preview(web):
    b = post(web, f"{STAFF}/sample").json()["batch"]
    assert (b["incoming"], len(b["repaired"]), len(b["duplicates"]), len(b["rejected"]), b["valid"], b["ready"]) == (
        190,
        3,
        2,
        2,
        186,
        True,
    )
    (c,) = b["changes"]
    assert (c["county"], c["year"], c["before"]["aapi"], c["after"]["aapi"]) == ("Queens", 2024, 600_000, 612_000)
    assert c["before"]["share"] == 25 and c["after"]["share"] == 25.5 and c["points"] == 0.5
    assert b["statewide"]["2024"]["added"] == 12_000 and b["statewide"]["2022"]["added"] == 0
    assert state(web)["aapi"] == 2_056_978  # still private
    log = web.get(f"{STAFF}/quality.csv").text
    assert "quarantined" in log and "duplicate removed" in log


def test_publish_reaches_every_view(web, ask):
    before = {y: state(web, y) for y in (2014, 2016, 2018, 2020, 2022)}
    old, kr = ask(measure="count", row="aapi"), ask(**KR, measure="count")
    post(web, f"{STAFF}/sample")
    assert post(web, f"{STAFF}/publish", {"confirm": True}).status_code == 409  # quarantine not reviewed
    post(web, f"{STAFF}/reviewed")
    assert post(web, f"{STAFF}/publish", {"confirm": False}).status_code == 422
    done = post(web, f"{STAFF}/publish", {"confirm": True}).json()
    assert done["changed"] == 1 and done["release"]["release_no"] == 2
    assert state(web)["aapi"] == 2_068_978 and {y: state(web, y) for y in before} == before
    assert "612,000 of 2,400,000" in web.get("/api/atlas/evidence?county=36081").json()["sentence"]
    assert web.get("/api/report").json()["spotlight"]["a1"] == 612_000
    rows = list(csv.DictReader(io.StringIO(web.get("/api/atlas/export.csv").text.lstrip("\ufeff"))))
    assert (
        len(rows) == 372
        and next(r for r in rows if r["county_fips"] == "36081" and r["year"] == "2024")["aapi_residents"] == "612000"
    )
    zones = web.get("/api/atlas/zones?year=2024").json()["zones"]
    assert sum(z[4] for z in zones if z[1] == "36081") == 612_000 and sum(z[4] for z in zones) == 2_068_978
    new = ask(measure="count", row="aapi")
    pick = lambda r, g: next(x["matched"] for x in r["rows"] if x["g0"] == g)  # noqa: E731
    assert pick(new, 1) - pick(old, 1) == 12_000 and pick(new, 0) - pick(old, 0) == -12_000
    assert ask(**KR, measure="count")["total"]["matched"] != kr["total"]["matched"]
    again = publish(web).json()
    assert again["changed"] == 0 and again["release"]["release_no"] == 2 and len(again["history"]) == 2


def test_household_weights_follow_a_publication(web, ask, tmp_path):
    aapi = {"all": [{"field": "aapi", "op": "eq", "value": 1}]}
    homes = lambda: ask(unit="households", match=aapi, measure="count", counties=["36081"])["total"]["matched"]  # noqa: E731
    before = homes()
    publish(web)
    db = sqlite3.connect(tmp_path / "atlas.sqlite")
    assert not db.execute(
        "SELECT 1 FROM household h JOIN (SELECT household_id,MIN(weight) w FROM person GROUP BY 1) p USING(household_id) WHERE h.weight<>p.w LIMIT 1"
    ).fetchone()
    total, stored = db.execute(
        "SELECT (SELECT SUM(h.weight) FROM household h JOIN zone z USING(zone_no) WHERE z.county_fips='36081' AND h.year=2024),(SELECT total_households FROM observation WHERE county_fips='36081' AND year=2024)"
    ).fetchone()
    db.close()
    assert total == stored and before < homes() < before * 1.05
    post(web, "/api/staff/reset", {"confirm": True})
    assert homes() == before


def test_reset_restores_everything_and_can_repeat(web, ask):
    first = ask(**KR)["rows"]
    for _ in range(2):
        publish(web)
        post(web, "/api/analyses", {"name": "x", "spec": {}})
        post(web, "/api/staff/consultations/CR-07", {"status": "Answered", "note": "done"}, "PUT")
        assert post(web, "/api/staff/reset", {"confirm": True}).status_code == 200
        assert web.get("/api/session").status_code == 200  # still signed in
        assert ask(**KR)["rows"] == first and state(web)["aapi"] == 2_056_978
        assert len(web.get("/api/analyses").json()["analyses"]) == 6
        assert web.get("/api/staff/workspace").json()["consultations"][0]["status"] == "Open"
        s = web.get(STAFF).json()
        assert s["batch"] is None and s["release"]["release_no"] == 1


def base_rows():
    return (ROOT / "fixtures" / "published-v1.csv").read_text(encoding="utf-8").strip().splitlines()


def test_uploads_with_problems_cannot_publish(web):
    rows = base_rows()
    clash = rows[1].rsplit(",", 2)
    b = upload(web, "\n".join([*rows, f"{clash[0]},1,true"])).json()["batch"]
    assert (
        len(b["conflicts"]) == 1
        and not b["ready"]
        and post(web, f"{STAFF}/publish", {"confirm": True}).status_code == 409
    )
    b = upload(web, "\n".join(rows[:-1])).json()["batch"]
    assert len(b["missing"]) == 1 and not b["ready"]
    b = upload(
        web,
        "\n".join(
            [
                *rows,
                "36081,Queens,2024,2400000,,true",
                "36081,Kings,2024,10,1,true",
                "36081,Queens,2024,10,11,true",
                "36081,Queens,2023,10,1,true",
                "36081,Queens,2024,10,1,false",
                "36081,Queens,2024,1e3,1,true",
            ]
        ),
    ).json()["batch"]
    assert len(b["rejected"]) == 6 and b["ready"]
    same = "\n".join(rows)
    upload(web, same)
    assert post(web, f"{STAFF}/publish", {"confirm": True}).json()["changed"] == 0


def test_bad_files_are_refused(web):
    assert upload(web, "a,b\n1,2").status_code == 422
    assert (
        web.post(f"{STAFF}/upload", content=b"\xff\xfe\x00", headers={**WRITE, "Content-Type": "text/csv"}).status_code
        == 422
    )
    assert (
        web.post(f"{STAFF}/upload", content=b"x" * 1_000_001, headers={**WRITE, "Content-Type": "text/csv"}).status_code
        == 413
    )
    assert web.post(f"{STAFF}/upload", content=b"x", headers={**WRITE, "Content-Type": "image/png"}).status_code == 415


def ids(web, q, **kw):
    return [r["id"] for r in web.get("/api/search", params={"q": q, **kw}).json()["results"]]


def test_search(web):
    assert "item:DEMO-002" in ids(web, "measuring glass")
    assert ids(web, "MEASUR gla")[0] == "item:DEMO-002"
    assert "county:36047" in ids(web, "brooklyn") and ids(web, "queens")[0] == "county:36081"
    assert set(ids(web, "Jackson Hei")) >= {"place:P01", "item:DEMO-001"}
    assert {"place:P02", "subject:flushing"} <= set(ids(web, "flushing"))
    assert ids(web, "zzzz") == [] and ids(web, "!!!") == []
    assert ids(web, "' OR 1=1 --") == ids(web, "or 1 1")  # read as plain words, never as SQL
    assert ids(web, "Jackson Hei", kind="item", county="36047") == []
    assert len(ids(web, "Jackson Hei", kind="item", county="36081")) == 4
    hit = web.get("/api/search?q=measuring glass").json()["results"][0]["parts"]
    assert {"t": "glass", "hit": True} in hit
    r = web.get("/api/search?q=legal").json()
    assert r["kinds"]["organization"] > 10
    subject = next(r for r in web.get("/api/search?q=community events").json()["results"] if r["kind"] == "subject")
    assert subject["title"] == "Community events" and subject["parts"] == []  # nothing to add to its heading


def marked(web, q, **kw):
    found = web.get("/api/search", params={"q": q, **kw}).json()["results"]
    return [(r["id"], [b["t"] for b in r["parts"] if b["hit"]]) for r in found]


def test_words_keep_their_vowel_signs(web, db):
    """In the word list, in what a person types and in the marking."""
    titles = [r for r in db.execute("SELECT exhibit_id,title_other FROM exhibit") if not (r[1] or "a").isascii()]
    assert len(titles) == 5  # Bengali, Chinese, Hindi, Korean and Nepali
    for exhibit, title in titles:
        assert marked(web, title) == [(f"exhibit:{exhibit}", title.split())]
        for word in title.split():
            assert marked(web, word) == [(f"exhibit:{exhibit}", [word])]
    assert marked(web, "शनि") == [("exhibit:EX07", ["शनिवार"])]  # found while a person is still typing
    # These begin with the same letters as words above, or share some, and mean something else.
    for other in ("ঠাকুর", "राव", "सामान", "한국"):
        assert ids(web, other) == []
    # The site has no text in these yet, so one record gets some.
    more = {
        "சமூக நூலகம்": "சமையல்",
        "ਪੰਜਾਬੀ ਸਕੂਲ": "ਪੜ੍ਹਾਈ",
        "اردو کتابیں": "کھانا",
        "Lớp học tiếng Việt": "Vườn",
    }
    url = "/api/staff/drafts/DEMO-003"
    post(web, url, {"description": ", ".join(more), "rights": "r", "subjects": ["Community events"]}, "PUT")
    assert post(web, f"{url}/publish", {"confirm": True}).status_code == 200
    for text, other in more.items():
        assert marked(web, text) == [("item:DEMO-003", text.split())]
        for word in text.split():
            assert marked(web, word) == [("item:DEMO-003", [word])]
        assert ids(web, other) == []
    assert ids(web, "lop hoc tieng viet") == ["item:DEMO-003"]


def test_chinese_words_are_found_inside_a_phrase(web):
    for word in ("巷子", "打字", "打字班", "巷子里的打字班"):
        assert marked(web, word) == [("exhibit:EX05", [word])]
    for other in ("字打", "打球", "子打字"):
        assert ids(web, other) == []


def test_word_rules():
    from atlas.search import words

    assert words("Café, LỚP naïve co-op") == ["cafe", "lop", "naive", "co", "op"]
    assert words("क्\u200dया") == words("क्या") == ["क्या"]  # the invisible joiner is not typed by everyone
    assert words("می\u200cخواهم") == ["میخواهم"]


def test_both_typed_words_are_in_the_text_shown(web):
    """Two lines on a small phone hold about 72 letters. One of these records has “reading” long before “read it aloud”."""
    for q in ("measuring glass", "read aloud", "score because"):
        found = web.get("/api/search", params={"q": q, "width": 110}).json()["results"]
        assert found
        for r in found:
            start = "".join(b["t"] for b in r["parts"])[:72].lower()
            assert all(word in start for word in q.split()), (r["id"], start)


def test_texts_are_cut_between_words(web, db):
    from atlas.search import shorten

    assert shorten("One two.", 8) == "One two."
    assert shorten("Carry the wall chart rolled.", 17) == "Carry the wall…"
    assert shorten("Rolled, then carried.", 9) == "Rolled…"
    assert shorten("巷子里的打字班", 4) == "巷子里的…"
    whole = dict(db.execute("SELECT item_id,excerpt FROM item").fetchall())
    cards = [i for p in range(1, 22) for i in web.get(f"/api/archive?page={p}").json()["items"]]
    cards += [i for n in range(1, 26) for i in web.get(f"/api/exhibits/EX{n:02}").json()["items"]]
    assert len(cards) == 1000
    cut = [(whole[i["id"]], t) for i in cards for t in (i["excerpt"], i.get("text")) if t != whole[i["id"]] and t]
    assert cut
    for text, part in cut:
        kept = part.removesuffix("…")
        assert kept != part and text.startswith(kept) and not text[len(kept)].isalnum(), part


def test_archive_filters_agree_with_the_database(web, db):
    r = web.get("/api/archive").json()
    assert r["total"] == 500 and len(r["items"]) == 24
    seen = {i["id"] for p in range(1, 22) for i in web.get(f"/api/archive?page={p}").json()["items"]}
    assert len(seen) == 500
    n = db.execute("SELECT COUNT(*) FROM item WHERE kind='Letter' AND year BETWEEN 1980 AND 2000").fetchone()[0]
    assert web.get("/api/archive?kind=Letter&start=1980&end=2000").json()["total"] == n
    assert [i["year"] for i in web.get("/api/archive?sort=oldest").json()["items"]] == sorted(
        i["year"] for i in web.get("/api/archive?sort=oldest").json()["items"]
    )


def test_every_item_is_complete_and_every_picture_draws(web, db):
    from atlas.art import draw

    for r in db.execute("SELECT item_id,format,art_json,alt,excerpt,dc_json FROM item"):
        dc = json.loads(r["dc_json"])
        assert len(dc) == 15 and all(dc.values()) and dc["identifier"] == r["item_id"]
        if r["format"] == "image":
            svg = draw(json.loads(r["art_json"]), r["alt"])
            assert svg.startswith("<svg") and r["alt"] and "http" not in svg.replace("http://www.w3.org/2000/svg", "")
        else:
            assert len(r["excerpt"]) > 30
    m = web.get("/api/archive/DEMO-002/metadata.json").json()
    assert m["synthetic"] and len(m["dc"]) == 15 and "exhibit_id" not in m["dc"]
    assert web.get("/api/media/DEMO-001.svg").headers["content-type"].startswith("image/svg")
    assert web.get("/api/media/DEMO-002.svg").status_code == 404


def test_cross_county_connection(web, db):
    near = web.get("/api/connections/item:DEMO-003").json()["neighbors"]
    subject = next(n for n in near if n["title"] == "Community events")
    r = web.get(f"/api/connections/{subject['id']}").json()
    assert "item:DEMO-011" in [n["id"] for n in r["neighbors"]] and len(r["neighbors"]) == 8 < r["total"]
    assert {"36081", "36047"} <= set(r["counties"])
    way = next(n for n in r["neighbors"] if n["id"] == "item:DEMO-011")
    assert way["way"] == "in" and way["relation"] == "has the subject"
    assert web.get("/api/connections/item:NOPE").status_code == 404
    # An organization lists every county it has a site in, not only the first.
    for n in (1, 2, 3):
        org, most = db.execute(
            "SELECT org_id,COUNT(DISTINCT county_fips) FROM site GROUP BY org_id HAVING COUNT(DISTINCT county_fips)=?",
            (n,),
        ).fetchone()
        assert len(web.get(f"/api/connections/organization:{org}").json()["counties"]) == most


def test_each_kind_of_link_reads_well_from_both_ends(db):
    from atlas.search import BACK, neighbors

    kinds = db.execute("SELECT relation,src,dst FROM links GROUP BY relation").fetchall()
    assert {k["relation"] for k in kinds} == set(BACK)
    for k in kinds:
        out, back = (
            next(n["label"] for n in neighbors(db, a, size=9999)["neighbors"] if n["id"] == b)
            for a, b in ((k["src"], k["dst"]), (k["dst"], k["src"]))
        )
        assert out == k["relation"] and back.rsplit(" ", 2)[1] == "this", back


def test_path_names_each_step_once(web):
    def path(via):
        return [s["title"] for s in web.get("/api/connections/item:DEMO-011", params={"via": via}).json()["path"]]

    both = ["Market day handbill", "Community events"]
    assert path("item:DEMO-003,subject:community-events") == both
    assert path("item:DEMO-003,subject:community-events,item:DEMO-003,item:DEMO-011") == both
    assert path("item:NOPE,,' OR 1=1 --,item:DEMO-003") == both[:1]
    assert path("") == [] and web.get("/api/connections/item:DEMO-011").json()["path"] == []


def test_every_organization_answers(web, db):
    """Languages are always a list. The page can tell unknown ones apart without guessing."""
    offers = []
    with web:  # one event loop for all 500 requests, which takes half the time
        for (org,) in db.execute("SELECT org_id FROM organization").fetchall():
            r = web.get(f"/api/organizations/{org}")
            assert r.status_code == 200, org
            offers += [f for s in r.json()["sites"] for f in s["offers"]]
    assert all(isinstance(f["languages"], list) and f["languages_known"] == bool(f["languages"]) for f in offers)
    known = dict(db.execute("SELECT languages_known,COUNT(*) FROM offering GROUP BY 1").fetchall())
    assert sum(not f["languages_known"] for f in offers) == known[0] > 0 and len(offers) == sum(known.values())


def test_draft_stays_private_until_published(web):
    draft = {
        "description": "A sample handbill about paper lanterns.",
        "rights": "Synthetic demonstration item.",
        "subjects": ["Community events", "Lantern workshop", "lantern workshop"],
    }
    url = "/api/staff/drafts/DEMO-003"
    assert post(web, url, draft, "PUT").json()["subjects"] == ["Community events", "Lantern workshop"]
    assert (
        ids(web, "lantern workshop", kind="item") == []
        and "lanterns" not in web.get("/api/archive/DEMO-003").json()["description"]
    )
    assert post(web, f"{url}/publish", {"confirm": True}).status_code == 200
    assert ids(web, "lantern workshop", kind="item") == ["item:DEMO-003"]
    item = web.get("/api/archive/DEMO-003").json()
    assert item["dc"]["subject"] == ["Community events", "Lantern workshop"] and item["exhibit"]["id"] == "EX01"
    assert any(n["title"] == "Lantern workshop" for n in web.get("/api/connections/item:DEMO-003").json()["neighbors"])
    post(web, "/api/staff/reset", {"confirm": True})
    assert ids(web, "lantern workshop", kind="item") == []
    for bad in ({**draft, "rights": " "}, {**draft, "subjects": []}, {**draft, "description": ""}):
        assert post(web, url, bad, "PUT").status_code == 422


def test_non_latin_subject(web):
    url = "/api/staff/drafts/DEMO-003"
    post(web, url, {"description": "d", "rights": "r", "subjects": ["한글"]}, "PUT")
    assert post(web, f"{url}/publish", {"confirm": True}).status_code == 200
    assert ids(web, "한글", kind="item") == ["item:DEMO-003"]


def test_census_preview_is_isolated(web):
    before = web.get("/api/atlas").json()
    r = web.get("/api/staff/census").json()
    assert (
        r["distinct"] == r["matched"] == 62 and next(x for x in r["rows"] if x["name"] == "Queens")["geoid"] == "36081"
    )
    assert all(v is None for x in r["rows"] for v in x["margins"].values())
    assert web.get("/api/atlas").json() == before


def test_inspectors_match_the_analysis(web, ask):
    spec = {
        "base": {
            "all": [{"field": "birth", "op": "eq", "value": "KR"}, {"field": "age", "op": "between", "value": [20, 25]}]
        },
        "match": {"all": [{"field": "earnings", "op": "gte", "value": 50000}]},
        "measure": "rate",
    }
    total = ask(**spec)["total"]
    r = post(web, "/api/staff/inspect", {"spec": spec}).json()
    assert r["profiles"] == total["profiles"] and r["weight"] == total["matched"]
    assert all(20 <= x["age"] <= 25 and x["earnings"] >= 50000 and x["weight"] > 0 for x in r["rows"])
    base = post(web, "/api/staff/inspect", {"spec": spec, "group": "base"}).json()
    assert base["weight"] == total["base"] and base["profiles"] > r["profiles"]
    assert {b["label"] for b in r["rows"][0]["because"]} == {"Birthplace", "Age", "Annual earnings"}
    homes = {"unit": "households", "match": {"all": [{"field": "age", "op": "gte", "value": 65}]}}
    h = post(web, "/api/staff/inspect", {"spec": homes}).json()
    assert h["weight"] == ask(**homes)["total"]["matched"] and len({x["household_id"] for x in h["rows"]}) == len(
        h["rows"]
    )
    assert any(
        m["age"] >= 65 for m in web.get(f"/api/staff/households/{h['rows'][0]['household_id']}").json()["members"]
    )


def test_layers(web, ask):
    all_sites = web.get("/api/layers/sites").json()
    ko = web.get("/api/layers/sites?language=ko&service=legal").json()
    assert all_sites["organizations"] == 500 < len(all_sites["sites"]) and 0 < len(ko["sites"]) < len(
        all_sites["sites"]
    )
    assert web.get("/api/layers/sites?unknown_language=true").json()["sites"]
    for name in ("rent", "owner", "language", "offline", "broadband", "cellular"):
        t = web.get(f"/api/layers/theme/{name}?threshold=50").json()
        assert t["rows"] and t["total"]["value"] and t["rows"] == ask(**t["spec"])["rows"]
    rent, owner = (web.get(f"/api/layers/theme/{n}").json()["total"]["denominator"] for n in ("rent", "owner"))
    assert rent != owner
    assert web.get("/api/layers/jobs?year=2014").json()["year"] == 2020
    assert len(web.get("/api/layers/history?start=1998&end=1998").json()["places"]) >= 1
    org = web.get("/api/organizations/ORG-001").json()
    assert org["sites"] and org["fictional"] == 1


def test_report_is_computed(web):
    r = web.get("/api/report").json()
    assert "2,056,978" in r["summary"][0] and r["spotlight"]["s1"] == 25 and len(r["counties"]) == 62
    s = next(x for x in r["state"] if x["year"] == 2024)
    assert s["share"] == 100 * 2_056_978 / 21_200_000
    assert web.get("/api/report?start=2024&end=2020").status_code == 422
    assert web.get("/api/atlas/evidence?county=36081&compare=36081").status_code == 422


def test_nothing_private_is_logged_or_echoed(web, caplog):
    r = web.post("/api/analyze", json={"year": "SECRET-VALUE"}, headers=WRITE)
    assert r.status_code == 422 and "SECRET" not in r.text and "SECRET" not in caplog.text
    assert ORIGIN not in r.text
