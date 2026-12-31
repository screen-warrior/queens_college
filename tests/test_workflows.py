"""Data review, publication, archive editing, search, connections and reset."""

from __future__ import annotations

import csv
import io
import json
import sqlite3
import unicodedata
from urllib.parse import quote

import pytest
from conftest import ORIGIN, WRITE

from atlas.config import ROOT
from atlas.routes.atlas_api import moved
from atlas.routes.common import safe_cell

STAFF = "/api/staff/import"
KR = {"match": {"all": [{"field": "birth", "op": "eq", "value": "KR"}]}}
HEAD = "county_fips,county_name,year,total_residents,aapi_residents,synthetic"


def post(web, url, body=None, method="POST"):
    return web.request(method, url, json=body, headers=WRITE)


def upload(web, text, name="update.csv"):
    head = {**WRITE, "Content-Type": "text/csv", "X-File-Name": quote(name)}
    return web.post(f"{STAFF}/upload", content=text.encode(), headers=head)


def shown(web):
    """The name of the current preview, as a window that is up to date would send it."""
    return web.get(STAFF).json()["batch"]["preview"]


def review(web, on=True):
    return post(web, f"{STAFF}/reviewed", {"preview": shown(web), "reviewed": on})


def confirm(web):
    return post(web, f"{STAFF}/publish", {"confirm": True, "preview": shown(web)})


def quality(web):
    return list(csv.DictReader(io.StringIO(web.get(f"{STAFF}/quality.csv").text.lstrip("\ufeff"))))


def state(web, year=2024):
    return next(s for s in web.get("/api/atlas").json()["state"] if s["year"] == year)


def publish(web):
    post(web, f"{STAFF}/sample")
    review(web)
    return confirm(web)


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
    log = quality(web)
    assert {r["result"] for r in log} == {"repaired", "duplicate removed", "quarantined", "changed"}
    change = {"row": "102", "result": "changed", "reason": "Queens 2024 differs from release 1"}
    change |= {"field": "aapi_residents", "original": "600000", "proposed": "612000", "synthetic": "true"}
    assert [r for r in log if r["result"] == "changed"] == [change]
    assert all(r["field"] == r["proposed"] == "" for r in log if r["result"] == "quarantined")  # blank stays blank


def test_publish_reaches_every_view(web, ask):
    before = {y: state(web, y) for y in (2014, 2016, 2018, 2020, 2022)}
    old, kr = ask(measure="count", row="aapi"), ask(**KR, measure="count")
    post(web, f"{STAFF}/sample")
    assert confirm(web).status_code == 409  # quarantine not reviewed
    assert review(web).json()["batch"]["reviewed"]
    assert not review(web, False).json()["batch"]["reviewed"] and confirm(web).status_code == 409  # taken back
    review(web)
    assert post(web, f"{STAFF}/publish", {"confirm": False, "preview": shown(web)}).status_code == 422
    done = confirm(web).json()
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


def update(**counts):
    """The published file with new totals and AAPI counts, such as update(Kings_2024=(2_500_000, 360_000))."""
    rows = [r.split(",") for r in base_rows()]
    for key, (total, aapi) in counts.items():
        county, year = key.replace("_", " ").rsplit(" ", 1)
        (row,) = (r for r in rows if r[1] == county and r[2] == year)
        row[3:5] = str(total), str(aapi)
    return "\n".join(",".join(r) for r in rows)


def test_a_published_file_keeps_its_comparison(web):
    fresh = post(web, f"{STAFF}/sample").json()["batch"]
    assert fresh["status"] == "preview" and "from" not in fresh
    review(web)
    name = shown(web)
    publish_it = lambda: post(web, f"{STAFF}/publish", {"confirm": True, "preview": name})  # noqa: E731
    first, again = publish_it().json(), publish_it().json()  # the second is a double click or a second window
    assert (first["changed"], again["changed"]) == (1, 0) and len(again["history"]) == 2
    for b in (first["batch"], again["batch"], web.get(STAFF).json()["batch"]):
        assert (b["status"], b["from"], b["to"]) == ("published", 1, 2)
        assert b["changes"] == fresh["changes"] and b["statewide"] == fresh["statewide"]
    assert [r["original"] for r in quality(web) if r["result"] == "changed"] == ["600000"]
    # The same file again has nothing left to change, so it never counts as published.
    assert post(web, f"{STAFF}/sample").json()["batch"]["changes"] == []
    review(web)
    done = confirm(web).json()
    assert done["changed"] == 0 and done["batch"]["status"] == "preview" and done["release"]["release_no"] == 2
    upload(web, update(Kings_2024=(2_500_000, 360_000)))
    b = confirm(web).json()["batch"]
    assert (b["from"], b["to"]) == (2, 3) and [c["county"] for c in b["changes"]] == ["Kings", "Queens"]


def test_a_window_acts_only_on_the_preview_it_shows(web):
    post(web, f"{STAFF}/sample")
    review(web)
    old, before = shown(web), web.get("/api/atlas").json()
    upload(web, update(Kings_2024=(2_500_000, 360_000), Erie_2024=(970_000, 48_000)))
    asks = (("publish", {"confirm": True}, "POST"), ("reviewed", {"reviewed": True}, "POST"), ("", {}, "DELETE"))
    for path, body, method in asks:
        url = f"{STAFF}/{path}".rstrip("/")
        r = post(web, url, {**body, "preview": old}, method)
        assert r.status_code == 409 and "out of date" in r.json()["error"]
        assert post(web, url, body or None, method).status_code == 422  # and it has to say which one
    now = web.get(STAFF).json()["batch"]
    assert now["preview"] != old and not now["reviewed"] and web.get("/api/atlas").json() == before
    assert confirm(web).json()["changed"] == 2
    post(web, "/api/staff/reset", {"confirm": True})
    r = post(web, f"{STAFF}/publish", {"confirm": True, "preview": old})
    assert r.status_code == 409 and "gone" in r.json()["error"]
    assert post(web, f"{STAFF}/sample").json()["batch"]["preview"] != old  # same bytes beside newer figures
    assert post(web, STAFF, {"preview": shown(web)}, "DELETE").json()["batch"] is None


def test_a_file_loaded_by_an_earlier_version_counts_as_not_loaded(web, tmp_path):
    post(web, f"{STAFF}/sample")
    db = sqlite3.connect(tmp_path / "atlas.sqlite")
    db.execute("UPDATE import_batch SET report_json=json_remove(report_json,'$.preview','$.rows[0].row')")
    db.commit()
    db.close()
    assert web.get(STAFF).json()["batch"] is None
    assert web.get(f"{STAFF}/quality.csv").status_code == 409 and web.get(f"{STAFF}/raw.csv").status_code == 200
    assert post(web, f"{STAFF}/sample").json()["batch"]["preview"]


def test_every_change_is_listed(web):
    rows = [r.split(",") for r in base_rows()]
    for r in rows[1:61]:
        r[4] = str(int(r[4]) + 10)
    rows[1][3] = "400000"
    b = upload(web, "\n".join([HEAD, *(",".join(r) for r in reversed(rows[1:]))])).json()["batch"]
    assert len(b["changes"]) == 60
    assert [(c["county"], c["year"]) for c in b["changes"][:4]] == [
        ("Albany", 2020),
        ("Albany", 2022),
        ("Albany", 2024),
        ("Allegany", 2020),
    ]
    log = [r for r in quality(web) if r["result"] == "changed"]
    assert len(log) == 61 and [(r["row"], r["field"], r["proposed"]) for r in log[:2]] == [
        ("187", "total_residents", "400000"),
        ("187", "aapi_residents", "23972"),
    ]


def test_uploads_with_problems_cannot_publish(web):
    rows = base_rows()
    clash = rows[1].rsplit(",", 2)
    b = upload(web, "\n".join([*rows, f"{clash[0]},1,true"])).json()["batch"]
    assert len(b["conflicts"]) == 1 and not b["ready"] and confirm(web).status_code == 409
    b = upload(web, update(Queens_2024=(2_400_000, 612_000)).rsplit("\n", 1)[0]).json()["batch"]
    assert len(b["missing"]) == 1 and not b["ready"]
    # Part of a file can't be compared, on the page or in the log.
    assert (b["changes"], b["statewide"]) == ([], {}) and {r["result"] for r in quality(web)} == {"missing"}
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
    assert confirm(web).json()["changed"] == 0


def test_empty_rows_are_skipped(web):
    rows = base_rows()
    b = upload(web, "\n".join([*rows[:3], "", ",,,,,", *rows[3:], ",,1,,,", '" ", ,,,,', "   ", "", "", ""])).json()[
        "batch"
    ]
    assert (b["incoming"], b["valid"], b["ready"]) == (187, 186, True)
    assert [(r["row"], r["reason"]) for r in b["rejected"]] == [(190, "total_residents is blank")]  # its real place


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


def test_unrealistic_numbers_are_refused_before_publishing(web):
    limit = "total_residents must be from 1 to 20,000,000"
    for total, aapi, reason in (
        (0, 0, limit),
        (20_000_001, 5, limit),
        ("24" + "0" * 23, 600_000, limit),
        ("1" * 5000, 600_000, limit),
        (2_400_000, "1" * 5000, "aapi_residents is larger than total_residents"),
    ):
        r = upload(web, update(Queens_2024=(total, aapi)))
        b = r.json()["batch"]
        assert [x["reason"] for x in b["rejected"]] == [reason]
        assert [(m["county_name"], m["year"]) for m in b["missing"]] == [("Queens", 2024)] and not b["ready"]
    late = upload(web, "\n".join([*base_rows(), f"36081,Queens,{'2' * 5000},10,1,true"])).json()["batch"]
    assert "outside this update" in late["rejected"][0]["reason"]


def test_the_smallest_and_largest_totals_can_be_published(web, ask):
    """Anything the preview accepts has to publish. The same test also passes on the full data."""
    most = 20_000_000
    counts = [(1, 0), (1, 1), (most, 0), (most, 1), (most, most)]
    rows = [r.split(",") for r in base_rows()[1:]]
    sent = {(r[0], int(r[2])): counts[i % 5] for i, r in enumerate(rows)}
    lines = [",".join([*r[:3], *map(str, sent[r[0], int(r[2])]), "true"]) for r in rows]
    before = web.get("/api/atlas").json()["counties"]
    assert upload(web, "\n".join([HEAD, *lines])).json()["batch"]["ready"]
    assert confirm(web).json()["changed"] == 186
    live = web.get("/api/atlas").json()["counties"]
    assert {(c["fips"], s["year"]): (s["total"], s["aapi"]) for c in live for s in c["series"][3:]} == sent
    for year in (2020, 2024):  # and every weight has followed
        people = {r["g0"]: r["value"] for r in ask(year=year, measure="count", row="county")["rows"]}
        assert people == {f: total for (f, y), (total, _) in sent.items() if y == year}
        ask(year=year, unit="households", measure="rate", row="county")
    assert web.get("/api/report").status_code == 200
    assert post(web, "/api/staff/reset", {"confirm": True}).status_code == 200
    assert web.get("/api/atlas").json()["counties"] == before


@pytest.mark.parametrize("error", [OverflowError("too large"), ValueError("shapes (3,) and (4,)")])
def test_a_failed_calculation_changes_nothing(web, monkeypatch, error):
    def fail(*_):
        raise error

    before = web.get("/api/atlas").json()
    monkeypatch.setattr("atlas.importer.recalibrate", fail)
    r = publish(web)
    assert r.status_code == 500 and "nothing was published" in r.json()["error"] and str(error) not in r.text
    assert web.get("/api/atlas").json() == before and web.get(STAFF).json()["batch"]["status"] == "preview"
    monkeypatch.undo()
    assert confirm(web).json()["changed"] == 1


@pytest.mark.parametrize(
    ("sent", "kept"),
    [
        ("Kings 2024.csv", "Kings 2024.csv"),
        ("जनगणना ২০২৪ 人口.csv", "जनगणना ২০২৪ 人口.csv"),
        ("C:\\fakepath\\one.csv", "one.csv"),
        ("../../two.csv", "two.csv"),
        ("three\r\n\x00\u202e.csv", "three .csv"),
        ("n" * 300 + ".csv", "n" * 80),
        ("folder/", "Uploaded file"),
        ("", "Uploaded file"),
    ],
)
def test_file_names_are_kept_and_cleaned(web, sent, kept):
    assert upload(web, update(Queens_2024=(2_400_000, 612_000)), sent).json()["batch"]["source"] == kept
    done = confirm(web).json()
    assert done["batch"]["source"] == done["history"][0]["note"] == kept
    assert upload(web, "a,b\n1,2", "wrong.csv").status_code == 422
    assert web.get(STAFF).json()["batch"] == done["batch"]  # a refused file leaves the last one alone


def test_formulas_are_disarmed_and_blank_cells_stay_blank():
    risky = ["=1+1", "+1", "@x", "\tx", "\rx", "-x", "-"]
    assert [safe_cell(v) for v in risky] == ["'" + v for v in risky]
    for v in ("", "-5", "Queens", 0, None):
        assert safe_cell(v) == v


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


def test_saving_and_publishing_answer_with_what_is_stored(web):
    """The staff pages show these answers at once, so a reload must bring the same."""
    url, now = "/api/staff/drafts/DEMO-003", lambda path: web.get(path).json()
    draft = {"description": " A sample handbill. ", "rights": "r", "subjects": ["Zines", "community  events"]}
    saved = post(web, url, draft, "PUT").json()
    assert now("/api/staff/drafts")["drafts"] == [saved] and saved["description"] == "A sample handbill."
    done = post(web, f"{url}/publish", {"confirm": True}).json()
    assert now("/api/archive/DEMO-003") == done and done["dc"]["subject"] == ["Community events", "Zines"]
    asked = post(web, "/api/staff/consultations/CR-07", {"status": "Answered", "note": " Sent. "}, "PUT").json()
    assert now("/api/staff/workspace") == asked and asked["consultations"][0]["status"] == "Answered"


def test_the_largest_draft_fits(web):
    """The form allows 2,000 and 500 characters and eight subjects of 60. Escaped symbols take the most room."""
    draft = {"description": "🏮" * 2000, "rights": "🏮" * 500, "subjects": [chr(0x1F3EE + n) * 60 for n in range(8)]}
    head = {**WRITE, "Content-Type": "application/json"}
    r = web.put("/api/staff/drafts/DEMO-003", content=json.dumps(draft).encode(), headers=head)
    assert r.status_code == 200 and r.json().items() >= draft.items()


def test_every_name_is_its_own_subject(web):
    """Names in other scripts have no plain id, and names that differ in accents or punctuation share one."""

    def add(number, name):
        url = f"/api/staff/drafts/DEMO-{number:03}"
        post(web, url, {"description": "d", "rights": "r", "subjects": [name]}, "PUT")
        r = post(web, f"{url}/publish", {"confirm": True})
        assert r.status_code == 200, (name, r.text)
        (subject,) = r.json()["subjects"]
        return subject

    names = ["서예", "다도", "আলপনা", "নকশি কাঁথা", "书法", "剪纸", "Lê", "Lé", "Arts & crafts", "Arts, crafts", "!!!"]
    made = {name: add(n, name) for n, name in enumerate(names, 1)}
    assert [s["label"] for s in made.values()] == names and len({s["id"] for s in made.values()}) == len(names)
    for n, (name, s) in enumerate(made.items(), 1):
        page = web.get(f"/api/connections/subject:{s['id']}").json()
        assert page["node"]["title"] == name and [x["id"] for x in page["neighbors"]] == [f"item:DEMO-{n:03}"]
    # Another case, or accents and letters typed in separate parts, is still the same name.
    parts = lambda name: unicodedata.normalize("NFD", name)  # noqa: E731
    for name, other in (("서예", parts("서예")), ("Lê", parts("LÊ")), ("Lé", "LÉ"), ("Arts & crafts", "arts & CRAFTS")):
        assert other != name and add(20, other) == made[name]
    # An id made from the name stays the same after a reset, in any order.
    post(web, "/api/staff/reset", {"confirm": True})
    for n, name in enumerate(reversed(names[:6]), 1):
        assert add(n, name) == made[name]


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


def test_household_rules_name_the_members_who_meet_them(web):
    rule = lambda field, op, value: {"field": field, "op": op, "value": value}  # noqa: E731
    old, korean, renter = rule("age", "gte", 65), rule("home_language", "eq", "ko"), rule("tenure", "eq", "rent")
    chinese, child = rule("home_language", "eq", "zh"), rule("age", "lt", 18)

    def rows(group="match", **spec):
        """What the page says about each household, beside its roster."""
        body = {"spec": {"unit": "households", **spec}, "group": group, "size": 25}
        found = post(web, "/api/staff/inspect", body).json()["rows"]
        assert found
        for r in found:
            people = web.get(f"/api/staff/households/{r['household_id']}").json()["members"]
            yield [f"{b['label']}: {b['value']}" for b in r["because"]], people

    def named(people, test):
        n = [str(m["member_no"]) for m in people if test(m)]
        return f"Member {n[0]} meets" if len(n) == 1 else f"Members {', '.join(n[:-1])} and {n[-1]} meet"

    for said, people in rows(match={"all": [old, korean]}):
        who = named(people, lambda m: m["age"] >= 65 and m["language"] == "Korean")
        assert said == [f"{who}: ages 65 and over, speaking Korean at home"]
    for said, people in rows(match={"all": [old]}, member="all"):
        assert said == ["Every applicable member meets: ages 65 and over"] and all(m["age"] >= 65 for m in people)
    for said, people in rows(match={"all": [old]}, member="reference"):
        assert said == ["The reference person meets: ages 65 and over"] and people[0]["age"] >= 65
    for said, people in rows(match={"none": [child]}):
        assert said == ["No member meets: under age 18"] and all(m["age"] >= 18 for m in people)
    # A nested group can be met by another member, and a household rule keeps its own words.
    for said, people in rows(match={"all": [renter, {"all": [old]}], "any": [korean, chinese]}):
        assert said[0] == "Owns or rents: Renter" and len(said) == 3
        assert said[1].startswith(named(people, lambda m: m["language"] in ("Korean", "Chinese")) + ": either speaking")
        assert said[2] == f"{named(people, lambda m: m['age'] >= 65)}: ages 65 and over"
    # The starting group shows its own rule, not the rule it is compared with.
    for said, people in rows("base", base={"all": [old]}, match={"all": [korean]}, measure="rate"):
        assert said == [f"{named(people, lambda m: m['age'] >= 65)}: ages 65 and over"]
    assert all(said == [] for said, _ in rows())  # no rule at all
    # Ancestry is the only list in the data. It explains a question about people too.
    one = {"spec": {"match": {"all": [rule("ancestry", "in", ["KOR"])]}}}
    for r in post(web, "/api/staff/inspect", one).json()["rows"]:
        assert r["because"] == [{"label": "Ancestry", "value": r["ancestry"]}] and "Korean" in r["ancestry"]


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


def test_report_words_follow_the_change(web):
    """A start at zero, no change at all and a fall. A change is never called "0.0"."""
    rows, first = [r.split(",") for r in base_rows()], {}
    for r in rows[1:]:
        if r[2] == "2020":
            first[r[0]] = [r[3], "0" if r[1] == "Queens" else r[4]]
        if r[2] in ("2020", "2022"):
            r[3:5] = first[r[0]]
    upload(web, "\n".join(map(",".join, rows)))
    assert post(web, f"{STAFF}/publish", {"confirm": True}).status_code == 200
    fall, same, rise = (web.get(f"/api/report?start={y}&end={y + 2}").json() for y in (2018, 2020, 2022))
    # 1,871,960 in 2018 and 1,935,182 - 528,000 in 2020.
    assert "fell by 2.3 percentage points from 2018, and the count fell by 464,778." in fall["summary"][1]
    assert same["summary"][1].startswith("The share stayed the same as in 2020, and the count stayed the same.")
    assert same["summary"][2].endswith("No county added people.")
    assert rise["spotlight"]["a0"] == 0 and rise["spotlight"]["change"] is None
    assert [moved(n, " points") for n in (0.04, -0.04, 0.05)] == [
        "rose by less than 0.1 points",
        "fell by less than 0.1 points",
        "rose by 0.1 points",
    ]


def test_nothing_private_is_logged_or_echoed(web, caplog):
    r = web.post("/api/analyze", json={"year": "SECRET-VALUE"}, headers=WRITE)
    assert r.status_code == 422 and "SECRET" not in r.text and "SECRET" not in caplog.text
    assert ORIGIN not in r.text
