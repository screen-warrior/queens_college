"""The generated population: totals, rosters, universes and every added field."""

from __future__ import annotations

import csv
import json
import re
import sqlite3

import pytest

from atlas import fields as F
from atlas.build import SIZES
from atlas.config import ROOT
from atlas.generate import inside

ALIASES = "person p JOIN household h USING(household_id) JOIN person_finance f USING(person_id) JOIN person_detail d USING(person_id) JOIN household_detail hd ON hd.household_id=h.household_id"
ADDED = [f for f in F.FIELDS if f.stage in (1, 2)]


def one(db, sql, *a):
    return db.execute(sql, a).fetchone()[0]


def test_counts_match_the_small_configuration(db):
    people, zones = SIZES["small"]
    assert one(db, "SELECT COUNT(*) FROM person") == people
    assert one(db, "SELECT COUNT(*) FROM zone") == zones
    assert one(db, "SELECT COUNT(*) FROM zone_year") == zones * 6
    assert [
        one(db, f"SELECT COUNT(*) FROM {t}") for t in ("county", "observation", "organization", "item", "exhibit")
    ] == [62, 372, 500, 500, 25]


def test_catalog_has_the_requested_fields():
    assert len(ADDED) == 60 and sum(f.stage == 1 for f in ADDED) == 20 and len(F.FIELDS) >= 80
    assert {f.key for f in ADDED} == set(F.CATALOG_BY_KEY)


def test_supplied_county_rows_are_unchanged(db):
    with (ROOT / "fixtures" / "published-v1.csv").open(encoding="utf-8", newline="") as fh:
        rows = list(csv.DictReader(fh))
    assert len(rows) == 186
    for r in rows:
        assert tuple(
            db.execute(
                "SELECT total_residents,aapi_residents FROM observation WHERE county_fips=? AND year=?",
                (r["county_fips"], int(r["year"])),
            ).fetchone()
        ) == (int(r["total_residents"]), int(r["aapi_residents"]))


def test_weights_add_up_by_area_and_county(db):
    assert not db.execute("""SELECT 1 FROM (SELECT h.zone_no,h.year,SUM(p.weight*p.aapi) a,SUM(p.weight*(1-p.aapi)) b FROM person p JOIN household h USING(household_id) GROUP BY 1,2) s
        JOIN zone_year y USING(zone_no,year) WHERE s.a<>y.n_aapi OR s.b<>y.n_other""").fetchall()
    assert not db.execute(
        "SELECT 1 FROM (SELECT zone_no,year,SUM(weight) w FROM household GROUP BY 1,2) s JOIN zone_year y USING(zone_no,year) WHERE s.w<>y.n_households"
    ).fetchall()
    assert not db.execute("""SELECT 1 FROM observation o JOIN (SELECT county_fips,year,SUM(n_aapi) a,SUM(n_other) b,SUM(n_households) h FROM zone_year JOIN zone USING(zone_no) GROUP BY 1,2) s USING(county_fips,year)
        WHERE a<>aapi_residents OR a+b<>total_residents OR h<>total_households""").fetchall()


def test_household_weights_fit_the_people_in_them(db):
    """Otherwise a question could find more households than people, which happened before this rule."""
    assert not db.execute(
        "SELECT 1 FROM household h JOIN (SELECT household_id,MIN(weight) w FROM person GROUP BY 1) p USING(household_id) WHERE h.weight<>p.w"
    ).fetchall()
    homes, people = db.execute(
        "SELECT SUM(total_households),SUM(total_residents) FROM observation WHERE year=2024"
    ).fetchone()
    assert 2.2 < people / homes < 3.2
    alone = "FROM person p JOIN household h USING(household_id) WHERE h.year=2024 AND h.household_size=1"
    assert one(db, f"SELECT SUM(p.weight) {alone}") == one(db, f"SELECT SUM(h.weight) {alone}")
    # The two don't multiply out exactly, because AAPI and other members of one household can weigh differently.
    for size, people, homes in db.execute(
        "SELECT h.household_size,SUM(p.weight),(SELECT SUM(weight) FROM household x WHERE x.year=2024 AND x.household_size=h.household_size) FROM person p JOIN household h USING(household_id) WHERE h.year=2024 GROUP BY 1 HAVING COUNT(DISTINCT h.household_id)>100"
    ).fetchall():
        assert size <= people / homes < size * 1.15


def test_rosters_are_consistent(db):
    assert (
        one(
            db,
            "SELECT COUNT(*) FROM (SELECT household_id FROM person GROUP BY 1 HAVING SUM(relationship='reference')<>1 OR SUM(relationship='spouse')>1)",
        )
        == 0
    )
    assert (
        one(
            db,
            "SELECT COUNT(*) FROM household h WHERE household_size<>(SELECT COUNT(*) FROM person p WHERE p.household_id=h.household_id)",
        )
        == 0
    )
    pair = "FROM person r JOIN person k ON k.household_id=r.household_id WHERE r.relationship='reference' AND "
    assert one(db, f"SELECT COUNT(*) {pair} k.relationship='child' AND r.age-k.age<18") == 0
    assert one(db, f"SELECT COUNT(*) {pair} k.relationship='parent' AND k.age-r.age<18") == 0
    assert one(db, f"SELECT COUNT(*) {pair} k.relationship='grandchild' AND r.age-k.age<36") == 0
    assert (
        one(db, "SELECT COUNT(*) FROM person WHERE relationship IN ('reference','spouse','roommate') AND age<18") == 0
    )
    assert one(db, "SELECT COUNT(DISTINCT household_type) FROM household_detail") == 7


def test_flags_match_the_roster(db):
    assert (
        one(
            db,
            "SELECT COUNT(*) FROM household_detail d WHERE presence_65_plus<>(SELECT MAX(age>=65) FROM person p WHERE p.household_id=d.household_id)",
        )
        == 0
    )
    assert (
        one(
            db,
            "SELECT COUNT(*) FROM household_detail d WHERE presence_under_18<>(SELECT MAX(age<18) FROM person p WHERE p.household_id=d.household_id)",
        )
        == 0
    )


def test_money_rules(db):
    assert one(db, "SELECT COUNT(*) FROM person_finance WHERE earnings<>annual_wages+self_employment_income") == 0
    assert (
        one(
            db,
            "SELECT COUNT(*) FROM person JOIN person_finance USING(person_id) WHERE age<16 AND COALESCE(earnings,personal_income,annual_wages) IS NOT NULL",
        )
        == 0
    )
    assert (
        one(db, "SELECT COUNT(*) FROM person_finance WHERE earnings=0") > 0
        and one(db, "SELECT COUNT(*) FROM person_finance WHERE self_employment_income<0") > 0
    )
    assert one(db, "SELECT COUNT(*) FROM person_finance WHERE earnings=50000") > 0
    assert (
        one(
            db,
            "SELECT COUNT(*) FROM household h WHERE household_income IS NOT NULL AND household_income<>(SELECT SUM(COALESCE(personal_income,0)) FROM person p JOIN person_finance f USING(person_id) WHERE p.household_id=h.household_id)",
        )
        == 0
    )


def test_featured_group_exists_with_variety(db):
    assert (
        one(
            db,
            "SELECT COUNT(DISTINCT p.age) FROM person p JOIN household h USING(household_id) WHERE year=2024 AND birth='KR' AND age BETWEEN 20 AND 25",
        )
        == 6
    )
    assert (
        one(
            db,
            "SELECT COUNT(*) FROM person p JOIN person_ancestry a USING(person_id) WHERE ancestry_code='KOR' AND birth='US'",
        )
        > 0
    )
    assert one(db, "SELECT MAX(n) FROM (SELECT COUNT(*) n FROM person_ancestry GROUP BY person_id)") == 2
    assert one(db, "SELECT COUNT(*) FROM person WHERE weight=0") >= 0


@pytest.mark.parametrize("f", ADDED, ids=lambda f: f.key)
def test_added_field(db, f):
    """Populated, inside its stated universe, with valid values and genuine unknowns kept apart."""
    uni = f.universe or "1"
    filled, outside = db.execute(
        f"SELECT SUM({f.sql} IS NOT NULL),SUM({f.sql} IS NOT NULL AND NOT COALESCE(({uni}),0)) FROM {ALIASES}"
    ).fetchone()
    assert filled > 0 and outside == 0
    assert f.help and f.label and f.coverage and f.acs
    if f.kind == "number":
        lo, hi = db.execute(f"SELECT MIN({f.sql}),MAX({f.sql}) FROM {ALIASES}").fetchone()
        assert lo < hi and all(isinstance(v, int) for v in (lo, hi))
        assert lo >= (-10000 if f.key == "self_employment_income" else 0)
    else:
        found = {r[0] for r in db.execute(f"SELECT DISTINCT {f.sql} FROM {ALIASES} WHERE {f.sql} IS NOT NULL")}
        assert found == {c for c, _ in f.codes}
    always = {
        "relationship_to_reference",
        "household_size",
        "multigenerational",
        "household_type",
        "presence_under_18",
        "presence_65_plus",
    }
    unknown = one(db, f"SELECT SUM({f.sql} IS NULL AND COALESCE(({uni}),0)) FROM {ALIASES}")
    assert (unknown == 0) if f.key in always else unknown > 0


def test_main_fields_name_a_possible_future_source():
    """The dictionary and the guide to real Census data give the same survey codes."""
    guide = (ROOT / "docs" / "census-handoff.md").read_text(encoding="utf-8")
    main = {f.key: re.findall(r"[A-Z][A-Z0-9]{2,}", f.acs) for f in F.FIELDS if f.stage == 0}
    assert len(main) == 12 and main["birth"] == ["POBP"] and main["aapi"] == ["RACASN", "RACNH", "RACPI"]
    for key, codes in main.items():
        assert codes and all(f"`{c}`" in guide for c in codes), key


def test_points_fall_inside_their_counties(db):
    import numpy as np

    shapes = {
        f["properties"]["fips"]: f["geometry"]
        for f in json.loads((ROOT / "fixtures" / "ny-counties.geojson").read_text(encoding="utf-8"))["features"]
    }
    assert set(shapes) == {r[0] for r in db.execute("SELECT fips FROM county")} and len(shapes) == 62
    for table in ("zone", "site", "facility", "stop", "place"):
        for fips, shape in shapes.items():
            pts = np.array([tuple(r) for r in db.execute(f"SELECT lon,lat FROM {table} WHERE county_fips=?", (fips,))])
            assert not len(pts) or inside(shape, pts[:, 0], pts[:, 1]).all(), (table, fips)


def test_directory_keeps_unknown_apart(db):
    assert one(db, "SELECT COUNT(*) FROM offering WHERE languages_known=0") > 0
    assert (
        one(
            db,
            "SELECT COUNT(*) FROM offering o WHERE languages_known=0 AND EXISTS(SELECT 1 FROM offering_language l WHERE l.offering_id=o.offering_id)",
        )
        == 0
    )
    assert one(db, "SELECT COUNT(*) FROM site WHERE step_free='unknown'") > 0


def test_directory_text_names_each_service_once(db):
    services = {}
    for org, label in db.execute(
        "SELECT DISTINCT org_id,v.label FROM site JOIN offering USING(site_id) JOIN service v USING(service_id)"
    ):
        services.setdefault(f"organization:{org}", []).append(label.lower())
    texts = dict(db.execute("SELECT doc_id,lower(body) FROM catalog WHERE kind='organization'").fetchall())
    assert len(services) == len(texts) == 500
    assert all(texts[org].count(s) == 1 for org, some in services.items() for s in some)
    # A sentence that names one of three services: the other two follow, set apart.
    mine = sqlite3.connect(":memory:")
    db.backup(mine)
    org, some = next((o, s) for o, s in services.items() if len(s) == 3)
    mine.execute("UPDATE organization SET about=? WHERE org_id=?", (f"It lists {some[1]}.", org.split(":")[1]))
    first, rest = mine.execute("SELECT lower(body) FROM catalog WHERE doc_id=?", (org,)).fetchone()[0].split("\n")
    assert first == f"it lists {some[1]}." and sorted(rest.split(", ")) == sorted([some[0], some[2]])
    mine.close()


def test_a_and_an_follow_the_sound(db):
    from atlas.archive_build import article

    for right in (
        "an evening cook",
        "an hour",
        "an honor",
        "an usher",
        "an unidentified maker",
        "an umbrella",
        "a one-page note",
        "a university",
        "a used book",
        "a European map",
        "a utility worker",
        "a younger sister",
        "a house",
    ):
        assert article(right.split(" ", 1)[1]) == right
    seen = 0
    for table in ("item", "exhibit", "organization"):
        for row in db.execute(f"SELECT * FROM {table}"):
            for text in (t for t in row if isinstance(t, str)):
                # “Side A is slow” names a side of a tape.
                for a, word in re.findall(r"(?<!Side )\b([Aa]n?) ([\w’-]+)", text):
                    seen += 1
                    assert article(word) == f"{a.lower()} {word}", text
    assert seen > 1000


def test_same_seed_same_data(small, tmp_path, db):
    from atlas.build import build

    build(tmp_path, "small", log=lambda *_: None)
    again = sqlite3.connect(tmp_path / "atlas.sqlite")
    for q in (
        "SELECT SUM(person_id*weight*(age+1)) FROM person",
        "SELECT SUM(earnings) FROM person_finance",
        "SELECT group_concat(name) FROM organization",
        "SELECT SUM(lon) FROM zone",
    ):
        assert again.execute(q).fetchone()[0] == one(db, q)
    again.close()
