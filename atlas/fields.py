"""The data dictionary. Every control, filter, grouping and SQL column comes from here.

A field's `universe` is a SQL test for who the question applies to. A NULL value inside the
universe is "unknown". A NULL value outside it is "not applicable". The two never merge.

Table aliases used in SQL: p person, f person_finance, d person_detail, h household,
hd household_detail, z zone.
"""

from __future__ import annotations

import json
import re
from dataclasses import dataclass
from functools import cache
from pathlib import Path
from typing import Literal

Unit = Literal["person", "household", "area"]
Codes = tuple[tuple[str | int, str], ...]
YEARS = (2014, 2016, 2018, 2020, 2022, 2024)

CATALOG = json.loads((Path(__file__).parent / "content" / "fields60.json").read_text(encoding="utf-8"))["fields"]
CATALOG_BY_KEY = {row["key"]: row for row in CATALOG}

YES_NO: Codes = ((1, "Yes"), (0, "No"))

BIRTHPLACE: Codes = (
    ("US", "United States"),
    ("KR", "South Korea"),
    ("CN", "China"),
    ("IN", "India"),
    ("JP", "Japan"),
    ("PH", "Philippines"),
    ("VN", "Vietnam"),
    ("BD", "Bangladesh"),
    ("PK", "Pakistan"),
    ("NP", "Nepal"),
    ("WS", "Samoa"),
    ("OTHER", "Other birthplace"),
)
ANCESTRY: Codes = (
    ("KOR", "Korean"),
    ("CHN", "Chinese"),
    ("IND", "Indian"),
    ("JPN", "Japanese"),
    ("FIL", "Filipino"),
    ("VIE", "Vietnamese"),
    ("BGD", "Bangladeshi"),
    ("PAK", "Pakistani"),
    ("NPL", "Nepali"),
    ("SAM", "Samoan"),
    ("HAW", "Native Hawaiian"),
    ("OTHER", "Other ancestry"),
)
LANGUAGE: Codes = (
    ("en", "English"),
    ("ko", "Korean"),
    ("zh", "Chinese"),
    ("hi", "Hindi"),
    ("ja", "Japanese"),
    ("tl", "Tagalog"),
    ("vi", "Vietnamese"),
    ("bn", "Bengali"),
    ("ur", "Urdu"),
    ("ne", "Nepali"),
    ("sm", "Samoan"),
    ("other", "Other language"),
)
EDUCATION: Codes = (
    ("secondary", "Secondary or less"),
    ("some_college", "Some college or associate"),
    ("bachelor", "Bachelor’s degree"),
    ("graduate", "Graduate degree"),
)
EMPLOYMENT: Codes = (("employed", "Employed"), ("unemployed", "Unemployed"), ("outside", "Outside labor force"))
DEGREE: Codes = (
    ("business", "Business"),
    ("computing", "Computing"),
    ("engineering", "Engineering"),
    ("health", "Health"),
    ("arts", "Arts and humanities"),
    ("social", "Social sciences"),
    ("science", "Natural sciences"),
    ("education", "Education"),
)
OCCUPATION: Codes = (
    ("management", "Management"),
    ("technical", "Computer and technical"),
    ("care", "Health care"),
    ("teaching", "Teaching and library"),
    ("food", "Food preparation"),
    ("sales", "Sales"),
    ("office", "Office support"),
    ("construction", "Construction and repair"),
    ("transport", "Transportation"),
    ("personal", "Personal service"),
)
INDUSTRY: Codes = (
    ("health", "Health and social care"),
    ("education", "Education"),
    ("retail", "Retail"),
    ("hospitality", "Food and lodging"),
    ("technology", "Information and technology"),
    ("finance", "Finance"),
    ("manufacturing", "Manufacturing"),
    ("construction", "Construction"),
    ("logistics", "Transport and warehousing"),
    ("public", "Public administration"),
)
RELATIONSHIP: Codes = (
    ("reference", "Reference person"),
    ("spouse", "Spouse or partner"),
    ("child", "Child"),
    ("parent", "Parent"),
    ("grandchild", "Grandchild"),
    ("roommate", "Roommate"),
)


@dataclass(frozen=True)
class Field:
    key: str
    label: str
    unit: Unit
    group: str
    kind: Literal["number", "category", "flag", "multi"]
    sql: str
    help: str
    codes: Codes = ()
    universe: str = ""
    coverage: str = "Everyone in the synthetic population"
    lo: int = 0
    hi: int = 100
    step: int = 1
    fmt: Literal["int", "usd", "pct", "decimal", "year"] = "int"
    stage: int = 0  # 0 original, 1 first twenty, 2 next forty, 3 calculated here
    acs: str = ""
    sensitive: bool = False
    phrase: str = ""  # sentence template with {v}
    home: str = ""  # the same, when households are counted
    groupable: bool = True

    @property
    def tables(self) -> set[str]:
        return set(re.findall(r"\b(p|f|d|hd|h|z)\.", self.sql + " " + self.universe))

    @property
    def ops(self) -> tuple[str, ...]:
        if self.kind == "number":
            return ("between", "eq", "gte", "lte", "gt", "lt", "known", "missing")
        if self.kind == "multi":
            return ("in", "eq")
        return ("in", "eq", "known", "missing")

    @property
    def is_metric(self) -> bool:
        return self.kind == "number"

    def label_of(self, code: object) -> str:
        if code == "~unknown":
            return "Unknown"
        if code == "~na":
            return "Not applicable"
        for value, label in self.codes:
            if value == code:
                return label
        return str(code)


def _bands(col: str, edges: list[tuple[int, str, str]], top: tuple[str, str]) -> tuple[str, Codes]:
    """Build a CASE expression with NULL preserved, plus its ordered labels."""
    parts = [f"WHEN {col}<{edge} THEN '{code}'" for edge, code, _ in edges]
    sql = f"CASE WHEN {col} IS NULL THEN NULL {' '.join(parts)} ELSE '{top[0]}' END"
    return sql, tuple((c, label) for _, c, label in edges) + (top,)


AGE_SQL, AGE_CODES = _bands(
    "p.age",
    [
        (16, "a0", "0–15"),
        (20, "a1", "16–19"),
        (26, "a2", "20–25"),
        (35, "a3", "26–34"),
        (45, "a4", "35–44"),
        (65, "a5", "45–64"),
    ],
    ("a6", "65 and over"),
)
MONEY_EDGES = [
    (0, "m0", "Below zero"),
    (1, "m1", "Zero"),
    (25000, "m2", "$1–24,999"),
    (50000, "m3", "$25,000–49,999"),
    (75000, "m4", "$50,000–74,999"),
    (100000, "m5", "$75,000–99,999"),
]
EARN_SQL, MONEY_CODES = _bands("f.earnings", MONEY_EDGES, ("m6", "$100,000 and over"))
PINC_SQL, _ = _bands("f.personal_income", MONEY_EDGES, ("m6", "$100,000 and over"))
HINC_SQL, _ = _bands("h.household_income", MONEY_EDGES, ("m6", "$100,000 and over"))
COST_SQL, COST_CODES = _bands(
    "COALESCE(hd.rent_share_pct,hd.owner_cost_share_pct)",
    [(30, "c0", "Under 30%"), (50, "c1", "30–49%")],
    ("c2", "50% and over"),
)

ADULT16 = "p.age>=16"
WORKER = "COALESCE(p.employment,'')='employed'"
DEGREED = "COALESCE(p.education,'') IN ('bachelor','graduate')"
EN16 = "Ages 16 and over"

Row = tuple[str, str, Unit, str, str, str, dict]


def _build() -> tuple[Field, ...]:
    out: list[Field] = []

    def add(key: str, label: str, unit: Unit, group: str, kind, sql: str, help: str = "", **kw) -> None:
        ref = CATALOG_BY_KEY.get(key)
        if ref:
            kw.setdefault("stage", ref["stage"])
            kw["acs"] = ref["acs_reference"]
            help = help or ref["guide"]
        out.append(Field(key, label, unit, group, kind, sql, help, **kw))

    # Original attributes. The Census codes are possible future sources. No Census data is used here.
    add(
        "county",
        "County of residence",
        "area",
        "Geography",
        "category",
        "z.county_fips",
        "The New York county where the household is placed. Counties are real; the people are not.",
        phrase="living in {v}",
        acs="PUMA (areas, not counties)",
    )
    add(
        "aapi",
        "Sample AAPI group",
        "person",
        "Demographics",
        "flag",
        "p.aapi",
        "A single illustrative AAPI grouping used to match the sample county totals. It is not a Census definition.",
        codes=((1, "In the sample AAPI group"), (0, "Outside the sample AAPI group")),
        phrase="{v}",
        acs="RACASN, RACNH and RACPI (race recodes, a different definition)",
    )
    add(
        "birth",
        "Birthplace",
        "person",
        "Demographics",
        "category",
        "p.birth",
        "The country where the person was born. It does not show ancestry or citizenship.",
        codes=BIRTHPLACE,
        phrase="born in {v}",
        acs="POBP",
    )
    add(
        "ancestry",
        "Ancestry",
        "person",
        "Demographics",
        "multi",
        "",
        "Ancestry the person reports. A person can report more than one and is still counted once.",
        codes=ANCESTRY,
        groupable=False,
        phrase="with {v} ancestry",
        acs="ANC1P and ANC2P",
    )
    add(
        "age",
        "Age",
        "person",
        "Demographics",
        "number",
        "p.age",
        "Exact whole-number age at the selected snapshot.",
        lo=0,
        hi=99,
        phrase="{v}",
        acs="AGEP",
    )
    add(
        "home_language",
        "Language at home",
        "person",
        "Language",
        "category",
        "p.home_language",
        "The main language the person speaks at home.",
        codes=LANGUAGE,
        phrase="speaking {v} at home",
        acs="LANP",
    )
    add(
        "education",
        "Education completed",
        "person",
        "Education",
        "category",
        "p.education",
        "Highest level of education completed.",
        codes=EDUCATION,
        universe="p.age>=18",
        coverage="Ages 18 and over",
        phrase="with education of {v}",
        acs="SCHL",
    )
    add(
        "employment",
        "Employment",
        "person",
        "Employment",
        "category",
        "p.employment",
        "Work status during the reference period.",
        codes=EMPLOYMENT,
        universe=ADULT16,
        coverage=EN16,
        phrase="who are {v}",
        acs="ESR",
    )
    add(
        "tenure",
        "Owns or rents",
        "household",
        "Households",
        "category",
        "h.tenure",
        "Whether the household owns or rents its home.",
        codes=(("rent", "Renter"), ("own", "Owner")),
        phrase="in {v} households",
        home="in {v} homes",
        acs="TEN",
    )
    add(
        "earnings",
        "Annual earnings",
        "person",
        "Money",
        "number",
        "f.earnings",
        "Wages plus self-employment income over a year, before other income.",
        universe=ADULT16,
        coverage=EN16,
        lo=0,
        hi=250000,
        step=1000,
        fmt="usd",
        phrase="earning {v} a year",
        acs="PERNP",
    )
    add(
        "personal_income",
        "Personal income",
        "person",
        "Money",
        "number",
        "f.personal_income",
        "Everything the person received over a year, including earnings.",
        universe=ADULT16,
        coverage=EN16,
        lo=0,
        hi=250000,
        step=1000,
        fmt="usd",
        phrase="with personal income {v} a year",
        acs="PINCP",
    )
    add(
        "household_income",
        "Household income",
        "household",
        "Money",
        "number",
        "h.household_income",
        "Income of all household members together. It is stored once per household and never added up across members.",
        coverage="Every household",
        lo=0,
        hi=400000,
        step=1000,
        fmt="usd",
        phrase="with household income {v} a year",
        acs="HINCP",
    )

    # First twenty
    add(
        "english_proficiency",
        "English proficiency",
        "person",
        "Language",
        "category",
        "d.english_proficiency",
        codes=(
            ("only", "Speaks only English at home"),
            ("very_well", "Very well"),
            ("well", "Well"),
            ("not_well", "Not well"),
            ("not_at_all", "Not at all"),
        ),
        universe="p.age>=5",
        coverage="Ages 5 and over",
        phrase="speaking English: {v}",
    )
    add(
        "arrival_year",
        "Year of arrival in the US",
        "person",
        "Demographics",
        "number",
        "d.arrival_year",
        universe="p.birth<>'US'",
        coverage="People born outside the US",
        lo=1920,
        hi=2024,
        fmt="year",
        phrase="who arrived {v}",
    )
    add(
        "school_enrollment",
        "School enrollment",
        "person",
        "Education",
        "category",
        "d.school_enrollment",
        codes=(
            ("public", "Public school or college"),
            ("private", "Private school or college"),
            ("not_enrolled", "Not enrolled"),
        ),
        universe="p.age>=3",
        coverage="Ages 3 and over",
    )
    add(
        "degree_field_1",
        "Field of degree",
        "person",
        "Education",
        "category",
        "d.degree_field_1",
        codes=DEGREE,
        universe=DEGREED,
        coverage="People with a bachelor’s degree or higher",
        phrase="with a degree in {v}",
    )
    add(
        "occupation",
        "Occupation",
        "person",
        "Employment",
        "category",
        "d.occupation",
        codes=OCCUPATION,
        universe=WORKER,
        coverage="Employed people ages 16 and over",
        phrase="working in {v}",
    )
    add(
        "industry",
        "Industry",
        "person",
        "Employment",
        "category",
        "d.industry",
        codes=INDUSTRY,
        universe=WORKER,
        coverage="Employed people ages 16 and over",
        phrase="in the {v} industry",
    )
    add(
        "hours_week",
        "Usual hours per week",
        "person",
        "Employment",
        "number",
        "d.hours_week",
        universe=WORKER,
        coverage="Employed people ages 16 and over",
        lo=1,
        hi=80,
        phrase="working {v} hours a week",
    )
    add(
        "weeks_year",
        "Weeks worked in the year",
        "person",
        "Employment",
        "number",
        "d.weeks_year",
        universe=WORKER,
        coverage="Employed people ages 16 and over",
        lo=1,
        hi=52,
        phrase="working {v} weeks a year",
    )
    add(
        "poverty_ratio_pct",
        "Income relative to poverty line",
        "person",
        "Money",
        "number",
        "f.poverty_ratio_pct",
        lo=0,
        hi=501,
        step=5,
        fmt="pct",
        phrase="with income {v} of the poverty threshold",
    )
    add("insured", "Has health coverage", "person", "Services", "flag", "d.insured", codes=YES_NO)
    add(
        "commute_mode",
        "How workers commute",
        "person",
        "Employment",
        "category",
        "d.commute_mode",
        codes=(
            ("drove", "Drove or shared a car"),
            ("transit", "Public transit"),
            ("walked", "Walked"),
            ("bicycle", "Bicycle"),
            ("home", "Worked at home"),
            ("other", "Another way"),
        ),
        universe=WORKER,
        coverage="Employed people ages 16 and over",
    )
    add(
        "commute_minutes",
        "Minutes to work",
        "person",
        "Employment",
        "number",
        "d.commute_minutes",
        universe=f"{WORKER} AND COALESCE(d.commute_mode,'')<>'home'",
        coverage="Employed people who travel to work",
        lo=1,
        hi=150,
        phrase="traveling {v} minutes to work",
    )
    add(
        "relationship_to_reference",
        "Relationship in household",
        "person",
        "Households",
        "category",
        "p.relationship",
        codes=RELATIONSHIP,
    )
    add(
        "household_size",
        "Household size",
        "household",
        "Households",
        "number",
        "h.household_size",
        coverage="Every household",
        lo=1,
        hi=8,
        phrase="in households of {v}",
        home="of {v}",
    )
    add(
        "multigenerational",
        "Multigenerational household",
        "household",
        "Households",
        "flag",
        "hd.multigenerational",
        codes=YES_NO,
        coverage="Every household",
    )
    add(
        "monthly_gross_rent",
        "Monthly gross rent",
        "household",
        "Money",
        "number",
        "hd.monthly_gross_rent",
        universe="h.tenure='rent'",
        coverage="Renter households",
        lo=0,
        hi=8000,
        step=50,
        fmt="usd",
        phrase="paying rent {v} a month",
    )
    add(
        "rent_share_pct",
        "Rent as a share of income",
        "household",
        "Money",
        "number",
        "hd.rent_share_pct",
        universe="h.tenure='rent'",
        coverage="Renter households. Unknown when income is missing or zero",
        lo=0,
        hi=101,
        fmt="pct",
        phrase="in households spending {v} of income on rent",
        home="spending {v} of income on rent",
    )
    add(
        "home_internet",
        "Home internet",
        "household",
        "Services",
        "category",
        "hd.home_internet",
        codes=(
            ("subscription", "Pays for a subscription"),
            ("no_subscription", "Access without a subscription"),
            ("none", "No access"),
        ),
        coverage="Every household",
    )
    add(
        "fixed_broadband",
        "Fixed broadband",
        "household",
        "Services",
        "flag",
        "hd.fixed_broadband",
        codes=YES_NO,
        coverage="Every household",
    )
    add(
        "vehicle_count",
        "Vehicles available",
        "household",
        "Households",
        "number",
        "hd.vehicle_count",
        coverage="Every household",
        lo=0,
        hi=6,
        phrase="in households with {v} vehicles",
        home="with {v} vehicles",
    )

    # Next forty
    add(
        "sex_as_collected",
        "Sex as collected",
        "person",
        "Demographics",
        "category",
        "d.sex_as_collected",
        codes=(("female", "Female"), ("male", "Male")),
    )
    add(
        "marital_status",
        "Marital status",
        "person",
        "Demographics",
        "category",
        "d.marital_status",
        codes=(
            ("married", "Married"),
            ("never", "Never married"),
            ("divorced", "Divorced or separated"),
            ("widowed", "Widowed"),
        ),
        universe="p.age>=15",
        coverage="Ages 15 and over",
    )
    add(
        "citizenship_category",
        "Citizenship category",
        "person",
        "Demographics",
        "category",
        "d.citizenship_category",
        codes=(("born", "Citizen by birth"), ("naturalized", "Naturalized citizen"), ("not_citizen", "Not a citizen")),
        sensitive=True,
    )
    add(
        "prior_residence_status",
        "Lived elsewhere a year ago",
        "person",
        "Demographics",
        "category",
        "d.prior_residence_status",
        codes=(("same", "Same home"), ("within_us", "Moved within the US"), ("abroad", "Moved from abroad")),
        universe="p.age>=1",
        coverage="Ages 1 and over",
    )
    moved = "COALESCE(d.prior_residence_status,'') IN ('within_us','abroad')"
    add(
        "prior_state_or_country",
        "Where movers lived a year ago",
        "person",
        "Geography",
        "category",
        "d.prior_state_or_country",
        codes=(
            ("ny", "New York"),
            ("nj", "New Jersey"),
            ("ca", "California"),
            ("other_us", "Another US state"),
            ("asia", "Asia"),
            ("other_abroad", "Elsewhere abroad"),
        ),
        universe=moved,
        coverage="People who moved in the past year",
    )
    add(
        "annual_wages",
        "Annual wages",
        "person",
        "Money",
        "number",
        "f.annual_wages",
        universe=ADULT16,
        coverage=EN16,
        lo=0,
        hi=250000,
        step=1000,
        fmt="usd",
    )
    add(
        "self_employment_income",
        "Self-employment income",
        "person",
        "Money",
        "number",
        "f.self_employment_income",
        universe=ADULT16,
        coverage=EN16,
        lo=-10000,
        hi=150000,
        step=1000,
        fmt="usd",
    )
    add(
        "class_of_worker",
        "Class of worker",
        "person",
        "Employment",
        "category",
        "d.class_of_worker",
        codes=(
            ("private", "Private employee"),
            ("public", "Government employee"),
            ("self", "Self-employed"),
            ("family", "Unpaid family worker"),
        ),
        universe=WORKER,
        coverage="Employed people ages 16 and over",
    )
    add(
        "grade_enrolled",
        "Grade attending",
        "person",
        "Education",
        "category",
        "d.grade_enrolled",
        codes=(
            ("preschool", "Preschool"),
            ("k8", "Kindergarten to grade 8"),
            ("high", "Grades 9 to 12"),
            ("undergraduate", "Undergraduate"),
            ("graduate", "Graduate school"),
        ),
        universe="COALESCE(d.school_enrollment,'') IN ('public','private')",
        coverage="People enrolled in school",
    )
    add(
        "degree_field_2",
        "Second field of degree",
        "person",
        "Education",
        "category",
        "d.degree_field_2",
        codes=(*DEGREE, ("none", "No second field")),
        universe=DEGREED,
        coverage="People with a bachelor’s degree or higher",
    )
    dis = {"codes": YES_NO, "sensitive": True}
    add(
        "disability_indicator", "Any reported difficulty", "person", "Services", "flag", "d.disability_indicator", **dis
    )
    add("hearing_difficulty", "Hearing difficulty", "person", "Services", "flag", "d.hearing_difficulty", **dis)
    add("vision_difficulty", "Vision difficulty", "person", "Services", "flag", "d.vision_difficulty", **dis)
    add(
        "mobility_difficulty",
        "Mobility difficulty",
        "person",
        "Services",
        "flag",
        "d.mobility_difficulty",
        universe="p.age>=5",
        coverage="Ages 5 and over",
        **dis,
    )
    add(
        "independent_living_difficulty",
        "Independent living difficulty",
        "person",
        "Services",
        "flag",
        "d.independent_living_difficulty",
        universe="p.age>=15",
        coverage="Ages 15 and over",
        **dis,
    )
    add("private_coverage", "Private health coverage", "person", "Services", "flag", "d.private_coverage", codes=YES_NO)
    add("public_coverage", "Public health coverage", "person", "Services", "flag", "d.public_coverage", codes=YES_NO)
    add(
        "employer_coverage",
        "Coverage through an employer",
        "person",
        "Services",
        "flag",
        "d.employer_coverage",
        codes=YES_NO,
    )
    add(
        "grandparent_household",
        "Lives with grandchildren",
        "person",
        "Households",
        "flag",
        "d.grandparent_household",
        codes=YES_NO,
        universe="p.age>=30",
        coverage="Ages 30 and over",
    )
    add(
        "grandparent_responsibility",
        "Responsible for grandchildren",
        "person",
        "Households",
        "flag",
        "d.grandparent_responsibility",
        codes=YES_NO,
        universe="COALESCE(d.grandparent_household,0)=1",
        coverage="Grandparents living with grandchildren",
    )
    add(
        "asian_identity_flag",
        "Reports an Asian identity",
        "person",
        "Demographics",
        "flag",
        "d.asian_identity_flag",
        codes=YES_NO,
    )
    add(
        "native_hawaiian_flag",
        "Reports Native Hawaiian identity",
        "person",
        "Demographics",
        "flag",
        "d.native_hawaiian_flag",
        codes=YES_NO,
    )
    add(
        "other_pacific_islander_flag",
        "Reports another Pacific Islander identity",
        "person",
        "Demographics",
        "flag",
        "d.other_pacific_islander_flag",
        codes=YES_NO,
    )
    add(
        "major_race_group_count",
        "Number of major race groups",
        "person",
        "Demographics",
        "number",
        "d.major_race_group_count",
        lo=1,
        hi=4,
    )
    add(
        "household_type",
        "Household type",
        "household",
        "Households",
        "category",
        "hd.household_type",
        codes=(
            ("married_children", "Couple with children"),
            ("couple", "Couple without children"),
            ("single_parent", "One parent with children"),
            ("multigen", "Three generations"),
            ("grandparent", "Grandparent with grandchildren"),
            ("alone", "Living alone"),
            ("roommates", "Roommates"),
        ),
        coverage="Every household",
    )
    add(
        "presence_under_18",
        "Someone under 18 at home",
        "household",
        "Households",
        "flag",
        "hd.presence_under_18",
        codes=YES_NO,
        coverage="Every household",
    )
    add(
        "presence_65_plus",
        "Someone 65 or over at home",
        "household",
        "Households",
        "flag",
        "hd.presence_65_plus",
        codes=YES_NO,
        coverage="Every household",
    )
    add(
        "limited_english_household",
        "Limited-English household",
        "household",
        "Language",
        "flag",
        "hd.limited_english_household",
        codes=YES_NO,
        coverage="Every household. Yes when nobody 14 or over speaks English only or very well",
    )
    add(
        "snap_receipt",
        "Received SNAP",
        "household",
        "Services",
        "flag",
        "hd.snap_receipt",
        codes=YES_NO,
        coverage="Every household",
    )
    add(
        "room_count",
        "Rooms",
        "household",
        "Households",
        "number",
        "hd.room_count",
        coverage="Every household",
        lo=1,
        hi=12,
    )
    add(
        "bedroom_count",
        "Bedrooms",
        "household",
        "Households",
        "number",
        "hd.bedroom_count",
        coverage="Every household",
        lo=0,
        hi=7,
    )
    owner = {"universe": "h.tenure='own'", "coverage": "Owner households"}
    add(
        "monthly_owner_costs",
        "Monthly owner costs",
        "household",
        "Money",
        "number",
        "hd.monthly_owner_costs",
        lo=0,
        hi=10000,
        step=50,
        fmt="usd",
        **owner,
    )
    add(
        "owner_cost_share_pct",
        "Owner costs as a share of income",
        "household",
        "Money",
        "number",
        "hd.owner_cost_share_pct",
        lo=0,
        hi=101,
        fmt="pct",
        **owner,
    )
    add(
        "home_value",
        "Home value",
        "household",
        "Money",
        "number",
        "hd.home_value",
        lo=0,
        hi=2000000,
        step=10000,
        fmt="usd",
        **owner,
    )
    add(
        "structure_size",
        "Building size",
        "household",
        "Households",
        "category",
        "hd.structure_size",
        codes=(
            ("single", "Single home"),
            ("small", "2 to 4 units"),
            ("medium", "5 to 19 units"),
            ("large", "20 or more units"),
        ),
        coverage="Every household",
    )
    for key, label in (
        ("mobile_data_plan", "Cellular data plan"),
        ("desktop_or_laptop", "Desktop or laptop"),
        ("smartphone", "Smartphone"),
        ("tablet", "Tablet"),
    ):
        add(key, label, "household", "Services", "flag", "hd." + key, codes=YES_NO, coverage="Every household")
    add(
        "household_language",
        "Household language",
        "household",
        "Language",
        "category",
        "hd.household_language",
        codes=(
            ("english", "English only"),
            ("asian_pacific", "Asian or Pacific Island language"),
            ("indo_european", "Other Indo-European language"),
            ("other", "Another language"),
        ),
        coverage="Every household",
    )

    # Calculated here
    add(
        "age_group",
        "Age group",
        "person",
        "Demographics",
        "category",
        AGE_SQL,
        "Exact age placed in fixed groups.",
        codes=AGE_CODES,
        stage=3,
    )
    add(
        "earnings_band",
        "Earnings band",
        "person",
        "Money",
        "category",
        EARN_SQL,
        "Annual earnings in fixed bands.",
        codes=MONEY_CODES,
        universe=ADULT16,
        coverage=EN16,
        stage=3,
    )
    add(
        "income_band",
        "Personal income band",
        "person",
        "Money",
        "category",
        PINC_SQL,
        "Personal income in fixed bands.",
        codes=MONEY_CODES,
        universe=ADULT16,
        coverage=EN16,
        stage=3,
    )
    add(
        "household_income_band",
        "Household income band",
        "household",
        "Money",
        "category",
        HINC_SQL,
        "Household income in fixed bands.",
        codes=MONEY_CODES,
        coverage="Every household",
        stage=3,
    )
    add(
        "housing_cost_burden",
        "Housing cost burden",
        "household",
        "Money",
        "category",
        COST_SQL,
        "Rent or owner costs as a share of household income, split at 30% and 50%.",
        codes=COST_CODES,
        coverage="Every household. Unknown when income is missing or zero",
        stage=3,
    )
    add(
        "years_since_arrival",
        "Years since arrival",
        "person",
        "Demographics",
        "number",
        "(h.year-d.arrival_year)",
        "Snapshot year minus year of arrival.",
        universe="p.birth<>'US'",
        coverage="People born outside the US",
        lo=0,
        hi=90,
        stage=3,
    )
    add(
        "residents_per_room",
        "Residents per room",
        "household",
        "Households",
        "number",
        "ROUND(1.0*h.household_size/NULLIF(hd.room_count,0),2)",
        "Household size divided by all rooms. More than 1 is often called crowded.",
        coverage="Every household",
        lo=0,
        hi=8,
        fmt="decimal",
        stage=3,
        groupable=False,
    )
    add(
        "annual_hours",
        "Hours worked in the year",
        "person",
        "Employment",
        "number",
        "(d.hours_week*d.weeks_year)",
        "Usual weekly hours times weeks worked.",
        universe=WORKER,
        coverage="Employed people ages 16 and over",
        lo=0,
        hi=4160,
        step=10,
        stage=3,
    )
    return tuple(out)


FIELDS = _build()
BY_KEY = {f.key: f for f in FIELDS}
# Grouping by a wide numeric field would create thousands of columns.
GROUPABLE_NUMBERS = {"age", "household_size", "vehicle_count", "bedroom_count", "room_count", "major_race_group_count"}


# Option names that read as ordinary words inside a sentence.
SPOKEN_LOWER = frozenset(
    "employment tenure aapi degree_field_1 occupation industry education english_proficiency".split()
)


def can_group(f: Field) -> bool:
    return f.groupable and (f.kind != "number" or f.key in GROUPABLE_NUMBERS)


@cache
def public_dictionary() -> list[dict]:
    """What the interface receives. SQL and column names stay on the server."""
    return [
        {
            "key": f.key,
            "label": f.label,
            "unit": f.unit,
            "group": f.group,
            "kind": f.kind,
            "help": f.help,
            "codes": [{"code": c, "label": label} for c, label in f.codes],
            "coverage": f.coverage,
            "lo": f.lo,
            "hi": f.hi,
            "step": f.step,
            "fmt": f.fmt,
            "ops": list(f.ops),
            "groupable": can_group(f),
            "metric": f.is_metric,
            "sensitive": f.sensitive,
            "phrase": f.phrase,
            "home": f.home or f.phrase,
            "lower": f.key in SPOKEN_LOWER,
            "stage": f.stage,
            "acs": f.acs,
            "source": "Synthetic generator, seed in the release manifest",
        }
        for f in FIELDS
    ]
