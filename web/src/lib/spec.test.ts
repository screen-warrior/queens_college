import { describe, expect, it } from "vitest";
import { breaksFor, colorOf, rampFor } from "./scale";
import { pct } from "./format";
import { add, askAs, askedAs, at, blank, chip, clause, complete, decode, encode, move, narrow, problem, removeAt, unitProblems, whyNot, type Dict } from "./spec";
import type { Field, Leaf } from "./types";

const field = (key: string, o: Partial<Field> = {}): Field => ({ key, label: key, unit: "person", group: "", kind: "category", help: "", codes: [], coverage: "", lo: 0, hi: 100, step: 1, fmt: "int", ops: [], groupable: true, metric: false, sensitive: false, phrase: "", lower: false, stage: 0, acs: "", source: "", ...o });
const dict: Dict = new Map([
  field("birth", { label: "Birthplace", phrase: "born in {v}", codes: [{ code: "KR", label: "South Korea" }] }),
  field("age", { label: "Age", kind: "number", metric: true }), field("earnings", { label: "Annual earnings", kind: "number", fmt: "usd", metric: true, groupable: false, phrase: "earning {v}" }),
  field("tenure", { label: "Owns or rents", unit: "household" }),
].map((f) => [f.key, f]));
const KR: Leaf = { field: "birth", op: "eq", value: "KR" }, YOUNG: Leaf = { field: "age", op: "between", value: [20, 25] };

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
