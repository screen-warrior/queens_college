import { useQuery } from "@tanstack/react-query";
import { useId, useMemo, useState } from "react";
import { ask } from "../lib/data";
import { amount, num } from "../lib/format";
import { BUCKETS, OPS, isLeaf, none, problem, type Bucket, type Dict, type Shelf } from "../lib/spec";
import type { Answer, Code, Field, Group, Leaf, Op, Spec } from "../lib/types";
import { Columns } from "./charts";
import { Btn, Dialog, Icon, Segmented, Select } from "./ui";

export interface Draft { rule: Leaf; shelf: Shelf; bucket: Bucket; nested?: boolean; isNew: boolean }
const MONEY = ["earnings", "personal_income", "household_income"];

/** Edits one rule. Nothing changes in the question until Apply, and Apply waits for a valid value. */
export function RuleEditor({ draft, spec, dict, onApply, onRemove, onClose }: { draft: Draft; spec: Spec; dict: Dict; onApply: (d: Draft) => void; onRemove?: () => void; onClose: () => void }) {
  const [d, setD] = useState(draft), [find, setFind] = useState("");
  const f = dict.get(d.rule.field)!, wrong = problem(d.rule, f), err = useId();
  const rule = (r: Partial<Leaf>) => setD({ ...d, rule: { ...d.rule, ...r } });
  const chosen: Code[] = Array.isArray(d.rule.value) ? d.rule.value : d.rule.value == null ? [] : [d.rule.value];
  const special = d.rule.op === "known" || d.rule.op === "missing";
  const pick = (c: Code) => { const next = chosen.includes(c) ? chosen.filter((x) => x !== c) : [...chosen, c]; rule({ op: "in", value: next as string[] }); };
  const setOp = (op: Op) => {
    if (op === "known" || op === "missing") return rule({ op, value: undefined });
    if (f.kind !== "number") return rule({ op: "in", value: chosen });
    const first = Number(chosen[0] ?? f.lo);
    rule({ op, value: op === "between" ? [first, Math.max(first, Number(chosen[1] ?? Math.min(f.hi, first + (f.key === "age" ? 5 : f.step * 10))))] : first });
  };
  const apply = () => {
    if (wrong) return;
    const v = d.rule.value, tidy: Leaf = f.kind !== "number" && f.kind !== "multi" && Array.isArray(v) && v.length === 1 ? { ...d.rule, op: "eq", value: v[0] } : d.rule;
    onApply({ ...d, rule: tidy });
  };
  const codes = f.codes.filter((c) => c.label.toLowerCase().includes(find.toLowerCase()));
  return (
    <Dialog title={f.label} onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); apply(); }}>
        <p>{f.help}</p><p className="hint">Covers: {f.coverage}. {f.unit === "household" ? "Recorded once per household." : ""}{f.sensitive ? " Groups under 5 profiles are hidden." : ""}</p>
        {MONEY.includes(f.key) && <Segmented label="Which money" showLabel value={f.key} options={MONEY.map((k) => ({ id: k, label: dict.get(k)?.label ?? k }))} onPick={(field) => rule({ field })} />}
        {f.kind === "number" ? (
          <>
            <Select label="Condition" value={d.rule.op} options={f.ops.map((o) => ({ code: o, label: OPS[o] }))} onPick={setOp} />
            {!special && <NumberInput f={f} rule={d.rule} change={(value) => rule({ value })} invalid={wrong ? err : undefined} />}
            {f.key === "age" && !special && <AgeChart spec={spec} rule={d.rule} pick={(value) => rule(value)} />}
          </>
        ) : (
          <>
            {f.kind !== "multi" && <Segmented label="Condition" value={special ? d.rule.op : "in"} options={[{ id: "in", label: "Is any of" }, { id: "known", label: "Is recorded" }, { id: "missing", label: "Is unknown" }] as { id: Op; label: string }[]} onPick={setOp} />}
            {!special && f.codes.length > 12 && <label className="field"><span className="cap">Find an option</span><input value={find} onChange={(e) => setFind(e.target.value)} /></label>}
            {!special && <fieldset className="options"><legend className="sr">Options for {f.label}</legend>{codes.map((c) => <label key={c.code} className="check"><input type="checkbox" checked={chosen.includes(c.code)} onChange={() => pick(c.code)} /><span>{c.label}</span></label>)}</fieldset>}
            {f.kind === "multi" && <p className="hint">Someone with several of these still counts once.</p>}
          </>
        )}
        <p id={err} className="invalid" role="alert">{wrong && !(Array.isArray(d.rule.value) && !d.rule.value.length) ? <><Icon name="alert" size={15} />{wrong}</> : ""}</p>
        <details className="more" open={d.bucket !== "all"}><summary>Where this rule goes</summary>
          <Segmented label="Shelf" value={d.shelf} options={[{ id: "base", label: "Start with" }, { id: "match", label: "Count those who" }]} onPick={(shelf) => setD({ ...d, shelf })} />
          {!d.nested && <Segmented label="How it combines" value={d.bucket} options={(Object.keys(BUCKETS) as Bucket[]).map((id) => ({ id, label: BUCKETS[id] }))} onPick={(bucket) => setD({ ...d, bucket })} />}
        </details>
        <div className="row end">{onRemove && <Btn icon="trash" kind="quiet" onClick={onRemove}>Remove</Btn>}<Btn onClick={onClose}>Cancel</Btn><Btn kind="solid" type="submit" disabled={!!wrong}>{d.isNew ? "Add" : "Apply"}</Btn></div>
      </form>
    </Dialog>
  );
}

function NumberInput({ f, rule, change, invalid }: { f: Field; rule: Leaf; change: (v: number | number[]) => void; invalid?: string }) {
  const pair = rule.op === "between", v = (Array.isArray(rule.value) ? rule.value : [rule.value]).map(Number);
  const set = (i: number, n: number) => change(pair ? v.map((x, j) => (j === i ? n : x)) : n);
  const at = (n: number) => `${Math.max(0, Math.min(100, (100 * (n - f.lo)) / (f.hi - f.lo)))}%`;
  const lo = pair ? v[0]! : rule.op === "lt" || rule.op === "lte" ? f.lo : v[0]!, hi = pair ? v[1]! : rule.op === "gt" || rule.op === "gte" ? f.hi : v[0]!;
  return (
    <div className="numbers">
      <div className="row">{v.map((n, i) => (
        <label key={i} className="field"><span className="cap">{pair ? (i ? "Through" : "From") : "Amount"}{f.fmt === "usd" ? ", dollars" : f.fmt === "pct" ? ", percent" : ""}</span>
          <input type="number" step={1} value={Number.isFinite(n) ? n : ""} aria-invalid={!!invalid} aria-describedby={invalid} onChange={(e) => set(i, e.target.value === "" ? NaN : Number(e.target.value))} /></label>))}
      </div>
      <div className="range"><span className="range-fill" style={{ left: at(lo), right: `calc(100% - ${at(hi)})` }} />
        {v.map((n, i) => <input key={i} type="range" min={f.lo} max={f.hi} step={f.step} value={Number.isFinite(n) ? n : f.lo} aria-label={pair ? (i ? `Highest ${f.label}` : `Lowest ${f.label}`) : f.label} aria-valuetext={amount(f, n)} onChange={(e) => { const x = Number(e.target.value); set(i, pair ? (i ? Math.max(x, v[0]!) : Math.min(x, v[1]!)) : x); }} />)}
      </div>
    </div>
  );
}

/** How many people of each exact age match the other rules, with the chosen range picked out. */
function AgeChart({ spec, rule, pick }: { spec: Spec; rule: Leaf; pick: (r: Partial<Leaf>) => void }) {
  const rest = useMemo(() => {
    const drop = (g: Group): Group => ({ all: g.all.filter((r) => !isLeaf(r) || r.field !== "age"), any: g.any, none: g.none });
    return { ...spec, unit: "people", base: drop(spec.base), match: spec.measure === "rate" ? none() : drop(spec.match), row: "age", col: null, measure: "count", metric: null, view: "split", layers: [] };
  }, [spec]);
  const q = useQuery(ask<Answer>("/api/analyze", rest));
  const cols = (q.data?.rows ?? []).filter((r) => typeof r.g0 === "number").map((r) => ({ id: Number(r.g0), label: `Age ${r.g0}`, value: r.matched ?? 0, text: `${num(r.matched)} people` }));
  const v = (Array.isArray(rule.value) ? rule.value : [rule.value]).map(Number), a = v[0] ?? 0;
  const range: [number, number] = rule.op === "between" ? [a, v[1] ?? a] : rule.op === "gte" ? [a, 200] : rule.op === "gt" ? [a + 1, 200] : rule.op === "lte" ? [0, a] : rule.op === "lt" ? [0, a - 1] : [a, a];
  if (!cols.length) return <p className="hint">{q.error ? "The age chart isn’t available for this question." : "Loading ages…"}</p>;
  return (
    <div><p className="cap">People at each exact age who meet the other rules</p>
      <Columns cols={cols} range={range} caption="People by single year of age" height={90} />
      <details><summary>Ages as a table</summary><div className="scroll short"><table className="tight"><thead><tr><th scope="col">Age</th><th scope="col">People</th><th scope="col"><span className="sr">Choose</span></th></tr></thead><tbody>{cols.map((c) => <tr key={c.id}><th scope="row">{c.id}</th><td>{num(c.value)}</td><td><button type="button" className="textlink" onClick={() => pick({ op: "eq", value: c.id })}>Only {c.id}</button></td></tr>)}</tbody></table></div></details>
    </div>
  );
}

export function ScopeEditor({ spec, dict, onApply, onClose }: { spec: Spec; dict: Dict; onApply: (c: string[]) => void; onClose: () => void }) {
  const [on, setOn] = useState(spec.counties), [find, setFind] = useState("");
  const all = dict.get("county")?.codes ?? [], city = ["36005", "36047", "36061", "36081", "36085"];
  return (
    <Dialog title="Area" onClose={onClose}>
      <form onSubmit={(e) => { e.preventDefault(); onApply([...on].sort()); }}>
        <p>Limiting the area changes which records are counted, so it can change the denominator. Highlighting a county on the map doesn’t.</p>
        <div className="row"><Btn onClick={() => setOn([])}>All of New York State</Btn><Btn onClick={() => setOn(city)}>New York City</Btn></div>
        <label className="field"><span className="cap">Find a county</span><input value={find} onChange={(e) => setFind(e.target.value)} /></label>
        <fieldset className="options"><legend className="sr">Counties</legend>{all.filter((c) => c.label.toLowerCase().includes(find.toLowerCase())).map((c) => <label key={c.code} className="check"><input type="checkbox" checked={on.includes(String(c.code))} onChange={() => setOn(on.includes(String(c.code)) ? on.filter((x) => x !== c.code) : [...on, String(c.code)])} /><span>{c.label}</span></label>)}</fieldset>
        <div className="row end"><Btn onClick={onClose}>Cancel</Btn><Btn kind="solid" type="submit">{on.length ? `Use ${on.length} ${on.length === 1 ? "county" : "counties"}` : "Use all of New York State"}</Btn></div>
      </form>
    </Dialog>
  );
}
