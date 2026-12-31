/** The one versioned question. The sentence, chips, URL, request and saved copy all come from it. */
import { amount } from "./format";
import type { Code, Field, Group, Leaf, Op, Rule, Spec, Unit } from "./types";

export type Shelf = "base" | "match";
export type Bucket = "all" | "any" | "none";
export type Target = Shelf | "row" | "col" | "metric";
export type Path = [Shelf, ...(Bucket | number)[]];
export type Dict = Map<string, Field>;

export const YEARS = [2014, 2016, 2018, 2020, 2022, 2024];
export const NAMES: Record<Target, string> = { base: "Start with", match: "Count those who", row: "Rows", col: "Columns", metric: "Measure" };
export const BUCKETS: Record<Bucket, string> = { all: "All of these", any: "At least one of these", none: "Exclude" };
export const none = (): Group => ({ all: [], any: [], none: [] });
export const isLeaf = (r: Rule): r is Leaf => "field" in r;
export const blank = (): Spec => ({ v: 1, dataset: "expanded", year: 2024, unit: "people", counties: [], base: none(), match: none(), row: null, col: null, measure: "count", metric: null, member: "any", order: "value", view: "split", layers: [] });
export const isEmpty = (g: Group) => !g.all.length && !g.any.length && !g.none.length;
export const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/* ---- links ---- */

function fill(g: Partial<Group> | undefined): Group {
  const one = (r: Rule): Rule => (isLeaf(r) ? { ...r } : fill(r));
  return { all: (g?.all ?? []).map(one), any: (g?.any ?? []).map(one), none: (g?.none ?? []).map(one) };
}
export function complete(raw: Partial<Spec>): Spec {
  return { ...blank(), row: "county", measure: "distribution", ...raw, base: fill(raw.base), match: fill(raw.match) };
}
function thin(g: Group): Partial<Group> {
  const one = (r: Rule) => (isLeaf(r) ? r : thin(r));
  return Object.fromEntries(Object.entries(g).filter(([, v]) => v.length).map(([k, v]) => [k, (v as Rule[]).map(one)]));
}
/** A short, stable text form. Anything left out is a documented default on both sides. */
export function encode(s: Spec): string {
  const d = complete({});
  const out: Record<string, unknown> = { v: 1 };
  for (const k of Object.keys(d) as (keyof Spec)[]) {
    if (k === "base" || k === "match") { if (!isEmpty(s[k])) out[k] = thin(s[k]); }
    else if (!same(s[k], d[k])) out[k] = s[k];
  }
  return JSON.stringify(out);
}
export function decode(q: string): Spec | null {
  try {
    const raw: unknown = JSON.parse(q);
    if (!raw || typeof raw !== "object" || Array.isArray(raw) || (raw as { v?: unknown }).v !== 1) return null;
    return complete(raw as Partial<Spec>);
  } catch {
    return null;
  }
}
export const analyzeLink = (s: Spec) => `/analyze?${new URLSearchParams({ q: encode(s) })}`;

/* ---- editing ---- */

export function leaves(g: Group): Leaf[] {
  return [...g.all, ...g.any, ...g.none].flatMap((r) => (isLeaf(r) ? [r] : leaves(r)));
}
function prune(g: Group): Group {
  const one = (list: Rule[]) => list.map((r) => (isLeaf(r) ? r : prune(r))).filter((r) => isLeaf(r) || !isEmpty(r));
  return { all: one(g.all), any: one(g.any), none: one(g.none) };
}
function edit(s: Spec, path: Path, change: (list: Rule[], i: number) => void): Spec {
  const next = structuredClone(s);
  let g: Group = next[path[0]];
  const rest = path.slice(1);
  for (let i = 0; i + 2 < rest.length; i += 2) g = g[rest[i] as Bucket][rest[i + 1] as number] as Group;
  change(g[rest.at(-2) as Bucket], rest.at(-1) as number);
  return { ...next, base: prune(next.base), match: prune(next.match) };
}
export function at(s: Spec, path: Path): Rule | undefined {
  let r: Rule | undefined = s[path[0]];
  for (let i = 1; i + 1 < path.length && r && !isLeaf(r); i += 2) r = r[path[i] as Bucket][path[i + 1] as number];
  return r;
}
export const replaceAt = (s: Spec, p: Path, r: Rule) => edit(s, p, (l, i) => { l[i] = r; });
export const removeAt = (s: Spec, p: Path) => edit(s, p, (l, i) => { l.splice(i, 1); });
export function add(s: Spec, shelf: Shelf, r: Rule, bucket: Bucket = "all"): Spec {
  const next = structuredClone(s);
  next[shelf][bucket].push(r);
  return next;
}
/** Move a rule. It is added first, so removing it can't shift the place it lands. */
export function move(s: Spec, from: Path, shelf: Shelf, bucket: Bucket = "all"): Spec {
  const r = at(s, from);
  return r ? removeAt(add(s, shelf, structuredClone(r), bucket), from) : s;
}
export const swap = (s: Spec): Spec => ({ ...s, row: s.col, col: s.row });

function merge(a: Group, b: Group): Group {
  if (isEmpty(a)) return structuredClone(b);
  if (isEmpty(b)) return structuredClone(a);
  const both = a.any.length > 0 && b.any.length > 0;
  return {
    all: [...a.all, ...b.all, ...(both ? [{ ...none(), any: a.any }, { ...none(), any: b.any }] : [])],
    any: both ? [] : [...a.any, ...b.any], none: [...a.none, ...b.none],
  };
}
const withoutPay = (g: Group): Group => ({ ...g, all: g.all.filter((r) => !isLeaf(r) || r.field !== "earnings") });

/** The three starting questions share one group of people and differ in what they divide by. */
export type Asking = "where" | "share" | "earn";
export function askAs(s: Spec, q: Asking): Spec {
  const pay = s.match.all.find((r): r is Leaf => isLeaf(r) && r.field === "earnings");
  const group = merge(s.base, isEmpty(s.base) ? s.match : withoutPay(s.match));
  const common = { ...s, unit: "people" as const, metric: null, col: null, row: s.row ?? "county" };
  if (q === "earn") return { ...common, base: withoutPay(group), match: { ...none(), all: [pay ?? { field: "earnings", op: "gte", value: 50000 }] }, measure: "rate" };
  return { ...common, base: none(), match: group, measure: q === "where" ? "distribution" : "rate" };
}
export function askedAs(s: Spec): Asking | null {
  if (s.unit !== "people") return null;
  if (isEmpty(s.base) && s.measure === "distribution") return "where";
  if (isEmpty(s.base) && s.measure === "rate") return "share";
  return s.measure === "rate" && s.match.all.length === 1 && leaves(s.match)[0]?.field === "earnings" ? "earn" : null;
}

/* ---- rules about what goes where ---- */

export function whyNot(f: Field, target: Target, s: Spec): string | null {
  const personal = s.unit === "households" && f.unit === "person";
  if (target === "row" || target === "col") {
    if (!f.groupable) return `${f.label} can’t group results. Use it as a condition instead.`;
    if (personal) return `${f.label} describes a person, so it can’t group households.`;
    if (s[target === "row" ? "col" : "row"] === f.key) return `${f.label} is already on ${target === "row" ? "Columns" : "Rows"}.`;
  }
  if (target === "metric") {
    if (!f.metric) return `${f.label} isn’t a number, so it has no median.`;
    if (personal) return `${f.label} belongs to a person. Count people to see its median.`;
  }
  return null;
}
/** What would have to go before counting the other unit. */
export function unitProblems(s: Spec, unit: Unit, dict: Dict): { reasons: string[]; fixed: Spec } {
  const fixed: Spec = { ...s, unit };
  const reasons: string[] = [];
  for (const t of ["row", "col", "metric"] as const) {
    const f = dict.get(s[t] ?? "");
    if (f && unit === "households" && f.unit === "person") {
      reasons.push(`${f.label} leaves ${NAMES[t]}, because it describes a person.`);
      fixed[t] = null;
      if (t === "metric") fixed.measure = "count";
    }
  }
  return { reasons, fixed };
}
/** Narrow a question to one mark. It tightens an existing rule on that field, or adds to the starting group. */
export function narrow(s: Spec, field: string, code: Code): Spec {
  if (field === "county") return { ...s, counties: [String(code)] };
  const rule: Leaf = code === "~unknown" ? { field, op: "missing" } : { field, op: "eq", value: code };
  for (const shelf of ["match", "base"] as const) {
    const i = s[shelf].all.findIndex((r) => isLeaf(r) && r.field === field);
    if (i >= 0) return replaceAt(s, [shelf, "all", i], rule);
  }
  return add(s, isEmpty(s.base) && s.measure !== "rate" && !isEmpty(s.match) ? "match" : "base", rule);
}

/* ---- words ---- */

export const OPS: Record<Op, string> = { eq: "is exactly", in: "is any of", between: "is between", lt: "is less than", lte: "is at most", gt: "is more than", gte: "is at least", known: "is recorded", missing: "is unknown" };

function amounts(f: Field, r: Leaf): string {
  const v = r.value;
  const one = (n: Code | undefined) => amount(f, Number(n));
  if (Array.isArray(v)) return v[0] === v[1] ? one(v[0]) : `${one(v[0])}–${one(v[1])}`;
  if (f.fmt === "year") return { eq: String(v), gte: `${v} or later`, gt: `after ${v}`, lte: `${v} or earlier`, lt: `before ${v}` }[r.op as "eq"] ?? "";
  return { eq: one(v ?? 0), gte: `${one(v ?? 0)} or more`, gt: `over ${one(v ?? 0)}`, lte: `${one(v ?? 0)} or less`, lt: `under ${one(v ?? 0)}` }[r.op as "eq"] ?? "";
}
export const codeLabel = (f: Field, c: Code) => f.codes.find((x) => x.code === c)?.label ?? String(c);
/** “a, b or c”. When a value holds an “or” itself, a comma keeps the values apart. */
const either = (said: string[]) => (said.length < 2 ? (said[0] ?? "") : `${said.slice(0, -1).join(", ")}${said.some((t) => t.includes(" or ")) ? "," : ""} or ${said.at(-1)}`);

/** A chip: the field, then its values. */
export function chip(r: Leaf, dict: Dict): { name: string; value: string } {
  const f = dict.get(r.field);
  if (!f) return { name: r.field, value: "unknown field" };
  if (r.op === "known" || r.op === "missing") return { name: f.label, value: r.op === "known" ? "recorded" : "unknown" };
  if (f.kind === "number") return { name: f.label, value: amounts(f, r) };
  const codes = Array.isArray(r.value) ? r.value : [r.value ?? ""];
  const said = codes.map((c) => codeLabel(f, c));
  return { name: f.label, value: said.length > 3 ? `${said.slice(0, 2).join(", ")} + ${said.length - 2} more` : either(said) };
}
/** The same rule inside a sentence, such as “born in South Korea”. `home`: a household is counted, so “in households of 4” is just “of 4”. */
export function clause(r: Leaf, dict: Dict, home = false): string {
  const f = dict.get(r.field);
  if (!f) return r.field;
  const phrase = home ? f.home : f.phrase;
  if (r.op === "known" || r.op === "missing") return `with ${f.label.toLowerCase()} ${r.op === "known" ? "recorded" : "unknown"}`;
  if (f.kind === "number") {
    const v = r.value;
    const n = (x: Code | undefined) => amount(f, Number(x));
    if (f.key === "age") {
      if (Array.isArray(v)) return v[0] === v[1] ? `age ${v[0]}` : `ages ${v[0]} through ${v[1]}`;
      return { eq: `exactly age ${v}`, gte: `ages ${v} and over`, gt: `over age ${v}`, lte: `ages ${v} and under`, lt: `under age ${v}` }[r.op as "eq"];
    }
    const say = f.fmt === "year" ? (Array.isArray(v) ? `from ${v[0]} to ${v[1]}` : { eq: `in ${v}`, gte: `in ${v} or later`, gt: `after ${v}`, lte: `in ${v} or earlier`, lt: `before ${v}` }[r.op as "eq"])
      : Array.isArray(v) ? `${n(v[0])} to ${n(v[1])}` : { eq: `exactly ${n(v ?? 0)}`, gte: `at least ${n(v ?? 0)}`, gt: `more than ${n(v ?? 0)}`, lte: `${n(v ?? 0)} or less`, lt: `less than ${n(v ?? 0)}` }[r.op as "eq"];
    return phrase ? phrase.replace("{v}", say) : `with ${f.label.toLowerCase()} ${say}`;
  }
  const codes = Array.isArray(r.value) ? r.value : [r.value ?? ""];
  let said = codes.map((c) => codeLabel(f, c));
  if (f.kind === "flag" && !phrase) return `with “${f.label}” marked ${either(said).toLowerCase()}`;
  if (f.lower) said = said.map((t) => t.charAt(0).toLowerCase() + t.slice(1));
  const text = said.length > 4 ? `${said.slice(0, 3).join(", ")} and ${said.length - 3} others` : either(said);
  return phrase ? phrase.replace("{v}", text) : `with ${f.label.toLowerCase()}: ${text}`;
}
const MEMBER: Record<Spec["member"], string> = { any: "with any member ", all: "where every applicable member is ", reference: "whose reference person is " };
/** A group inside a group. The server uses the same words. `bare`: “who are employed” is just “employed”. */
function sayGroup(g: Group, dict: Dict, home: boolean, bare: boolean): string {
  const one = (r: Rule) => (isLeaf(r) ? clause(r, dict, home).replace(bare ? /^who are / : /^$/, "") : `(${sayGroup(r, dict, home, bare)})`);
  const parts = g.all.map(one);
  if (g.any.length) parts.push(`${g.any.length > 1 ? "either " : ""}${g.any.map(one).join(" or ")}`);
  if (g.none.length) {
    const left = g.none.map((r) => one(r).replace(/^who are /, "").replace(/^who /, "those who "));
    parts.push(`${parts.length || left[0]!.startsWith("those ") ? "but " : ""}not ${left.join(" or ")}`);
  }
  return parts.join(", ");
}
export interface Part { path: Path; lead: string; text: string }
/** One shelf as the parts of a sentence, each with the words that join it to what comes before. When households are counted, their own rules come first, then the rules one member must meet, then those no member may meet. */
export function aloud(s: Spec, shelf: Shelf, dict: Dict): Part[] {
  const g = s[shelf], homes = s.unit === "households", are = shelf === "match" && s.measure === "rate", out: Part[] = [];
  const personal = (r: Rule) => homes && (isLeaf(r) ? [r] : leaves(r)).some((x) => dict.get(x.field)?.unit === "person"), own = (r: Rule) => !personal(r);
  /** `lead` gets the rule’s place in its run and its words. `about`: the rules are about a member. */
  const run = (b: Bucket, keep: (r: Rule) => boolean, about: boolean, lead: (n: number, text: string) => string) => {
    let n = 0;
    g[b].forEach((r, i) => {
      if (!keep(r)) return;
      const said = isLeaf(r) ? clause(r, dict, homes && !about) : sayGroup(r, dict, homes && !about, about);
      const text = !isLeaf(r) && !(about && b === "all") ? `(${said})` : about || b === "none" ? said.replace(/^who are /, "") : said;
      out.push({ path: [shelf, b, i], lead: lead(n++, text), text });
    });
  };
  const those = (t: string) => (t.startsWith("who ") ? "those " : ""), either = g.any.length > 1 ? "either " : "";
  const member = (t: string) => MEMBER[s.member] + (s.member !== "any" && t.startsWith("who ") ? "one " : "");
  const theirs = g.any.some(personal); // then the whole “at least one of” list is about one member
  run("all", own, false, () => "");
  if (!theirs) run("any", own, false, (n) => (n ? "or " : either));
  run("none", own, false, (n, t) => (n ? "or " : out.length || (those(t) && !are) ? "but not " : "not ") + those(t));
  const before = out.length;
  run("all", (r) => personal(r) && isLeaf(r), true, (n, t) => (n ? "" : member(t)));
  if (theirs) run("any", () => true, true, (n, t) => (n ? "or " : (out.length > before ? "" : member(either || t)) + either));
  run("all", (r) => personal(r) && !isLeaf(r), true, (_, t) => member(t)); // each may be met by a different member
  run("none", personal, true, (n) => (n ? "or " : `${out.length ? "but " : ""}with no member `));
  // “What share of people are employed”, “have a degree in computing” or “are those who arrived in 2010”.
  const first = out[0];
  if (are && first) {
    first.text = first.text.replace(/^who are /, "");
    if (first.lead.startsWith("with ")) first.lead = first.lead.replace("with", "have");
    else if (!first.lead && first.text.startsWith("with ")) Object.assign(first, { lead: "have ", text: first.text.slice(5) });
    else first.lead = `are ${first.lead.startsWith("wh") ? "those " : ""}${first.lead}${/(those|one) $/.test(first.lead) ? "" : those(first.text)}`;
  }
  return out;
}
/** A question’s rules as chips in one line. What is left out says so. */
export function rules(s: Spec, dict: Dict): string {
  const one = (r: Rule): string => { if (!isLeaf(r)) return `(${list(r)})`; const { name, value } = chip(r, dict); return `${name}: ${value}`; };
  const list = (g: Group): string => {
    const yes = g.all.map(one), no = g.none.map(one).join(" or ");
    if (g.any.length) yes.push(`${g.any.length > 1 ? "at least one of " : ""}${g.any.map(one).join(" or ")}`);
    return [...yes, ...(no ? [`${yes.length ? "excluding" : "all except"} ${no}`] : [])].join("; ");
  };
  return [list(s.base) && `Start with ${list(s.base)}`, list(s.match) && `Count ${list(s.match)}`].filter(Boolean).join(". ") || (s.unit === "people" ? "Everyone" : "Every household");
}
/** A first, always valid, value for a newly placed field. */
export function starter(f: Field): Leaf {
  if (f.key === "age") return { field: f.key, op: "between", value: [20, 25] };
  if (f.key === "earnings" || f.key === "personal_income" || f.key === "household_income") return { field: f.key, op: "gte", value: 50000 };
  if (f.key === "rent_share_pct" || f.key === "owner_cost_share_pct") return { field: f.key, op: "gte", value: 30 };
  if (f.kind === "number") return { field: f.key, op: "gte", value: Math.round((f.lo + f.hi) / 2) };
  if (f.kind === "flag") return { field: f.key, op: "eq", value: 1 };
  return { field: f.key, op: "in", value: [] };
}
export function problem(r: Leaf, f: Field): string | null {
  if (r.op === "known" || r.op === "missing") return null;
  if (f.kind !== "number") return Array.isArray(r.value) && !r.value.length ? "Choose at least one option." : null;
  const nums = Array.isArray(r.value) ? r.value : [r.value];
  if (nums.some((n) => typeof n !== "number" || !Number.isInteger(n))) return "Enter whole numbers.";
  if (nums.length === 2 && Number(nums[0]) > Number(nums[1])) return "The first number must not be larger than the second.";
  if (f.key === "age" && nums.some((n) => Number(n) < 0 || Number(n) > 110)) return "Age runs from 0 to 110.";
  return null;
}
