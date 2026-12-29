import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import { said } from "../components/Results";
import { Legend, SvgMap } from "../components/SvgMap";
import { Await, Btn, Check, Confirm, Dialog, Icon, Menu, Select, say } from "../components/ui";
import { api } from "../lib/api";
import { ask, client, get, message, useDictionary, useTitle } from "../lib/data";
import { day, num, pct, reading, signed } from "../lib/format";
import type { Counties } from "../lib/geo";
import { breaksFor } from "../lib/scale";
import { analyzeLink, chip, complete, leaves, type Dict } from "../lib/spec";
import type { Answer, Saved, Spec } from "../lib/types";

const useSaved = () => useQuery(get<{ analyses: Saved[]; release: { release_no: number } }>("/api/analyses"));
const MEASURES = { distribution: "Distribution", rate: "Within-group rate", count: "Weighted count", median: "Weighted median" };
function rules(s: Spec, dict: Dict): string {
  const say2 = (g: Spec["base"]) => leaves(g).map((r) => { const c = chip(r, dict); return `${c.name}: ${c.value}`; }).join("; ");
  return [say2(s.base) && `Start with ${say2(s.base)}`, say2(s.match) && `Count ${say2(s.match)}`].filter(Boolean).join(". ") || "Everyone";
}

export function SavedList() {
  useTitle("Saved analyses");
  const q = useSaved(), { dict } = useDictionary(), nav = useNavigate();
  const [on, setOn] = useState<number[]>([]), [naming, setNaming] = useState<Saved | null>(null), [name, setName] = useState(""), [dropping, setDropping] = useState<Saved | null>(null);
  const fresh = () => void client.invalidateQueries({ queryKey: ["/api/analyses"] });
  const act = useMutation({ mutationFn: (f: () => Promise<unknown>) => f(), onSuccess: fresh, onError: (e) => say(message(e), true) });
  return (
    <div className="page">
      <h1>Saved analyses</h1><p className="lead">Each one stores a question. Opening it runs the question on the current release.</p>
      <div className="row"><Btn kind="solid" disabled={on.length !== 2} onClick={() => void nav(`/analyze/compare?a=${on[0]}&b=${on[1]}`)}>Compare selected</Btn><p className="hint" role="status">{on.length === 2 ? "Two selected." : `Select two to compare. ${on.length} selected.`}</p></div>
      <Await q={q} what="saved analyses"><ul className="saved">{q.data?.analyses.map((x) => (
        <li key={x.id}><Check label={<span className="sr">Select {x.name}</span>} on={on.includes(x.id)} set={(v) => setOn(v ? [...on.slice(-1), x.id] : on.filter((i) => i !== x.id))} />
          <div><h2>{x.problem ? x.name : <Link to={`${analyzeLink(complete(x.spec))}&saved=${x.id}`}>{x.name}</Link>}{x.preset && <span className="tag">Example</span>}</h2>{x.problem ? <p className="invalid"><Icon name="alert" />This question can’t run: {x.problem}</p> : <p>{x.spec.year}, {x.spec.unit}, {MEASURES[x.spec.measure].toLowerCase()}. {rules(complete(x.spec), dict)}.</p>}{x.note && <p className="hint">{x.note}</p>}<p className="hint">Saved {day(x.saved_at)} on release {x.release}{q.data && x.release !== q.data.release.release_no ? `. The current release is ${q.data.release.release_no}, so figures may differ` : ""}.</p></div>
          <Menu label={`Actions for ${x.name}`} icon="dots" hideLabel choices={[{ label: "Rename…", onPick: () => { setNaming(x); setName(x.name); } }, { label: "Duplicate", onPick: () => act.mutate(() => api("/api/analyses", { body: { name: `Copy of ${x.name}`.slice(0, 120), spec: x.spec } }).then(() => say("Copied."))) }, { label: "Delete…", onPick: () => setDropping(x) }]} /></li>))}</ul></Await>
      {naming && <Dialog title="Rename analysis" onClose={() => setNaming(null)}><form onSubmit={(e) => { e.preventDefault(); act.mutate(() => api(`/api/analyses/${naming.id}`, { method: "PATCH", body: { name } }).then(() => { setNaming(null); say("Renamed."); })); }}><label className="field"><span className="cap">Name</span><input value={name} maxLength={120} required onChange={(e) => setName(e.target.value)} /></label><div className="row end"><Btn onClick={() => setNaming(null)}>Cancel</Btn><Btn kind="solid" type="submit" disabled={!name.trim()}>Rename</Btn></div></form></Dialog>}
      {dropping && <Confirm title="Delete this analysis?" action="Delete" onNo={() => setDropping(null)} onYes={() => act.mutate(() => api(`/api/analyses/${dropping.id}`, { method: "DELETE" }).then(() => { setOn(on.filter((i) => i !== dropping.id)); setDropping(null); say("Deleted."); }))}><p>“{dropping.name}” will be removed for everyone using this demo. {dropping.preset ? "Reset demo brings the examples back." : "This can’t be undone."}</p></Confirm>}
    </div>
  );
}

interface Pair { a: Answer; b: Answer; compatible: boolean; why: string[]; changed: string[]; differences: { label: string; a: number | null; b: number | null; points: number | null }[] | null }
export function Compare() {
  useTitle("Compare analyses");
  const [p, set] = useSearchParams(), saved = useSaved(), { dict } = useDictionary(), geo = useQuery(get<Counties>("/api/geo/counties"));
  const list = (saved.data?.analyses ?? []).filter((x) => !x.problem), pick = (k: string) => list.find((x) => String(x.id) === p.get(k));
  const a = pick("a"), b = pick("b"), q = useQuery({ ...ask<Pair>("/api/analyze/compare", { a: a?.spec, b: b?.spec }), enabled: !!a && !!b, placeholderData: (x) => x }), d = q.data;
  const maps = d && d.a.spec.row === "county" && d.b.spec.row === "county" && !d.a.spec.col && !d.b.spec.col, shared = d && d.a.spec.measure === d.b.spec.measure;
  const breaks = (rows: Answer[]) => breaksFor(rows.flatMap((x) => x.rows.map((r) => r.value))), both = d ? breaks([d.a, d.b]) : [];
  const options = [{ code: "", label: "Choose…" }, ...list.map((x) => ({ code: String(x.id), label: x.name }))], choose = (k: string) => (v: string) => set((o) => { o.set(k, v); return o; }, { replace: true });
  const facts = (x: Answer) => [["Counts", x.spec.unit], ["Snapshot", x.spec.year], ["Area", x.text.where], ["Measure", MEASURES[x.spec.measure]], ["Rules", rules(complete(x.spec), dict)], ["Denominator", x.text.denominator || "None"]];
  return (
    <div className="page">
      <h1>Compare two analyses</h1>
      <div className="row wrap"><Select label="First" value={p.get("a") ?? ""} options={options} onPick={choose("a")} /><Select label="Second" value={p.get("b") ?? ""} options={options} onPick={choose("b")} /><Link className="btn quiet" to="/analyze/saved">Saved analyses</Link></div>
      {(!a || !b) && !saved.isPending && <p>Choose two saved analyses.</p>}
      {q.error ? <p className="notice bad" role="alert">{message(q.error)}</p> : null}
      {d && a && b && <>
        <div className="pair">{([[a, d.a], [b, d.b]] as const).map(([s, x], i) => (
          <section key={i}><h2><Link to={analyzeLink(complete(s.spec))}>{s.name}</Link></h2><p className="figure"><span className="big">{said(x.total, { spec: x.spec, metric: dict.get(x.spec.metric ?? "") })}</span><span>{x.text.where}, {x.spec.year}</span></p>
            {maps && geo.data && <><SvgMap geo={geo.data} values={new Map(x.rows.map((r) => [String(r.g0), { v: r.value, text: reading(x.spec.measure, r.value, dict.get(x.spec.metric ?? "")) }]))} breaks={shared ? both : breaks([x])} label={x.text.sentence} /><Legend compact breaks={shared ? both : breaks([x])} format={(n) => reading(x.spec.measure, n, dict.get(x.spec.metric ?? ""))} title={shared ? "Same cut points on both maps" : "Each map has its own scale"} /></>}
            <dl className="facts wide">{facts(x).map(([k, v]) => <div key={k}><dt>{k}</dt><dd>{v}</dd></div>)}</dl></section>))}</div>
        {d.compatible && d.differences ? <section><h2>Difference</h2><p>These differ only by {d.changed.length ? d.changed.map((c) => ({ year: "snapshot", counties: "area", match: "the counted rule", member: "the member rule" })[c] ?? c).join(" and ") : "nothing"}. Subtraction is in percentage points, second minus first.</p><div className="scroll" tabIndex={0} role="region" aria-label="Differences"><table className="tight"><thead><tr><th scope="col">Group</th><th scope="col">First</th><th scope="col">Second</th><th scope="col">Points</th></tr></thead><tbody>{d.differences.map((r) => <tr key={r.label}><th scope="row">{r.label}</th><td>{pct(r.a)}</td><td>{pct(r.b)}</td><td><b>{r.points == null ? "–" : signed(r.points, 2)}</b></td></tr>)}</tbody></table></div></section>
          : <section className="notice"><Icon name="info" /><div><h2>These can’t be subtracted</h2><ul>{d.why.map((w) => <li key={w}>{w}</li>)}</ul><p>Read them side by side instead. Totals: {num(d.a.total.matched)} and {num(d.b.total.matched)} matching.</p></div></section>}
      </>}
    </div>
  );
}
