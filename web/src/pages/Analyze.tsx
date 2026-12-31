import { useMutation, useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router";
import { create } from "zustand";
import { DragStage, FieldList, Shelves, useBuilder, type Actions } from "../components/Builder";
import { Coverage, CrossTab, Headline, HowPanel, NumberColumns, ResultChart, ResultMap, ResultTable, TrendView, charted, said, type Mark } from "../components/Results";
import { Await, Btn, Confirm, Dialog, DownloadBtn, Icon, Menu, Segmented, copyText, say } from "../components/ui";
import { api } from "../lib/api";
import { saveFigure } from "../lib/chartImage";
import { ask, client, get, message, useDebounced, useDictionary, useTitle } from "../lib/data";
import { day, DISCLOSURE, num, plural } from "../lib/format";
import { add, analyzeLink, askAs, askedAs, blank, complete, decode, encode, isEmpty, isLeaf, narrow, replaceAt, spoken, YEARS, type Dict, type Path } from "../lib/spec";
import type { Answer, Leaf, Release, Saved, Spec, View } from "../lib/types";

const FIRST = complete({ match: { all: [{ field: "birth", op: "eq", value: "KR" }, { field: "age", op: "between", value: [20, 25] }], any: [], none: [] } });
const VIEWS: { id: View; label: string }[] = [{ id: "split", label: "Split view" }, { id: "map", label: "Map" }, { id: "bars", label: "Chart" }, { id: "table", label: "Table" }, { id: "trend", label: "Trend" }];
/** Undo works on whole questions, beside the browser’s own Back button. `building` is a person’s own choice to open or fold the builder, kept until the page is reloaded. */
const useHistory = create<{ past: string[]; future: string[]; lens: { before: string; after: string; label: string } | null; building: boolean | null }>(() => ({ past: [], future: [], lens: null, building: null }));

export function Analyze() {
  useTitle("Analyze");
  const [p] = useSearchParams(), q = p.get("q"), dictionary = useDictionary(), spec = useMemo(() => (q === null ? null : decode(q)), [q]);
  if (q === null) return <Navigate to={analyzeLink(FIRST)} replace />;
  if (!spec) return <div className="page narrow"><h1>This link can’t be read</h1><p>Its question is damaged or comes from another version. Nothing was changed or guessed.</p><p className="row"><Link className="btn solid" to={analyzeLink(FIRST)}>Open the example</Link><Link className="btn line" to={analyzeLink(blank())}>Start empty</Link></p></div>;
  return <Await q={dictionary} what="the field list"><Workspace spec={spec} dict={dictionary.dict} saved={p.get("saved")} /></Await>;
}

function Workspace({ spec, dict, saved }: { spec: Spec; dict: Dict; saved: string | null }) {
  const nav = useNavigate(), now = encode(spec), { past, future, lens, building } = useHistory();
  const [mark, setMark] = useState<Mark | null>(null), [listOpen, setListOpen] = useState(true), [narrowList, setNarrowList] = useState(false), [side, setSide] = useState<"how" | "coverage">("how"), [saving, setSaving] = useState(false), [ask2, setAsk2] = useState<"widen" | "everywhere" | null>(null);
  const go = useCallback((s: string) => void nav(`/analyze?${new URLSearchParams({ q: s })}`, { preventScrollReset: true }), [nav]);
  const commit = useCallback((s: Spec, text?: string) => {
    const next = encode(s);
    if (next === now) return;
    useHistory.setState((h) => ({ past: [...h.past.slice(-60), now], future: [] }));
    go(next);
    if (text) say(text);
  }, [go, now]);
  // Two quick presses can land before the page redraws, so both read the address and the stored history directly.
  const shown = () => new URLSearchParams(location.search).get("q") ?? now;
  const undo = () => { const h = useHistory.getState(), last = h.past.at(-1); if (last) { useHistory.setState({ past: h.past.slice(0, -1), future: [shown(), ...h.future] }); go(last); say("Undone."); } };
  const redo = () => { const h = useHistory.getState(), next = h.future[0]; if (next) { useHistory.setState({ past: [...h.past, shown()], future: h.future.slice(1) }); go(next); say("Redone."); } };
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || (e.target as Element).closest("input,textarea,dialog")) return;
      const k = e.key.toLowerCase();
      if (k === "z" || k === "y") { e.preventDefault(); if (k === "y" || e.shiftKey) redo(); else undo(); }
    };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  });
  const a = useBuilder(spec, dict, commit);
  const core = useMemo(() => ({ ...spec, view: "split", layers: [] }), [spec]), settled = useDebounced(core, 90);
  const r = useQuery({ ...ask<Answer>("/api/analyze", settled), placeholderData: (x) => x });
  const busy = r.isFetching || settled !== core, ans = r.data, metric = dict.get(spec.metric ?? "") ?? null;
  useEffect(() => { setMark((m) => (m && (m.field === "county" || m.field === spec.row || m.field === spec.col) ? m : null)); }, [spec.row, spec.col]);
  const applyMark = () => {
    if (!mark) return;
    const next = narrow(spec, mark.field, mark.code);
    useHistory.setState({ lens: { before: now, after: encode(next), label: mark.label } });
    commit(next, `Filtered to ${mark.label}.`);
    setMark(null);
  };
  const lensOn = lens && lens.after === now ? lens : null;
  const widen = useMemo(() => {
    for (const shelf of ["base", "match"] as const) {
      const i = spec[shelf].all.findIndex((x) => isLeaf(x) && x.field === "age" && (x.op === "between" || x.op === "eq")), x = spec[shelf].all[i];
      if (x && isLeaf(x)) { const v = (Array.isArray(x.value) ? x.value : [x.value, x.value]).map(Number), to = [Math.max(0, v[0]! - 5), Math.min(110, v[1]! + 5)]; return { to, next: replaceAt(spec, [shelf, "all", i] as Path, { field: "age", op: "between", value: to }) }; }
    }
    return null;
  }, [spec]);
  const image = (type: "svg" | "png") => {
    if (!ans) return;
    // The picture shows the answer on screen, in the chart’s order. Numbers, such as ages, run in their own order, so a cut keeps the first ones.
    const s = ans.spec, row = dict.get(s.row ?? ""), all = row ? charted(ans, row) : [], rows = all.slice(0, 30);
    const cut = all.length > 30 ? ` ${row?.kind === "number" || s.order !== "value" ? "First" : "Top"} 30 of ${num(all.length)} groups.` : "";
    saveFigure({ title: ans.text.title, scope: `${ans.text.where}, ${ans.text.year}. ${ans.text.denominator ? `Denominator: ${ans.text.denominator}.` : `Weighted ${s.unit}.`}${cut}`, source: `Source: synthetic generator, data release ${ans.release.release_no}.`, percent: s.measure === "distribution" || s.measure === "rate", rows: (rows.length ? rows : [ans.total]).map((x) => ({ label: x.l0 ?? "Total", value: x.value, text: `${said(x, { spec: s, metric: dict.get(s.metric ?? "") })}${x.sparse && !x.suppressed ? ", thin sample" : ""}` })) }, type).then(() => say("Image ready."), (e) => say(message(e), true));
  };
  // While a new answer is on its way, the layout follows the answer still on screen.
  const drawn = ans?.spec.col ? dict.get(ans.spec.col) : undefined, chartOf = drawn?.kind === "number" ? drawn : null;
  // On a short window the question starts folded, so the answer is in view. Dragging a field opens it, because the shelves are where it lands.
  const [tall] = useState(() => innerHeight >= 800), unfolded = building ?? tall, unfold = (open: boolean) => { if (open !== unfolded) useHistory.setState({ building: open }); };
  const tools = (
    <div className="toolbar" role="toolbar" aria-label="Question tools">
      <Btn icon="undo" hideLabel disabled={!past.length} onClick={undo}>Undo</Btn><Btn icon="redo" hideLabel disabled={!future.length} onClick={redo}>Redo</Btn>
      <Btn onClick={() => commit(blank(), "Started empty.")}>Start empty</Btn><Examples commit={commit} />
      <Btn icon="save" onClick={() => setSaving(true)}>Save</Btn><Link className="btn quiet" to="/analyze/saved">Saved analyses</Link>
    </div>
  );
  return (
    <DragStage {...{ spec, dict, commit }} actions={a} onLift={() => unfold(true)}>
      <div className={`analyze ${listOpen ? "" : "no-list"}`}>
        <aside className={`side-list ${narrowList ? "show" : ""}`} aria-label="Fields" id="fields">
          <div className="row between"><h2>Fields</h2><Btn icon="left" kind="quiet" hideLabel onClick={() => { setListOpen(false); setNarrowList(false); }}>Hide the field list</Btn></div>
          <FieldList spec={spec} dict={dict} actions={a} />
        </aside>
        <div className="work">
          {!listOpen && <Btn icon="right" className="only-wide show-list" onClick={() => setListOpen(true)}>Fields</Btn>}
          <Btn icon="list" className="only-small" aria-expanded={narrowList} onClick={() => setNarrowList(!narrowList)}>{narrowList ? "Hide fields" : "Browse fields"}</Btn>
          <h1 className="sr">Analyze</h1>
          <Sentence spec={spec} dict={dict} a={a} commit={commit} />
          <details className="builder" open={unfolded} onToggle={(e) => unfold(e.currentTarget.open)}><summary>Build the question</summary>
            {unfolded && tools}
            <Shelves spec={spec} dict={dict} actions={a} commit={commit} />
          </details>
          {!unfolded && tools}
          <section className="results" aria-label="Results" aria-busy={busy}>
            <div className="pin"><p><b>{spec.unit === "people" ? "People" : "Households"}</b><span>{spec.year}</span><span>{{ distribution: "Distribution", rate: "Within-group rate", count: "Weighted count", median: `Median ${metric?.label.toLowerCase() ?? ""}` }[spec.measure]}</span><span>{ans?.text.where}</span><span>Release {ans?.release.release_no}</span></p>{busy && ans && <em role="status">Updating…</em>}</div>
            {r.error && !busy ? <div className="notice bad" role="alert"><Icon name="alert" /><div><p>{message(r.error)}</p><div className="row"><Btn onClick={() => void r.refetch()}>Try again</Btn>{past.length > 0 && <Btn icon="undo" onClick={undo}>Undo the last change</Btn>}</div></div></div> : null}
            {saved && <SavedNote id={saved} release={ans?.release} />}
            {ans && !r.error && <>
              <h2 className="result-title">{ans.text.title}</h2>
              <Headline a={ans} metric={metric} />
              {lensOn && <p className="lens" role="status"><Icon name="flag" />Filtered to {lensOn.label}.<Btn kind="quiet" icon="undo" onClick={() => { useHistory.setState({ lens: null }); const s = decode(lensOn.before); if (s) commit(s, "Filter cleared."); }}>Clear filter</Btn></p>}
              {mark && <p className="lens" role="status"><Icon name="flag" /><b>{mark.label}</b> is highlighted. The figures haven’t changed.{mark.code !== "~na" && <Btn kind="solid" onClick={applyMark}>{mark.field === "county" ? `Limit analysis to ${mark.label}` : "Apply as filter"}</Btn>}<Btn kind="quiet" onClick={() => setMark(null)}>Clear</Btn></p>}
              <div className="row between wrap view-row"><Segmented label="View" value={spec.view} options={VIEWS} onPick={(view) => commit({ ...spec, view })} />
                <div className="row wrap"><DownloadBtn url={`/api/analyze/export.csv?${new URLSearchParams({ q: now })}`}>Export results</DownloadBtn><Menu label="Share and print" kind="line" icon="link" choices={[{ label: "Copy analysis link", onPick: () => void copyText(location.origin + analyzeLink(spec), "Link copied. It holds the question only.") }, { label: "Save chart as PNG", onPick: () => image("png") }, { label: "Save chart as SVG", onPick: () => image("svg") }, { label: "Print or save as PDF", onPick: () => print() }]} /></div></div>
              <div className={`views v-${spec.view}`}>
                {(spec.view === "split" || spec.view === "map") && <div className="view-map"><ResultMap spec={spec} dict={dict} mark={mark} pick={setMark} setLayers={(layers) => commit({ ...spec, layers })} /></div>}
                {(spec.view === "split" || spec.view === "bars") && <div className="view-chart"><h3>{dict.get(ans.spec.row ?? "")?.label ?? "Total"}{ans.spec.col ? ", all columns together" : ""}</h3><ResultChart a={ans} dict={dict} mark={mark} pick={setMark} />
                  {chartOf && <><h3>{chartOf.key === "age" ? "Single year of age" : chartOf.label}</h3><NumberColumns a={ans} rows={ans.colTotals} axis="1" field={chartOf} mark={mark} pick={setMark} /></>}</div>}
                {(spec.view === "split" || spec.view === "table") && <div className="view-table"><h3>{ans.spec.col ? "Cross-tab" : "Table"}</h3>{ans.spec.col && ans.spec.row ? <CrossTab a={ans} dict={dict} mark={mark} pick={setMark} /> : <div className="scroll" tabIndex={0} role="region" aria-label="Results table"><ResultTable a={ans} dict={dict} mark={mark} pick={setMark} /></div>}</div>}
                {spec.view === "trend" && <div className="view-table"><TrendView spec={spec} dict={dict} goYear={(year) => commit({ ...spec, year }, `Snapshot ${year}.`)} />{spec.layers.includes("history") && <HistoryBeside counties={spec.counties} />}</div>}
              </div>
              <p className="print-only">{ans.text.formula} Data release {ans.release.release_no}. {DISCLOSURE} Independent demo.</p>
            </>}
            {!ans && !r.error && <div className="loading" role="status">Counting…</div>}
          </section>
        </div>
        <aside className="side-how" aria-label="About this result">
          <Segmented label="About this result" value={side} options={[{ id: "how", label: "How calculated" }, { id: "coverage", label: "Coverage" }]} onPick={setSide} />
          {ans && !r.error && (side === "how" ? <HowPanel a={ans} metric={metric} /> : <Coverage a={ans} widen={widen && (() => setAsk2("widen"))} everywhere={spec.counties.length ? () => setAsk2("everywhere") : null} />)}
          <h3>Fields in use</h3><dl className="defs">{[...new Set([...[...spec.base.all, ...spec.base.any, ...spec.base.none, ...spec.match.all, ...spec.match.any, ...spec.match.none].filter(isLeaf).map((x) => x.field), spec.row, spec.col, spec.metric])].map((k) => dict.get(k ?? "")).filter((f) => !!f).map((f) => <div key={f.key}><dt>{f.label}</dt><dd>{f.help}</dd></div>)}</dl>
          <Link className="textlink" to="/methods#fields">Data dictionary</Link>
        </aside>
      </div>
      {a.dialogs}
      {saving && ans && <SaveDialog spec={spec} title={ans.text.title} onClose={() => setSaving(false)} />}
      {ask2 === "widen" && widen && <Confirm title="Widen the age range?" action={`Use ages ${widen.to[0]}–${widen.to[1]}`} onNo={() => setAsk2(null)} onYes={() => { setAsk2(null); commit(widen.next, "Age range widened."); }}><p>The question will cover ages {widen.to[0]} through {widen.to[1]}. More profiles will count, and the group will be different.</p></Confirm>}
      {ask2 === "everywhere" && <Confirm title="Use all of New York?" action="Use New York State" onNo={() => setAsk2(null)} onYes={() => { setAsk2(null); commit({ ...spec, counties: [] }, "Area widened."); }}><p>The question will cover all 62 counties, so the denominator may change.</p></Confirm>}
    </DragStage>
  );
}

/** The question as an editable sentence, with a box for everyday wording. */
function Sentence({ spec, dict, a, commit }: { spec: Spec; dict: Dict; a: Actions; commit: (s: Spec, t?: string) => void }) {
  const phrase = (shelf: "base" | "match") => (["all", "any", "none"] as const).flatMap((b) => spec[shelf][b].map((r, i) => {
    const { lead, text } = spoken(spec, shelf, b, i, dict), path: Path = [shelf, b, i];
    return <span key={shelf + b + i}>{lead}{isLeaf(r) ? <button type="button" className="blank" onClick={() => a.edit(path)}>{text}</button> : text} </span>;
  }));
  const where = <button type="button" className="blank" onClick={a.openScope}>{!spec.counties.length ? "New York State" : spec.counties.length < 4 ? spec.counties.map((c) => dict.get("county")?.codes.find((x) => x.code === c)?.label).join(" and ") : `${spec.counties.length} counties`}</button>;
  const year = <select className="blank" aria-label="Year" value={spec.year} onChange={(e) => commit({ ...spec, year: Number(e.target.value) }, `Snapshot ${e.target.value}.`)}>{YEARS.map((y) => <option key={y}>{y}</option>)}</select>;
  const personal = spec.unit === "households" && [...spec.base.all, ...spec.match.all].some((r) => isLeaf(r) && dict.get(r.field)?.unit === "person"), who = spec.unit === "people" ? "people " : personal ? { any: "households with any member ", all: "households where every applicable member is ", reference: "households whose reference member is " }[spec.member] : "households ";
  const metric = dict.get(spec.metric ?? ""), nobody = isEmpty(spec.base) && isEmpty(spec.match);
  const starter = nobody && <button type="button" className="blank" onClick={() => a.place(dict.get("birth")!, "match")}>choose who to count</button>;
  const now = askedAs(spec);
  return (
    <section className="sentence" aria-label="Your question">
      <p className="question">{spec.measure === "distribution" && <>Where do {who}{phrase("base")}{phrase("match")}{starter} live in {where} during {year}?</>}
        {spec.measure === "rate" && <>What share of {who}{phrase("base")}{isEmpty(spec.base) && "in each group "}{isEmpty(spec.match) ? <button type="button" className="blank" onClick={() => a.place(dict.get("earnings")!, "match")}>choose what to count</button> : <>are {phrase("match")}</>} in {where} during {year}?</>}
        {spec.measure === "count" && <>How many {who}{phrase("base")}{phrase("match")}{starter} are in {where} during {year}?</>}
        {spec.measure === "median" && <>What is the median {metric?.label.toLowerCase()} of {who}{phrase("base")}{phrase("match")} in {where} during {year}?</>}</p>
      <div className="row wrap between"><Segmented label="Ask about this group" value={now} options={[{ id: "where", label: "Where they live" }, { id: "share", label: "Share of each county" }, { id: "earn", label: "Earnings within this group" }]} onPick={(x) => commit(askAs(spec, x))} /><Guided commit={commit} /></div>
    </section>
  );
}

interface Option { label: string; rule?: Leaf; match?: Leaf; year?: number; money?: string }
interface Parsed { spec: Spec; ask: { id: string; question: string; options: Option[] }[]; unused: string[] }
/** Everyday wording. It asks when something is unclear and names any words it can’t use. */
function Guided({ commit }: { commit: (s: Spec, t?: string) => void }) {
  const [open, setOpen] = useState(false), [text, setText] = useState(""), [found, setFound] = useState<Parsed | null>(null), [picked, setPicked] = useState<Record<string, number>>({});
  const read = useMutation({ mutationFn: () => api<Parsed>("/api/parse", { body: { text } }), onSuccess: (r) => { setPicked({}); setFound(r); } });
  const ready = found && found.ask.every((x) => x.options.length > 0 && picked[x.id] !== undefined);
  const use = () => {
    if (!found) return;
    let s = complete(found.spec);
    for (const x of found.ask) {
      const o = x.options[picked[x.id] ?? 0]!;
      if (o.rule) s = add(s, s.measure === "rate" && (!isEmpty(s.match) || found.ask.some((y) => y.id === "amount")) ? "base" : "match", o.rule);
      if (o.match) s = add(s, "match", o.match);
      if (o.year) s = { ...s, year: o.year };
      if (o.money) s = { ...s, match: { ...s.match, all: s.match.all.map((r) => (isLeaf(r) && r.field === "earnings" ? { ...r, field: o.money! } : r)) } };
    }
    setOpen(false); setFound(null); setText("");
    commit(s, "Question built from your words.");
  };
  if (!open) return <Btn icon="search" onClick={() => setOpen(true)}>Ask in your own words</Btn>;
  return (
    <Dialog title="Ask in your own words" onClose={() => setOpen(false)}>
      <form onSubmit={(e) => { e.preventDefault(); if (text.trim()) read.mutate(); }}>
        <label className="field"><span className="cap">Your question</span><textarea rows={2} maxLength={300} value={text} onChange={(e) => { setText(e.target.value); setFound(null); }} placeholder="What share of South Korean people ages 20 through 25 earn at least $50,000?" /></label>
        <p className="hint">This reads birthplaces, ancestries, ages, amounts, counties and years. It runs on the demo server only.</p>
        {!found && <Btn kind="solid" type="submit" disabled={!text.trim() || read.isPending}>Read my question</Btn>}
      </form>
      {read.error ? <p className="notice bad" role="alert">{message(read.error)}</p> : null}
      {found && <div className="guided" role="group" aria-label="What was understood">
        {found.unused.length > 0 && <p className="notice"><Icon name="alert" />Not used: {found.unused.map((w) => `“${w}”`).join(", ")}. The result won’t reflect {found.unused.length === 1 ? "this word" : "these words"}.</p>}
        {found.ask.map((x) => <fieldset key={x.id}><legend>{x.question}</legend>{x.options.map((o, i) => <label key={o.label} className="check"><input type="radio" name={x.id} checked={picked[x.id] === i} onChange={() => setPicked({ ...picked, [x.id]: i })} /><span>{o.label}</span></label>)}</fieldset>)}
        {!found.ask.length && !found.unused.length && <p>Everything was understood.</p>}
        <div className="row end"><Btn onClick={() => setOpen(false)}>Cancel</Btn><Btn kind="solid" disabled={!ready} onClick={use}>Build this question</Btn></div>
      </div>}
    </Dialog>
  );
}

function Examples({ commit }: { commit: (s: Spec, t?: string) => void }) {
  const q = useQuery(get<{ analyses: Saved[] }>("/api/analyses"));
  return <Menu label="Examples" kind="line" icon="list" choices={(q.data?.analyses ?? []).filter((x) => x.preset && !x.problem).sort((x, y) => x.id - y.id).map((x) => ({ label: x.name, onPick: () => commit(complete(x.spec), "Example opened.") }))} />;
}
function SavedNote({ id, release }: { id: string; release?: Release }) {
  const q = useQuery(get<{ analyses: Saved[] }>("/api/analyses")), x = q.data?.analyses.find((y) => String(y.id) === id);
  if (!x || !release) return null;
  return <p className="notice"><Icon name="save" /><span><b>{x.name}</b>, saved {day(x.saved_at)}. {x.release !== release.release_no ? `It was saved on release ${x.release} and has been rerun on release ${release.release_no}, so figures may differ.` : ""} {x.note}</span></p>;
}
function SaveDialog({ spec, title, onClose }: { spec: Spec; title: string; onClose: () => void }) {
  const [name, setName] = useState(title.slice(0, 120));
  const m = useMutation({ mutationFn: () => api<Saved>("/api/analyses", { body: { name, spec } }), onSuccess: () => { void client.invalidateQueries({ queryKey: ["/api/analyses"] }); say("Saved."); onClose(); } });
  return <Dialog title="Save this analysis" onClose={onClose}><form onSubmit={(e) => { e.preventDefault(); if (name.trim()) m.mutate(); }}><label className="field"><span className="cap">Name</span><input value={name} maxLength={120} required autoFocus onChange={(e) => setName(e.target.value)} /></label><p className="hint">The demo saves the question, not the answer. Opening it runs it on the current release. Everyone using this demo can see it.</p>{m.error ? <p className="invalid" role="alert">{message(m.error)}</p> : null}<div className="row end"><Btn onClick={onClose}>Cancel</Btn><Btn kind="solid" type="submit" disabled={!name.trim() || m.isPending}>Save</Btn></div></form></Dialog>;
}
function HistoryBeside({ counties }: { counties: string[] }) {
  const q = useQuery(get<{ places: { exhibit_id: string; title: string; name: string; fips: string; first: number; last: number; items: number }[] }>("/api/layers/history")), rows = (q.data?.places ?? []).filter((x) => !counties.length || counties.includes(x.fips));
  return <div className="beside"><h3>Dated archive objects from the same places</h3><ul className="links">{rows.slice(0, 12).map((x) => <li key={x.exhibit_id}><Link to={`/exhibits/${x.exhibit_id}`}>{x.title}</Link><span className="hint">{x.name}, {x.first}–{x.last}, {plural(x.items, "object")}</span></li>)}</ul><p className="hint">These are local stories. They don’t explain the trend.</p></div>;
}
