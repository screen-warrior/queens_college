"""Calculations, checked against separately written SQL or small hand counts."""

from __future__ import annotations

import csv
import io
import itertools
import json
from threading import Lock

import pytest
from conftest import WRITE, publish

from atlas.fields import FIELDS, YEARS, can_group
from atlas.parse import COUNTRY, PEOPLE, parse
from atlas.presets import PRESETS
from atlas.routes import atlas_api

KR, YOUNG = {"field": "birth", "op": "eq", "value": "KR"}, {"field": "age", "op": "between", "value": [20, 25]}
PAY = {"field": "earnings", "op": "gte", "value": 50000}
BASE = "FROM person p JOIN household h USING(household_id) JOIN zone z USING(zone_no) JOIN person_finance f USING(person_id) WHERE h.year=2024 AND p.weight>0"
GROUP = " AND p.birth='KR' AND p.age BETWEEN 20 AND 25"


def one(db, sql, *a):
    return db.execute(sql, a).fetchone()[0]


def test_distribution(ask, db):
    r = ask(match={"all": [KR, YOUNG]})
    total = one(db, f"SELECT SUM(p.weight) {BASE}{GROUP}")
    assert r["total"]["matched"] == total and r["total"]["profiles"] == one(db, f"SELECT COUNT(*) {BASE}{GROUP}")
    assert abs(sum(x["value"] for x in r["rows"]) - 100) < 1e-9 and len(r["rows"]) == 62
    q = next(x for x in r["rows"] if x["g0"] == "36081")
    want = one(db, f"SELECT SUM(p.weight) {BASE}{GROUP} AND z.county_fips='36081'")
    assert q["matched"] == want and q["value"] == 100 * want / total and q["denominator"] == total


def test_rate_uses_each_county_population(ask, db):
    r = ask(match={"all": [KR, YOUNG]}, measure="rate")
    q = next(x for x in r["rows"] if x["g0"] == "36081")
    assert q["denominator"] == 2_400_000 and r["total"]["denominator"] == 21_200_000


def test_earnings_rate_keeps_unknown_out_of_the_denominator(ask, db):
    r = ask(base={"all": [KR, YOUNG]}, match={"all": [PAY]}, measure="rate", row=None)["total"]
    assert r["denominator"] == one(db, f"SELECT SUM(p.weight) {BASE}{GROUP} AND f.earnings IS NOT NULL")
    assert r["matched"] == one(db, f"SELECT SUM(p.weight) {BASE}{GROUP} AND f.earnings>=50000")
    assert (
        r["missing"] == one(db, f"SELECT COALESCE(SUM(p.weight),0) {BASE}{GROUP} AND f.earnings IS NULL")
        and r["inapplicable"] == 0
    )
    assert r["base"] == r["known"] + r["missing"]


def test_earnings_edges(ask, db):
    base = {"all": [{"field": "age", "op": "gte", "value": 16}]}
    said = {
        op: ask(base=base, match={"all": [{"field": "earnings", "op": op, "value": 50000}]}, measure="count", row=None)[
            "total"
        ]["matched"]
        for op in ("lt", "eq", "gt", "gte", "lte")
    }
    assert said["eq"] > 0 and said["gte"] == said["eq"] + said["gt"] and said["lte"] == said["eq"] + said["lt"]
    zero = ask(base=base, match={"all": [{"field": "earnings", "op": "eq", "value": 0}]}, measure="count", row=None)[
        "total"
    ]["matched"]
    gone = ask(base=base, match={"all": [{"field": "earnings", "op": "missing"}]}, measure="count", row=None)["total"][
        "matched"
    ]
    assert (
        zero > 0 and gone > 0 and gone == one(db, f"SELECT SUM(p.weight) {BASE} AND p.age>=16 AND f.earnings IS NULL")
    )


def test_children_are_not_applicable_for_earnings(ask, db):
    r = ask(match={"all": [PAY]}, measure="rate", row=None)["total"]
    assert r["inapplicable"] == one(db, f"SELECT SUM(p.weight) {BASE} AND p.age<16")
    groups = {x["g0"]: x["matched"] for x in ask(row="earnings_band", measure="count")["rows"]}
    assert groups["~na"] == r["inapplicable"] and groups["~unknown"] == r["missing"]


def test_exact_ages_and_cross_tab(ask):
    ages = ask(match={"all": [KR, YOUNG]}, row="county", col="age", measure="count")
    assert [c["g1"] for c in ages["colTotals"] if c["matched"]] == [20, 21, 22, 23, 24, 25]
    only = ask(match={"all": [KR, {"field": "age", "op": "eq", "value": 23}]}, measure="count")
    assert next(c for c in ages["colTotals"] if c["g1"] == 23)["matched"] == only["total"]["matched"]
    assert (
        sum(c["matched"] for c in ages["colTotals"])
        == sum(c["matched"] for c in ages["rowTotals"])
        == ages["total"]["matched"]
    )


def test_two_ancestries_count_one_person(ask, db):
    r = ask(match={"all": [{"field": "ancestry", "op": "in", "value": ["KOR", "CHN"]}]}, measure="count", row=None)[
        "total"
    ]
    assert r["matched"] == one(
        db,
        f"SELECT SUM(p.weight) {BASE} AND p.person_id IN (SELECT person_id FROM person_ancestry WHERE ancestry_code IN ('KOR','CHN'))",
    )
    single = [
        ask(match={"all": [{"field": "ancestry", "op": "in", "value": [c]}]}, measure="count", row=None)["total"][
            "matched"
        ]
        for c in ("KOR", "CHN")
    ]
    both = ask(
        match={"all": [{"field": "ancestry", "op": "in", "value": [c]} for c in ("KOR", "CHN")]},
        measure="count",
        row=None,
    )["total"]["matched"]
    assert both > 0 and sum(single) - both == r["matched"]


def test_all_any_and_exclude(ask, db):
    r = ask(
        match={
            "all": [YOUNG],
            "any": [KR, {"field": "ancestry", "op": "in", "value": ["KOR"]}],
            "none": [{"field": "employment", "op": "eq", "value": "employed"}],
        },
        measure="count",
        row=None,
    )["total"]
    want = f"""SELECT SUM(p.weight) {BASE} AND p.age BETWEEN 20 AND 25 AND p.employment<>'employed' AND (p.birth='KR' OR p.person_id IN (SELECT person_id FROM person_ancestry WHERE ancestry_code='KOR'))"""
    assert r["matched"] == one(db, want)


# One excluded rule, written every way the engine accepts. The answer must not depend on it.
EXCLUDE = {
    "rule": lambda r: {"none": [r]},
    "group": lambda r: {"none": [{"all": [r]}]},
    "one of a group": lambda r: {"none": [{"any": [r]}]},
}
INNER = {"inside a group": lambda r: {"all": [{"none": [r]}]}}


@pytest.mark.parametrize("shape", (EXCLUDE | INNER).values(), ids=EXCLUDE | INNER)
def test_excluding_a_rule_never_counts_people_who_were_not_asked(ask, db, shape):
    """Children have no earnings question, so leaving out high earners doesn't make them low earners."""
    want = lambda where: one(db, f"SELECT SUM(p.weight) {BASE} AND {where}")  # noqa: E731
    r = ask(match=shape(PAY), measure="rate", row=None)["total"]
    assert r["matched"] == want("p.age>=16 AND f.earnings<50000")
    assert r["denominator"] == want("p.age>=16 AND f.earnings IS NOT NULL")
    assert r["missing"] == want("p.age>=16 AND f.earnings IS NULL") and r["inapplicable"] == want("p.age<16")
    r = ask(match=shape({"field": "earnings", "op": "missing"}), measure="count", row=None)["total"]
    assert r["matched"] == want("p.age>=16 AND f.earnings IS NOT NULL") and r["inapplicable"] == want("p.age<16")
    only = {"all": [{"field": "age", "op": "lt", "value": 16}]}
    r = ask(base=only, match=shape(PAY), measure="rate", row=None)["total"]
    assert r["value"] is None and r["matched"] == r["denominator"] == 0 and r["inapplicable"] == r["base"] > 0


@pytest.mark.parametrize("shape", EXCLUDE.values(), ids=EXCLUDE)
def test_excluding_a_rule_never_counts_households_where_nobody_was_asked(ask, db, shape):
    """Only members born abroad have a year of arrival, and only renters have a rent share."""
    some = lambda what: (  # noqa: E731
        f"EXISTS(SELECT 1 FROM person p JOIN person_detail d USING(person_id) WHERE p.household_id=h.household_id AND p.birth<>'US' AND {what})"
    )
    want = lambda where: one(  # noqa: E731
        db,
        f"SELECT SUM(weight) FROM household h JOIN household_detail USING(household_id) WHERE year=2024 AND weight>0 AND {where}",
    )
    late, unknown = {"field": "arrival_year", "op": "gte", "value": 2010}, some("d.arrival_year IS NULL")
    recent, asked = some("d.arrival_year>=2010"), some("1")
    r = ask(unit="households", match=shape(late), measure="rate", row=None)["total"]
    assert r["inapplicable"] == want(f"NOT {asked}") and r["missing"] == want(f"NOT {recent} AND {unknown}")
    assert r["matched"] == want(f"{asked} AND NOT {recent} AND NOT {unknown}")
    r = ask(unit="households", match=INNER["inside a group"](late), measure="rate", row=None)["total"]
    earlier = some("d.arrival_year<2010")
    assert r["matched"] == want(earlier) and r["inapplicable"] == want(f"NOT {asked}")
    assert r["missing"] == want(f"NOT {earlier} AND {unknown}")
    r = ask(
        unit="households",
        match=shape({"field": "rent_share_pct", "op": "gte", "value": 30}),
        measure="rate",
        row=None,
    )["total"]
    assert r["matched"] == want("tenure='rent' AND rent_share_pct<30") and r["inapplicable"] == want("tenure='own'")


@pytest.mark.parametrize("shape", (EXCLUDE | INNER).values(), ids=EXCLUDE | INNER)
def test_start_with_keeps_people_an_excluded_question_does_not_apply_to(ask, db, shape):
    """A child is not an employed person. An unknown answer stays unknown."""
    r = ask(base=shape({"field": "employment", "op": "eq", "value": "employed"}), measure="count", row=None)["total"]
    assert r["matched"] == one(db, f"SELECT SUM(p.weight) {BASE} AND (p.age<16 OR p.employment<>'employed')")
    assert r["base_unknown"] == one(db, f"SELECT SUM(p.weight) {BASE} AND p.age>=16 AND p.employment IS NULL")


@pytest.mark.parametrize("unit", ["people", "households"])
def test_a_rule_and_its_exclusion_share_one_denominator(ask, unit):
    for key in ("education", "commute_minutes", "degree_field_1", "rent_share_pct", "prior_state_or_country"):
        f = next(f for f in FIELDS if f.key == key)
        rule = (
            {"field": key, "op": "eq", "value": f.codes[0][0]} if f.codes else {"field": key, "op": "gte", "value": 30}
        )
        a, b = (ask(unit=unit, match={k: [rule]}, measure="rate", row=None)["total"] for k in ("all", "none"))
        assert a["matched"] > 0 and b["matched"] > 0 and a["matched"] + b["matched"] == a["denominator"]
        assert [a[k] for k in ("denominator", "missing", "inapplicable")] == [
            b[k] for k in ("denominator", "missing", "inapplicable")
        ]


def test_household_counts_once(ask, db):
    spec = {
        "unit": "households",
        "base": {"all": [{"field": "tenure", "op": "eq", "value": "rent"}, {"field": "age", "op": "gte", "value": 65}]},
        "match": {"all": [{"field": "fixed_broadband", "op": "eq", "value": 0}]},
        "measure": "rate",
        "row": None,
    }
    r = ask(**spec)["total"]
    homes = "FROM household h JOIN household_detail d USING(household_id) WHERE year=2024 AND weight>0 AND tenure='rent' AND EXISTS(SELECT 1 FROM person p WHERE p.household_id=h.household_id AND age>=65)"
    assert r["denominator"] == one(db, f"SELECT SUM(weight) {homes} AND fixed_broadband IS NOT NULL")
    assert r["matched"] == one(db, f"SELECT SUM(weight) {homes} AND fixed_broadband=0")
    two = db.execute(
        "SELECT household_id FROM person JOIN household h USING(household_id) WHERE year=2024 AND h.weight>0 GROUP BY 1 HAVING SUM(age>=65)=2 LIMIT 1"
    ).fetchone()
    assert two  # households with two qualifying members exist, so the equality above proves single counting


def fewer_households_than_people(ask, match):
    people, homes = (
        {r["g0"]: r["matched"] for r in ask(unit=u, match=match, measure="count", row="county")["rows"]}
        for u in ("people", "households")
    )
    return all((homes.get(c) or 0) <= n for c, n in people.items()) and sum(homes.values()) > 0


GROUPS = {
    "korea-20-25": [
        {"field": "birth", "op": "eq", "value": "KR"},
        {"field": "age", "op": "between", "value": [20, 25]},
    ],
    "aapi": [{"field": "aapi", "op": "eq", "value": 1}],
    "one-age": [{"field": "age", "op": "eq", "value": 34}],
    "one-per-household": [{"field": "relationship_to_reference", "op": "eq", "value": "reference"}],
    "earners": [{"field": "earnings", "op": "gte", "value": 50000}],
    "language": [{"field": "home_language", "op": "eq", "value": "zh"}, {"field": "age", "op": "gte", "value": 65}],
}


@pytest.mark.parametrize("rules", GROUPS.values(), ids=GROUPS)
def test_households_never_outnumber_the_people_in_them(ask, rules):
    assert fewer_households_than_people(ask, {"all": rules})


def test_same_member_must_meet_both_conditions(ask, db):
    r = ask(
        unit="households",
        match={
            "all": [{"field": "age", "op": "gte", "value": 65}, {"field": "home_language", "op": "eq", "value": "ko"}]
        },
        measure="count",
        row=None,
    )["total"]
    same = one(
        db,
        "SELECT SUM(weight) FROM household h WHERE year=2024 AND EXISTS(SELECT 1 FROM person p WHERE p.household_id=h.household_id AND age>=65 AND home_language='ko')",
    )
    loose = one(
        db,
        "SELECT SUM(weight) FROM household h WHERE year=2024 AND EXISTS(SELECT 1 FROM person p WHERE p.household_id=h.household_id AND age>=65) AND EXISTS(SELECT 1 FROM person p WHERE p.household_id=h.household_id AND home_language='ko')",
    )
    assert r["matched"] == same < loose
    split = ask(
        unit="households",
        match={
            "all": [
                {"all": [{"field": "age", "op": "gte", "value": 65}]},
                {"all": [{"field": "home_language", "op": "eq", "value": "ko"}]},
            ]
        },
        measure="count",
        row=None,
    )["total"]
    assert split["matched"] == loose


def test_member_rules(ask, db):
    adult = {"all": [{"field": "age", "op": "gte", "value": 18}]}
    got = {
        m: ask(unit="households", match=adult, member=m, measure="count", row=None)["total"]["matched"]
        for m in ("any", "all", "reference")
    }
    assert got["all"] == one(
        db,
        "SELECT SUM(weight) FROM household h WHERE year=2024 AND NOT EXISTS(SELECT 1 FROM person p WHERE p.household_id=h.household_id AND age<18)",
    )
    assert got["any"] == got["reference"] == one(db, "SELECT SUM(weight) FROM household WHERE year=2024")
    kids = ask(
        unit="households", match={"none": [{"field": "age", "op": "lt", "value": 18}]}, measure="count", row=None
    )["total"]["matched"]
    assert kids == got["all"]


def test_weighted_median_by_hand(ask, db):
    r = ask(
        base={"all": [{"field": "employment", "op": "eq", "value": "employed"}]},
        row="industry",
        measure="median",
        metric="earnings",
    )
    for row in r["rows"]:
        if row["g0"] in ("~na", "~unknown"):
            continue
        vals = db.execute(
            f"SELECT f.earnings,p.weight {BASE} AND p.employment='employed' AND f.earnings IS NOT NULL AND (SELECT industry FROM person_detail d WHERE d.person_id=p.person_id)=? ORDER BY 1",
            (row["g0"],),
        ).fetchall()
        half, run = sum(w for _, w in vals) / 2, 0
        median = next(v for v, w in vals if (run := run + w) >= half)
        assert row["value"] == median and row["denominator"] is None


@pytest.mark.parametrize("i", range(6))
def test_saved_examples_run_everywhere(ask, web, i):
    name, spec, _ = PRESETS[i]
    r = ask(**spec)
    assert r["total"]["profiles"] > 0 and any(x["value"] for x in r["rows"]), name
    m = ask("/api/analyze/map", **spec)
    if spec["measure"] != "median":
        assert sum(z[1] for z in m["zones"]) == m["total"]["matched"] == r["total"]["matched"]
        assert sum(c["matched"] for c in m["counties"]) == m["total"]["matched"]
    assert len(ask("/api/analyze/trend", **spec)["points"]) == 6
    out = web.get("/api/analyze/export.csv", params={"q": json.dumps(spec)})
    rows = list(csv.reader(io.StringIO(out.text.lstrip("\ufeff"))))
    assert out.status_code == 200 and any("Synthetic data" in " ".join(x) for x in rows)
    if spec["measure"] != "median":
        assert rows[-1][0] == "Total" and str(r["total"]["matched"]) in rows[-1]


def test_layers_never_change_a_result(ask):
    spec = PRESETS[4][1]
    assert ask(**{**spec, "layers": []})["rows"] == ask(**{**spec, "layers": ["organizations", "jobs"]})["rows"]


@pytest.mark.parametrize("name", ["rent", "language", "cellular"])
def test_a_theme_color_means_the_same_in_every_year(web, name):
    years = {y: web.get(f"/api/layers/theme/{name}?year={y}").json() for y in YEARS}
    every = years[2014]["every"]
    assert len(every) == 372 and all(t["every"] == every for t in years.values())
    assert every == [r["value"] for t in years.values() for r in t["rows"]]  # the values that are drawn, no others


def test_a_publication_renews_theme_colors(web):
    theme = lambda y=2024: web.get(f"/api/layers/theme/language?year={y}").json()  # noqa: E731
    old = theme()
    publish(web)
    new = theme(2014)
    assert new["release"]["release_no"] == old["release"]["release_no"] + 1 and new["every"] != old["every"]
    assert new["every"][:310] == old["every"][:310]  # only the 2024 snapshot was corrected


def test_a_theme_never_mixes_two_releases(web, monkeypatch):
    real, turn, count = atlas_api.release, Lock(), itertools.count()

    def release(db):
        with turn:
            if next(count) == 3:  # three years are read before the publication, three after it
                publish(web)
            return real(db)

    monkeypatch.setattr(atlas_api, "release", release)
    theme = web.get("/api/layers/theme/language?year=2014").json()
    monkeypatch.undo()
    assert theme == web.get("/api/layers/theme/language?year=2014").json()


@pytest.mark.parametrize("f", FIELDS, ids=lambda f: f.key)
def test_every_field_can_be_used(ask, f):
    unit = "people" if f.unit != "household" else "households"
    op = (
        {"op": "between", "value": [f.lo, f.hi]}
        if f.kind == "number"
        else {"op": "in", "value": ["36081"] if f.key == "county" else [f.codes[0][0]]}
    )
    r = ask(unit=unit, match={"all": [{"field": f.key, **op}]}, measure="count", row=None)
    assert r["total"]["scope"] > 0
    if can_group(f):
        rows = ask(unit=unit, row=f.key, measure="count")["rows"]
        assert sum(x["matched"] or 0 for x in rows) <= rows[0]["scope"] * 0 + r["total"]["scope"]
        assert not f.sensitive or all(x["matched"] is None or x["profiles"] >= 5 or x["profiles"] == 0 for x in rows)
    if f.is_metric:
        assert ask(unit=unit, row=None, measure="median", metric=f.key)["total"]["value"] is not None


@pytest.mark.parametrize(
    "words,rules",
    {
        "people born in South Korea or China": {"all": [{"field": "birth", "op": "in", "value": ["KR", "CN"]}]},
        "people speaking English: well, not well or not at all": {
            "all": [{"field": "english_proficiency", "op": "in", "value": ["well", "not_well", "not_at_all"]}]
        },
        # Two of these values hold an "or" of their own.
        "people with education of secondary or less, some college or associate, or bachelor’s degree": {
            "all": [{"field": "education", "op": "in", "value": ["secondary", "some_college", "bachelor"]}]
        },
        "people who arrived in 2010 or later": {"all": [{"field": "arrival_year", "op": "gte", "value": 2010}]},
        "people not earning at least $50,000 a year": {"none": [PAY]},
        "people born in South Korea, but not employed or those who arrived before 2010": {
            "all": [KR],
            "none": [
                {"field": "employment", "op": "eq", "value": "employed"},
                {"field": "arrival_year", "op": "lt", "value": 2010},
            ],
        },
        "households with no member earning at least $50,000 a year": {"none": [PAY]},
        "households with any member born in South Korea, but with no member earning at least $50,000 a year": {
            "all": [KR],
            "none": [PAY],
        },
    }.items(),
)
def test_rules_read_as_plain_words(ask, words, rules):
    r = ask(unit=words.split()[0], match=rules, measure="rate", row=None)
    assert r["text"]["title"] == f"Share of {words}"


RENTS, BURDEN = {"field": "tenure", "op": "eq", "value": "rent"}, {"field": "rent_share_pct", "op": "gte", "value": 30}


@pytest.mark.parametrize(
    "words,spec",
    {
        "households in renter homes spending at least 30% of income on rent": {
            "base": {"all": [RENTS]},
            "match": {"all": [BURDEN]},
        },
        # A household's own rules come first, whichever was chosen first. Only the rest is about a member.
        "households in renter homes, with any member born in South Korea, ages 20 through 25": {
            "match": {"all": [KR, RENTS, YOUNG]}
        },
        "households of at least 4, with any member either born in South Korea or ages 20 through 25": {
            "match": {"all": [{"field": "household_size", "op": "gte", "value": 4}], "any": [KR, YOUNG]}
        },
        "households either in renter homes or of at least 4": {
            "match": {"any": [RENTS, {"field": "household_size", "op": "gte", "value": 4}]}
        },
        "households with any member born in South Korea, with any member ages 20 through 25": {
            "match": {"all": [KR, {"all": [YOUNG]}]}
        },
        "households not in renter homes, but with no member earning at least $50,000 a year": {
            "match": {"none": [PAY, RENTS]}
        },
    }.items(),
)
def test_household_rules_come_before_the_rules_about_a_member(ask, words, spec):
    assert ask(unit="households", **spec, measure="rate", row=None)["text"]["title"] == f"Share of {words}"


@pytest.mark.parametrize(
    "spec,words",
    [
        ({"match": {"all": [{"field": "salary; DROP TABLE person", "op": "eq", "value": 1}]}}, "no field"),
        ({"match": {"all": [{"field": "age", "op": "between", "value": [25, 20]}]}}, "must not be larger"),
        ({"match": {"all": [{"field": "birth", "op": "eq", "value": "KR' OR 1=1"}]}}, "that option"),
        ({"match": {"all": [{"field": "birth", "op": "gte", "value": "KR"}]}}, "comparison"),
        ({"row": "ancestry"}, "group"),
        ({"row": "earnings"}, "group"),
        ({"row": "age", "col": "age"}, "two different"),
        ({"unit": "households", "row": "age"}, "describes a person"),
        ({"measure": "median", "metric": "birth"}, "numeric"),
        ({"unit": "households", "measure": "median", "metric": "earnings"}, "belongs to a person"),
    ],
)
def test_unsupported_questions_explain_themselves(ask, spec, words):
    assert words in ask(ok=422, **spec)["error"]


def test_unknown_parts_are_refused(ask):
    for bad in (
        {"year": 2023},
        {"v": 2},
        {"surprise": 1},
        {"counties": ["09001"]},
        {"dataset": "v3"},
        {"measure": "sum"},
    ):
        ask(ok=422, **bad)


def test_empty_and_sparse(ask):
    none = ask(match={"all": [KR, {"field": "age", "op": "gt", "value": 109}]})
    assert (
        none["total"]["matched"] == 0
        and none["total"]["value"] is None
        and all(r["value"] is None for r in none["rows"])
    )
    thin = ask(match={"all": [KR, YOUNG]})
    flags = [r["sparse"] for r in thin["rows"]]
    assert any(flags) and flags == sorted(flags)  # thin groups rank after the rest


def test_compare_only_subtracts_compatible_percentages(web):
    a = {"match": {"all": [YOUNG]}, "measure": "rate"}
    go = lambda b: web.post("/api/analyze/compare", json={"a": a, "b": b}, headers=WRITE).json()  # noqa: E731
    r = go({**a, "year": 2014})
    assert r["compatible"] and r["changed"] == ["year"] and len(r["differences"]) == 62
    d = r["differences"][0]
    assert d["points"] == d["b"] - d["a"]
    for b in (
        {**a, "unit": "households"},
        {**a, "measure": "count"},
        {**a, "base": {"all": [KR]}},
        {**a, "row": "education"},
    ):
        r = go(b)
        assert not r["compatible"] and r["why"] and r["differences"] is None


def test_saved_analyses_round_trip(web):
    spec = {"match": {"all": [KR, YOUNG]}, "year": 2018}
    made = web.post("/api/analyses", json={"name": " Mine ", "spec": spec}, headers=WRITE).json()
    assert made["name"] == "Mine" and made["spec"]["year"] == 2018
    assert web.patch(f"/api/analyses/{made['id']}", json={"name": "Renamed"}, headers=WRITE).json()["name"] == "Renamed"
    assert len(web.get("/api/analyses").json()["analyses"]) == 7
    assert web.delete(f"/api/analyses/{made['id']}", headers=WRITE).status_code == 200
    assert web.delete(f"/api/analyses/{made['id']}", headers=WRITE).status_code == 404
    assert web.post("/api/analyses", json={"name": "  ", "spec": spec}, headers=WRITE).status_code == 422


@pytest.mark.parametrize(
    "text,check",
    [
        (
            "Where do people born in South Korea ages 20 through 25 live?",
            lambda r: r["spec"]["match"]["all"] == [KR, YOUNG] and not r["ask"],
        ),
        (
            "Where do South Korean people aged 23 live in 2020?",
            lambda r: r["ask"][0]["id"] == "origin" and len(r["ask"][0]["options"]) == 2 and r["spec"]["year"] == 2020,
        ),
        (
            "What share of people born in India earn at least $75,000?",
            lambda r: r["spec"]["match"]["all"] == [{"field": "earnings", "op": "gte", "value": 75000}]
            and r["spec"]["measure"] == "rate",
        ),
        ("What percentage of people born in China earn more?", lambda r: any(a["id"] == "amount" for a in r["ask"])),
        ("People born in Japan in Brooklyn", lambda r: r["spec"]["counties"] == ["36047"]),
        ("left-handed people born in Nepal", lambda r: "handed" in r["unused"]),
        (
            "Korean ancestry ages 65 and over in Queens",
            lambda r: r["spec"]["counties"] == ["36081"] and r["spec"]["match"]["all"][0]["field"] == "ancestry",
        ),
        ("Where do people live in 2021?", lambda r: r["ask"][0]["id"] == "year"),
    ],
)
def test_plain_questions(web, text, check):
    r = web.post("/api/parse", json={"text": text}, headers=WRITE).json()
    assert check(r), r


@pytest.mark.parametrize(
    "text,word",
    [
        ("How many people not born in South Korea live in Queens?", "not"),
        ("People born in Nepal who aren’t employed", "aren’t"),
        ("People born in Nepal who don't live in Kings", "don't"),
        ("Which people have no home internet?", "no"),
        ("People born in Japan who never married", "never"),
        ("People born in India without a degree", "without"),
        ("Everyone except people born in India", "except"),
        ("People born in India excluding Queens", "excluding"),
        ("Exclude people born in India", "Exclude"),
        ("Where do people other than Koreans live?", "other than"),
        ("Where do non-Korean people live?", "non-Korean"),
    ],
)
def test_the_reader_stops_at_words_that_leave_people_out(web, text, word):
    """Reading past the word would build the opposite question."""
    r = web.post("/api/parse", json={"text": text}, headers=WRITE).json()
    assert [a["options"] for a in r["ask"]] == [[]] and f"“{word}”" in r["ask"][0]["question"]
    assert not r["spec"]["base"] and not r["spec"]["match"] and not r["spec"]["counties"]


def test_the_reader_still_reads_every_name_it_knows(db):
    counties = dict(db.execute("SELECT fips,name FROM county").fetchall())
    for name, code in COUNTRY.items():
        assert parse(f"People born in {name}", counties)["spec"]["match"]["all"][0]["value"] == code
    for name, code in PEOPLE.items():
        assert parse(f"People with {name} ancestry", counties)["spec"]["match"]["all"][0]["value"] == [code]
    # "New York" is also the state, and the reader drops the full stop in "St. Lawrence".
    for fips, name in counties.items():
        if name not in ("New York", "St. Lawrence"):
            assert parse(f"People born in Japan in {name} County", counties)["spec"]["counties"] == [fips]


def test_combinations_agree_with_each_other(ask):
    """Any split of the same question adds back to the same total."""
    for row, col, year in itertools.product(
        ("education", "tenure"), ("sex_as_collected", "age_group"), (YEARS[0], YEARS[-1])
    ):
        r = ask(match={"all": [KR]}, row=row, col=col, year=year, measure="count")
        assert sum(x["matched"] for x in r["rows"]) == r["total"]["matched"]
