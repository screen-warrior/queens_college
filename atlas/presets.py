"""The six saved questions every reviewer can open. They run through the same engine as any other query."""

KR = {"field": "birth", "op": "eq", "value": "KR"}
YOUNG = {"field": "age", "op": "between", "value": [20, 25]}
RENTER = {"field": "tenure", "op": "eq", "value": "rent"}


def spec(**kw) -> dict:
    return {
        "v": 1,
        "dataset": "expanded",
        "year": 2024,
        "unit": "people",
        "counties": [],
        "base": {},
        "match": {},
        "row": "county",
        "col": None,
        "measure": "distribution",
        "metric": None,
        "member": "any",
        "order": "value",
        "view": "split",
        "layers": [],
    } | kw


PRESETS = [
    (
        "Where do people born in South Korea, ages 20–25, live?",
        spec(match={"all": [KR, YOUNG]}),
        "Switch to Earnings within this group to see the share earning at least $50,000.",
    ),
    (
        "Rent burden among Korean-ancestry renters, ages 20–25",
        spec(
            base={"all": [{"field": "ancestry", "op": "in", "value": ["KOR"]}, YOUNG, RENTER]},
            match={"all": [{"field": "rent_share_pct", "op": "gte", "value": 30}]},
            measure="rate",
        ),
        "People are counted once each. Households with no computable ratio are shown as unknown.",
    ),
    (
        "Older renter households without fixed broadband",
        spec(
            unit="households",
            base={"all": [RENTER, {"field": "age", "op": "gte", "value": 65}]},
            match={"all": [{"field": "fixed_broadband", "op": "eq", "value": 0}]},
            measure="rate",
        ),
        "Each household counts once, even when two members are 65 or over.",
    ),
    (
        "Median earnings by industry for computing graduates",
        spec(
            base={
                "all": [
                    {"field": "employment", "op": "eq", "value": "employed"},
                    {"field": "degree_field_1", "op": "eq", "value": "computing"},
                    {"field": "age", "op": "between", "value": [25, 64]},
                    {"field": "hours_week", "op": "gte", "value": 35},
                    {"field": "weeks_year", "op": "gte", "value": 48},
                ]
            },
            row="industry",
            measure="median",
            metric="earnings",
            view="bars",
        ),
        "Full-time, full-year workers ages 25–64. The middle weighted value, not an average.",
    ),
    (
        "Where fewer residents speak English very well, beside listed services",
        spec(
            base={"all": [{"field": "age", "op": "gte", "value": 5}]},
            match={"all": [{"field": "english_proficiency", "op": "in", "value": ["well", "not_well", "not_at_all"]}]},
            measure="rate",
            layers=["organizations"],
        ),
        "The service layer never changes the resident percentage. A listing doesn’t show use or capacity.",
    ),
    (
        "Queens and Kings, ages 65 and over, across snapshots",
        spec(
            counties=["36047", "36081"],
            match={"all": [{"field": "age", "op": "gte", "value": 65}]},
            measure="rate",
            view="trend",
            layers=["history"],
        ),
        "Read the trend beside dated archive objects. The archive doesn’t explain the numbers.",
    ),
]
