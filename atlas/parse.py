"""A small, honest reader for everyday questions. It asks instead of guessing."""

from __future__ import annotations

import re

from . import fields as F
from .presets import spec

COUNTRY = {label.lower(): code for code, label in F.BIRTHPLACE if code != "OTHER"} | {
    "korea": "KR",
    "usa": "US",
    "the us": "US",
}
PEOPLE = {label.lower(): code for code, label in F.ANCESTRY if code not in ("OTHER",)} | {"south korean": "KOR"}
BORN = {
    "KOR": "KR",
    "CHN": "CN",
    "IND": "IN",
    "JPN": "JP",
    "FIL": "PH",
    "VIE": "VN",
    "BGD": "BD",
    "PAK": "PK",
    "NPL": "NP",
    "SAM": "WS",
}
ALIAS = {"brooklyn": "Kings", "manhattan": "New York", "staten island": "Richmond", "the bronx": "Bronx"}
FILLER = set(
    """where do does did what which how many much is are the of a an in and or to with who whom that this people persons residents share percentage percent live lives living located born from
 new york state statewide during year for by each county counties across every there group within have has their at least more than over under between through aged age ages old years earn earned earning earns makes make making
 per person annually annual dollars or older younger exactly show me find compare on it they than median income wages rate number count i want see up less""".split()
)
# These words turn a question around. Reading past one would answer the opposite, so the reader stops there.
LEAVES_OUT = re.compile(
    r"\b(?:\w*n['’]t|not|cannot|no|none|nor|neither|never|without|except|exclud(?:e|es|ed|ing)|other than|non(?:[-‐‑–]\w+)?)\b",
    re.IGNORECASE,
)


def number(text: str) -> int:
    t = text.lower().replace("$", "").replace(",", "")
    return int(float(t[:-1]) * 1000) if t.endswith("k") else int(float(t))


def parse(text: str, counties: dict[str, str]) -> dict:
    """Return a question, the choices still needed, and any words that weren't understood."""
    if m := LEAVES_OUT.search(text):
        stop = f"This box can’t leave people out yet, so it stopped at “{m[0]}”. Use Exclude under “Build the question” instead."
        return {"spec": spec(), "ask": [{"id": "exclude", "question": stop, "options": []}], "unused": []}
    t = " " + re.sub(r"[?!.](\s|$)", " ", text.lower().replace("–", "-").replace("—", "-")) + " "
    ask: list[dict] = []
    rules: list[dict] = []
    used = t

    def take(pattern: str):
        nonlocal used
        m = re.search(pattern, t)
        if m:
            used = used.replace(m.group(0).strip(), " ")
        return m

    for name in sorted(COUNTRY, key=len, reverse=True):
        if take(rf"\bborn in {re.escape(name)}\b"):
            rules.append({"field": "birth", "op": "eq", "value": COUNTRY[name]})
            break
    else:
        for name in sorted(PEOPLE, key=len, reverse=True):
            stated = take(rf"\b{re.escape(name)}(?: |-)ancestry\b") or take(
                rf"\bancestry (?:is |of )?{re.escape(name)}\b"
            )
            if stated:
                rules.append({"field": "ancestry", "op": "in", "value": [PEOPLE[name]]})
                break
            if take(rf"\b{re.escape(name)}s?\b"):
                code = PEOPLE[name]
                options = [
                    {
                        "label": f"{F.BY_KEY['ancestry'].label_of(code)} ancestry",
                        "rule": {"field": "ancestry", "op": "in", "value": [code]},
                    }
                ]
                if code in BORN:
                    options.insert(
                        0,
                        {
                            "label": f"Born in {F.BY_KEY['birth'].label_of(BORN[code])}",
                            "rule": {"field": "birth", "op": "eq", "value": BORN[code]},
                        },
                    )
                ask.append(
                    {
                        "id": "origin",
                        "question": f"What do you mean by “{name.title()}”? Neither choice says anything about citizenship.",
                        "options": options,
                    }
                )
                break

    if m := take(r"\b(\d{1,3}) ?(?:-|to|through) ?(\d{1,3})\b(?! ?(?:k\b|,\d))"):
        rules.append({"field": "age", "op": "between", "value": sorted([int(m[1]), int(m[2])])})
    elif m := take(r"\b(?:exactly |aged? |age of )(\d{1,3})\b(?! (?:and|or) (?:over|older|up))"):
        rules.append({"field": "age", "op": "eq", "value": int(m[1])})
    elif m := take(r"\b(\d{1,3}) (?:and|or) (?:over|older|up)\b"):
        rules.append({"field": "age", "op": "gte", "value": int(m[1])})
    elif m := take(r"\b(?:under|younger than) (\d{1,2})\b"):
        rules.append({"field": "age", "op": "lt", "value": int(m[1])})

    year = int(m[1]) if (m := take(r"\b(20\d\d)\b")) else 2024
    if year not in F.YEARS:
        ask.append(
            {
                "id": "year",
                "question": f"There is no {year} snapshot. Choose one of the sample years.",
                "options": [{"label": str(y), "year": y} for y in F.YEARS],
            }
        )
        year = 2024

    money = None
    if re.search(r"\bearn|\bincome\b|\bmak(?:e|es|ing)\b|\bwages\b", t):
        key = (
            "household_income"
            if take(r"\bhousehold income\b")
            else "personal_income"
            if take(r"\bpersonal income\b")
            else "earnings"
        )
        m = take(
            r"\b(more than|over|at least|above|under|less than|below)? ?(\$ ?\d[\d,.]*k?|\d{2,3}k|\d{4,}|\d{1,3}(?:,\d{3})+)"
        )
        if m:
            op = {"more than": "gt", "over": "gt", "above": "gt", "under": "lt", "less than": "lt", "below": "lt"}.get(
                m[1] or "", "gte"
            )
            money = {"field": key, "op": op, "value": number(m[2].replace(" ", ""))}
        else:
            ask.append(
                {
                    "id": "amount",
                    "question": "What yearly amount should count?",
                    "options": [
                        {"label": f"At least ${n:,}", "match": {"field": key, "op": "gte", "value": n}}
                        for n in (25000, 50000, 75000, 100000)
                    ],
                }
            )
        if key == "earnings" and re.search(r"\bincome\b", t):
            ask.append(
                {
                    "id": "money",
                    "question": "Which kind of income?",
                    "options": [
                        {"label": F.BY_KEY[k].label, "money": k}
                        for k in ("earnings", "personal_income", "household_income")
                    ],
                }
            )

    scope = []
    for fips, name in counties.items():
        if name != "New York" and take(rf"\b{re.escape(name.lower())}(?: county)?\b"):
            scope.append(fips)
    for alias, name in ALIAS.items():
        if take(rf"\b{alias}\b"):
            scope.append(next(f for f, n in counties.items() if n == name))

    base, match, measure = {}, {"all": rules} if rules else {}, "distribution"
    if money:
        base, match, measure = ({"all": rules} if rules else {}), {"all": [money]}, "rate"
    elif ask and any(a["id"] == "amount" for a in ask):
        base, match, measure = ({"all": rules} if rules else {}), {}, "rate"
    elif re.search(r"\b(share|percent(?:age)?|rate)\b", t):
        measure = "rate"
    elif re.search(r"\bhow many\b", t):
        measure = "count"
    left = [w for w in re.findall(r"[^\W\d_]{2,}", used) if w not in FILLER]
    if not rules and not money and not ask:
        ask.append(
            {
                "id": "who",
                "question": "Who are you asking about? Try a birthplace, an ancestry or an age range.",
                "options": [],
            }
        )
    return {
        "spec": spec(year=year, counties=sorted(set(scope)), base=base, match=match, measure=measure),
        "ask": ask,
        "unused": list(dict.fromkeys(left)),
    }
