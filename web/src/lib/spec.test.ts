import { describe, expect, it } from "vitest";
import { fileName } from "./chartImage";
import { breaksFor, colorOf, rampFor } from "./scale";
import { pct } from "./format";
import { add, aloud, askAs, askedAs, at, blank, chip, clause, complete, decode, encode, move, narrow, none, problem, removeAt, rules, unitProblems, whyNot, type Dict } from "./spec";
import type { Field, Leaf, Spec } from "./types";

const field = (key: string, o: Partial<Field> = {}): Field => ({ key, label: key, unit: "person", group: "", kind: "category", help: "", codes: [], coverage: "", lo: 0, hi: 100, step: 1, fmt: "int", ops: [], groupable: true, metric: false, sensitive: false, phrase: "", home: "", lower: false, stage: 0, acs: "", source: "", ...o });
const dict: Dict = new Map([
  field("birth", { label: "Birthplace", phrase: "born in {v}", codes: [{ code: "KR", label: "South Korea" }] }),
  field("age", { label: "Age", kind: "number", metric: true }), field("earnings", { label: "Annual earnings", kind: "number", fmt: "usd", metric: true, groupable: false, phrase: "earning {v}" }),
  field("tenure", { label: "Owns or rents", unit: "household", phrase: "in {v} households", home: "in {v} homes", lower: true, codes: [{ code: "rent", label: "Renter" }] }), field("arrival", { label: "Year of arrival", kind: "number", fmt: "year", phrase: "who arrived {v}" }),
  field("job", { label: "Employment", phrase: "who are {v}", lower: true, codes: [{ code: "yes", label: "Employed" }] }), field("english", { label: "English", phrase: "speaking English: {v}", lower: true, codes: ["Well", "Not well", "Not at all"].map((label) => ({ code: label, label })) }),
  field("school", { label: "School", codes: ["Public school or college", "Private school or college", "Not enrolled"].map((label) => ({ code: label, label })) }),
].map((f) => [f.key, f]));
const KR: Leaf = { field: "birth", op: "eq", value: "KR" }, YOUNG: Leaf = { field: "age", op: "between", value: [20, 25] }, RENTS: Leaf = { field: "tenure", op: "eq", value: "rent" };
const words = (s: Spec) => aloud(s, "match", dict).map((x) => x.lead + x.text).join(" ");

describe("links", () => {
  it("round-trips a full question", () => {
    const s = { ...complete({ year: 2018, counties: ["36081"], measure: "rate", col: "age" }), match: { all: [KR], any: [{ all: [YOUNG], any: [], none: [] }], none: [] } };
    expect(decode(encode(s))).toEqual(s);
    expect(encode(complete({}))).toBe('{"v":1}');
  });
  it("refuses other versions and junk", () => { for (const q of ["", "[]", "null", '{"v":2}', "{oops"]) expect(decode(q)).toBeNull(); });
});

describe("editing", () => {
  const s = add(add(blank(), "match", KR), "match", YOUNG);
  it("moves a rule without losing the rest", () => {
    const m = move(s, ["match", "all", 0], "base");
    expect(m.base.all).toEqual([KR]);
    expect(m.match.all).toEqual([YOUNG]);
    expect(move(s, ["match", "all", 0], "match", "none").match).toEqual({ all: [YOUNG], any: [], none: [KR] });
    expect(s.match.all).toHaveLength(2);
  });
  it("drops an emptied inner group", () => {
    const n = add(blank(), "match", { all: [KR], any: [], none: [] });
    expect(at(n, ["match", "all", 0, "all", 0])).toEqual(KR);
    expect(removeAt(n, ["match", "all", 0, "all", 0]).match.all).toEqual([]);
  });
  it("switches between the three questions and back", () => {
    const earn = askAs(s, "earn");
    expect(earn.base.all).toEqual([KR, YOUNG]);
    expect(earn.match.all).toEqual([{ field: "earnings", op: "gte", value: 50000 }]);
    expect(askedAs(earn)).toBe("earn");
    const back = askAs(earn, "where");
    expect(back.match.all).toEqual([KR, YOUNG]);
    expect(back.measure).toBe("distribution");
  });
  it("narrows an existing age range to one age", () => {
    expect(narrow(s, "age", 23).match.all).toEqual([KR, { field: "age", op: "eq", value: 23 }]);
    expect(narrow(s, "county", "36081").counties).toEqual(["36081"]);
  });
  it("explains what can’t be placed", () => {
    expect(whyNot(dict.get("earnings")!, "row", s)).toContain("condition");
    expect(whyNot(dict.get("birth")!, "row", { ...s, unit: "households" })).toContain("person");
    expect(whyNot(dict.get("age")!, "col", { ...s, row: "age" })).toContain("already");
    const u = unitProblems({ ...s, row: "age", col: "tenure" }, "households", dict);
    expect(u.reasons).toHaveLength(1);
    expect(u.fixed).toMatchObject({ row: null, col: "tenure", unit: "households" });
  });
});

describe("words and scales", () => {
  it("reads rules aloud", () => {
    expect(clause(KR, dict)).toBe("born in South Korea");
    expect(clause(YOUNG, dict)).toBe("ages 20 through 25");
    expect(clause({ field: "earnings", op: "gte", value: 50000 }, dict)).toBe("earning at least $50,000");
    expect(chip(YOUNG, dict)).toEqual({ name: "Age", value: "20–25" });
    expect(problem({ field: "age", op: "between", value: [25, 20] }, dict.get("age")!)).toContain("larger");
  });
  it("reads one, two and three values, and years, as plain words", () => {
    const said = (key: string, n: number) => clause({ field: key, op: "in", value: dict.get(key)!.codes.slice(0, n).map((c) => c.code) }, dict);
    expect([1, 2, 3].map((n) => said("english", n))).toEqual(["speaking English: well", "speaking English: well or not well", "speaking English: well, not well or not at all"]);
    // These values hold an “or” of their own.
    expect([2, 3].map((n) => said("school", n))).toEqual(["with school: Public school or college, or Private school or college", "with school: Public school or college, Private school or college, or Not enrolled"]);
    expect(chip({ field: "english", op: "in", value: ["Well", "Not well", "Not at all"] }, dict).value).toBe("Well, Not well or Not at all");
    expect((["eq", "gte", "gt", "lte", "lt"] as const).map((op) => clause({ field: "arrival", op, value: 2010 }, dict))).toEqual(["who arrived in 2010", "who arrived in 2010 or later", "who arrived after 2010", "who arrived in 2010 or earlier", "who arrived before 2010"]);
    expect(chip({ field: "arrival", op: "gte", value: 2010 }, dict).value).toBe("2010 or later");
  });
  it("says what is left out, for people and for households", () => {
    const PAY: Leaf = { field: "earnings", op: "gte", value: 50000 }, JOB: Leaf = { field: "job", op: "eq", value: "yes" };
    const s = add(blank(), "match", PAY, "none");
    expect(words(s)).toBe("not earning at least $50,000");
    expect(words(add(add(s, "match", KR), "match", JOB, "none"))).toBe("born in South Korea but not earning at least $50,000 or employed");
    const late = add(blank(), "match", { field: "arrival", op: "gte", value: 2010 }, "none");
    expect([words({ ...late, measure: "rate" }), words(late), words({ ...late, unit: "households" })]).toEqual(["are not those who arrived in 2010 or later", "but not those who arrived in 2010 or later", "with no member who arrived in 2010 or later"]);
    // Leaving out high earners leaves out every household that holds one.
    expect(words({ ...s, unit: "households" })).toBe("with no member earning at least $50,000");
    expect(words({ ...s, unit: "households", match: { ...s.match, none: [PAY, RENTS] } })).toBe("not in renter homes but with no member earning at least $50,000");
    // “What share of people are employed”, but “where do people who are employed live”.
    const job = add(blank(), "match", JOB);
    expect([words({ ...job, measure: "rate" }), words(job)]).toEqual(["are employed", "who are employed"]);
  });
  it("says a household’s own rules before the rules about a member", () => {
    const home = (all: Leaf[], o: Partial<Spec> = {}) => words({ ...blank(), unit: "households", match: { ...none(), all }, ...o });
    expect(home([KR, RENTS, YOUNG])).toBe("in renter homes with any member born in South Korea ages 20 through 25");
    expect(home([KR, RENTS], { measure: "rate" })).toBe("are in renter homes with any member born in South Korea");
    expect(home([KR], { measure: "rate" })).toBe("have any member born in South Korea");
    expect(home([KR], { measure: "rate", member: "all" })).toBe("are those where every applicable member is born in South Korea");
    expect(words({ ...blank(), match: { ...none(), all: [RENTS] } })).toBe("in renter households");
    // The rules keep their own places, so choosing one in the sentence opens that one.
    expect(aloud({ ...blank(), unit: "households", match: { ...none(), all: [KR, RENTS] } }, "match", dict).map((x) => x.path)).toEqual([["match", "all", 1], ["match", "all", 0]]);
  });
  it("lists rules without losing what is left out", () => {
    const s = { ...blank(), base: { ...none(), all: [KR, YOUNG] }, match: { ...none(), none: [{ field: "earnings", op: "gte", value: 50000 } as Leaf] } };
    expect(rules(s, dict)).toBe("Start with Birthplace: South Korea; Age: 20–25. Count all except Annual earnings: $50,000 or more");
    expect(rules({ ...blank(), match: { all: [RENTS], any: [KR, YOUNG], none: [{ ...none(), all: [KR], none: [YOUNG] }] } }, dict)).toBe("Count Owns or rents: Renter; at least one of Birthplace: South Korea or Age: 20–25; excluding (Birthplace: South Korea; excluding Age: 20–25)");
    expect([rules(blank(), dict), rules({ ...blank(), unit: "households" }, dict)]).toEqual(["Everyone", "Every household"]);
  });
  it("ends a picture’s file name after a whole word", () => {
    expect(fileName("Where people born in South Korea, ages 20 through 25 live")).toBe("synthetic-where-people-born-in-south-korea-ages-20-through-25-live");
    const long = "Share of people born in South Korea, ages 20 through 25 earning at least $50,000 a year by county of residence", name = fileName(long);
    expect(name).toBe("synthetic-share-of-people-born-in-south-korea-ages-20-through-25-earning-at-least-50000-a");
    expect(fileName("Median “Has health coverage” (test)")).toBe("synthetic-median-has-health-coverage-test");
  });
  it("keeps zero, missing and small values apart", () => {
    const b = breaksFor([0, null, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10]);
    expect(b).toEqual([...b].sort((x, y) => x - y));
    expect(colorOf(null, b)).toBeNull();
    expect(colorOf(0, b)).toBe("#FFFFFF");
    expect(rampFor(5)).toHaveLength(5);
    expect(pct(0.2694)).toBe("0.27%");
    expect(pct(0)).toBe("0%");
  });
});
