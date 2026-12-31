import { useMutation, useQuery } from "@tanstack/react-query";
import { Fragment, useEffect, useMemo, useState, type ReactNode } from "react";
import { Link, NavLink, useParams, useSearchParams } from "react-router";
import { Bars } from "../components/charts";
import { DublinCore, ItemBody } from "./Archive";
import { Await, Btn, Check, Confirm, DownloadBtn, Icon, Pager, Segmented, Select, SyntheticTag, say } from "../components/ui";
import { api } from "../lib/api";
import { ask, client, get, message, refreshAll, useDebounced, useDictionary, useTitle } from "../lib/data";
import { DISCLOSURE, day, money, num, pct, plural, signed } from "../lib/format";
import { analyzeLink, chip, complete, decode, leaves, same } from "../lib/spec";
import type { Hit, Item, Release, Saved, Spec } from "../lib/types";

const TABS = [["review", "Data review"], ["census", "Census mapping"], ["inspect", "Inspect records"], ["archive", "Archive editor"], ["requests", "Research requests"], ["milestones", "Milestones"]] as const;

export function Staff() {
  const { tab = "review" } = useParams(), [asking, setAsking] = useState(false), [resets, setResets] = useState(0), title = TABS.find((t) => t[0] === tab)?.[1] ?? "Staff demo";
  useTitle(`${title}, staff demo`);
  const reset = useMutation({ mutationFn: () => api("/api/staff/reset", { body: { confirm: true } }), onSuccess: async () => { setAsking(false); await refreshAll(); setResets((n) => n + 1); say("Demo reset to its starting data. You’re still signed in."); } });
  return (
    <div className="page staff">
      <header className="row between wrap"><div><h1>Staff demo</h1><p className="hint">A simulated workspace. Anyone with the demo key can use it, and publishing changes only this demo.</p></div><Btn icon="replay" onClick={() => setAsking(true)}>Reset demo</Btn></header>
      <nav aria-label="Staff sections" className="tabs">{TABS.map(([id, name]) => <NavLink key={id} to={`/staff/${id}`} className={id === tab ? "active" : ""} aria-current={id === tab ? "page" : undefined}>{name}</NavLink>)}</nav>
      <Fragment key={resets}>{tab === "review" ? <Review /> : tab === "census" ? <Census /> : tab === "inspect" ? <Inspect /> : tab === "archive" ? <Editor /> : tab === "requests" ? <Requests /> : tab === "milestones" ? <Milestones /> : <p>There is no such section. <Link to="/staff/review">Open data review</Link>.</p>}</Fragment>
      {asking && <Confirm title="Reset the demo?" action="Reset everything" busy={reset.isPending} onNo={() => setAsking(false)} onYes={() => reset.mutate()}><p>This restores the first data release, the original archive, the example analyses and the sample requests. Drafts, notes and saved analyses made since then are removed. It doesn’t sign anyone out.</p>{reset.error ? <p className="invalid" role="alert">{message(reset.error)}</p> : null}</Confirm>}
    </div>
  );
}

/* ---- data review ---- */

interface Issue { row: number; original: Record<string, string>; changes?: { field: string; from: string; to: string }[]; reason: string }
interface Side { total: number; aapi: number; share: number }
interface Change { fips: string; county: string; year: number; before: Side; after: Side; points: number }
interface Batch { preview: string; source: string; loaded_at: string; status: string; reviewed: boolean; incoming: number; valid: number; ready: boolean; repaired: Issue[]; duplicates: Issue[]; conflicts: Issue[]; rejected: Issue[]; missing: { county_name: string; year: number }[]; changes: Change[]; statewide: Record<string, { before: Side; after: Side; added: number }>; from?: number; to?: number }
interface Import { release: Release; history: { release_no: number; at: string; note: string; changed_rows: number }[]; batch: Batch | null; changed?: number }

function Review() {
  const q = useQuery({ ...get<Import>("/api/staff/import"), refetchOnMount: "always" }), d = q.data, b = d?.batch, live = b?.status === "published", [confirming, setConfirming] = useState(false), [refused, setRefused] = useState<{ file: string; why: string } | null>(null);
  const run = useMutation({ mutationFn: (o: { url: string; body?: unknown; raw?: File; method?: string }) => api<Import>(o.url, { method: o.method ?? "POST", body: o.body, raw: o.raw }), onSuccess: (_, o) => { if (o.method !== "DELETE") setRefused(null); }, onError: (e, o) => { if (o.raw) setRefused({ file: o.raw.name, why: message(e) }); else say(message(e), true); }, onSettled: () => q.refetch() });
  const review = useMutation({ scope: { id: "review" }, mutationFn: (reviewed: boolean) => api<Import>("/api/staff/import/reviewed", { body: { preview: b?.preview, reviewed } }), onError: (e) => say(message(e), true), onSettled: () => q.refetch() });
  const publish = useMutation({
    mutationFn: (preview: string) => api<Import>("/api/staff/import/publish", { body: { confirm: true, preview } }),
    onSuccess: async (r) => { setConfirming(false); await refreshAll(); say(r.changed ? `Release ${r.release.release_no} is published. ${plural(r.changed, "row")} changed.` : "This snapshot was already published, so nothing changed."); },
    onError: async (e, preview) => { if ((await q.refetch()).data?.batch?.preview !== preview) say(message(e), true); },
  });
  // The question belongs to the preview it was asked about. When another window has replaced that one, the question closes.
  useEffect(() => setConfirming(false), [b?.preview]);
  // The pressed button is gone once the update is live, so the keyboard goes on from the next step.
  const [next, setNext] = useState<HTMLAnchorElement | null>(null);
  useEffect(() => { if (publish.data) next?.focus(); }, [next, publish.data]);
  const reviewed = review.isPending ? review.variables : b?.reviewed, differs = !!b?.changes.length;
  const blocked = !b ? "" : !b.ready ? "This file can’t be published until its conflicts and missing rows are fixed." : differs && !live && b.rejected.length && !reviewed ? "Review the quarantined rows first." : "";
  return (
    <Await q={q} what="data review">{d && <div className="stack-lg">
      <section><h2>Source catalog</h2><p>Release <b>{d.release.release_no}</b> is live. The sample update covers 2020, 2022 and 2024 and has deliberate mistakes in it.</p>
        <div className="row wrap"><Btn kind="solid" disabled={run.isPending} onClick={() => run.mutate({ url: "/api/staff/import/sample" })}>Load sample update</Btn><DownloadBtn url="/api/staff/import/raw.csv">Download the input file</DownloadBtn>
          <label className="btn line file">Choose a CSV<input type="file" accept=".csv,text/csv" onChange={(e) => { const f = e.target.files?.[0]; if (f) run.mutate({ url: "/api/staff/import/upload", raw: f }); e.target.value = ""; }} /></label></div>
        {refused && <div className="notice bad" role="alert"><Icon name="alert" /><p><b><bdi>{refused.file}</bdi></b> wasn’t loaded. {refused.why}{b && <> The {live ? "update" : "preview"} below is still from <b><bdi>{b.source}</bdi></b>.</>}</p></div>}
        <p className="hint">The CSV needs these columns: county_fips, county_name, year, total_residents, aapi_residents, synthetic. It stays on this server.</p></section>
      {b && <>
        <section key={b.preview}><h2><bdi>{b.source}</bdi></h2><p className="hint">{live ? "Published." : "A private preview. Readers still see the live release."}</p>
          <ul className="tiles">{[["Incoming rows", b.incoming], ["Repaired", b.repaired.length], ["Exact copies removed", b.duplicates.length], ["Quarantined", b.rejected.length], ["Valid unique rows", b.valid], ...(b.conflicts.length ? [["Conflicts", b.conflicts.length]] : []), ...(b.missing.length ? [["Missing rows", b.missing.length]] : [])].map(([n, v]) => <li key={n}><b>{num(Number(v))}</b>{n}</li>)}</ul>
          <Issues title="Repaired rows, still eligible" list={b.repaired} /><Issues title="Exact copies removed" list={b.duplicates} /><Issues title="Conflicting rows, which block publication" list={b.conflicts} open /><Issues title="Quarantined rows, left out" list={b.rejected} open />
          {b.missing.length > 0 && <div className="notice bad"><Icon name="alert" /><div><Cut list={b.missing} first={12}>{(shown) => <p>Missing: {shown.map((m) => `${m.county_name} ${m.year}`).join(", ")}.</p>}</Cut></div></div>}
          <div className="row wrap">{differs && !live && b.rejected.length > 0 && <Check label="I reviewed the quarantined rows and they should stay out" on={!!reviewed} set={(v) => review.mutate(v)} />}<DownloadBtn url="/api/staff/import/quality.csv">Download quality log</DownloadBtn></div></section>
        <section><h2>{live ? `What changed: release ${b.from} to release ${b.to}` : "What would change"}</h2>
          {!b.ready ? <p>The comparison appears here once {[b.conflicts.length && plural(b.conflicts.length, "conflicting row"), b.missing.length && plural(b.missing.length, "missing row")].filter(Boolean).join(" and ")} {b.conflicts.length + b.missing.length === 1 ? "is" : "are"} fixed.</p> : !differs ? <p>Nothing. This file matches the live release, so there is nothing to publish.</p> : <>
            {b.changes.slice(0, 6).map((c) => <div key={c.fips + c.year} className="before"><h3>{c.county} County, {c.year}</h3><Bars percent caption={`${c.county} share before and after`} bars={[{ id: "a", label: live ? "Before" : "Now", value: c.before.share, text: `${pct(c.before.share)}, ${num(c.before.aapi)}` }, { id: "b", label: live ? "After" : "Proposed", value: c.after.share, text: `${pct(c.after.share)}, ${num(c.after.aapi)}` }]} selected="b" /><p>{num(c.before.aapi)}{c.before.total !== c.after.total && ` of ${num(c.before.total)}`} {live ? "became" : "becomes"} {num(c.after.aapi)} of {num(c.after.total)} residents. That is {signed(c.points)} percentage points.</p></div>)}
            {b.changes.length > 6 && <p>These are the first 6 of {num(b.changes.length)} changes. The table has all of them.</p>}
            <Changes key={b.preview} list={b.changes} />
            <div className="scroll" tabIndex={0} role="region" aria-label="Statewide effect"><table className="tight"><caption>Statewide effect</caption><thead><tr><th scope="col">Year</th><th scope="col">{live ? "Count before" : "Count now"}</th><th scope="col">{live ? "Count after" : "Proposed"}</th><th scope="col">Difference</th><th scope="col">Share</th></tr></thead><tbody>{Object.entries(b.statewide).map(([y, s]) => <tr key={y}><th scope="row">{y}</th><td>{num(s.before.aapi)}</td><td>{num(s.after.aapi)}</td><td>{s.added ? `${s.added > 0 ? "+" : "−"}${num(Math.abs(s.added))}` : "0"}</td><td>{pct(s.before.share)}&nbsp;to&nbsp;{pct(s.after.share)}</td></tr>)}</tbody></table></div></>}
          <div className="row wrap">{!live && (differs || !b.ready) && <Btn kind="solid" disabled={!!blocked || review.isPending || publish.isPending} onClick={() => { publish.reset(); setConfirming(true); }}>Publish to demo</Btn>}{live ? <Link ref={setNext} className="btn solid" to="/report">See the updated report</Link> : <Btn onClick={() => run.mutate({ url: "/api/staff/import", method: "DELETE", body: { preview: b.preview } })}>Discard preview</Btn>}</div>{blocked && <p className="hint">{blocked}</p>}</section></>}
      <section><h2>Release history</h2><div className="scroll" tabIndex={0} role="region" aria-label="Release history"><table className="tight"><thead><tr><th scope="col">Release</th><th scope="col">Date</th><th scope="col">Note</th><th scope="col">Rows changed</th></tr></thead><tbody>{d.history.map((h, i) => <tr key={i}><th scope="row">{h.release_no}</th><td>{day(h.at)}</td><td><bdi>{h.note}</bdi></td><td>{num(h.changed_rows)}</td></tr>)}</tbody></table></div></section>
      {confirming && b && !live && <Confirm title="Publish this update?" action="Publish to demo" busy={publish.isPending} onNo={() => setConfirming(false)} onYes={() => publish.mutate(b.preview)}><p>{plural(b.changes.length, "county row")} will change on the maps, charts, report, search and downloads. The 2014, 2016 and 2018 figures stay as they are. Reset demo brings the first release back.</p>{publish.error ? <p className="invalid" role="alert">{message(publish.error)}</p> : null}</Confirm>}
    </div>}</Await>
  );
}
/** A long list starts short and says so, so nobody takes its first rows for all of them. */
function Cut<T>({ list, first = 50, children }: { list: T[]; first?: number; children: (shown: T[]) => ReactNode }) {
  const [all, setAll] = useState(false);
  return <>{list.length > first && <p className="row hint">{all ? "All" : `First ${first} of`} {num(list.length)}<button type="button" className="textlink" aria-expanded={all} onClick={() => setAll(!all)}>{all ? `Show the first ${first}` : `Show all ${num(list.length)}`}</button></p>}{children(all ? list : list.slice(0, first))}</>;
}
/** A damaged file can hold a cell of any length. The quality log keeps all of it. */
const brief = (text: string) => (text.length > 120 ? `${text.slice(0, 120)}…` : text);
function Issues({ title, list, open }: { title: string; list: Issue[]; open?: boolean }) {
  return list.length === 0 ? null : <details open={open} className="issues"><summary>{title} ({list.length})</summary><Cut list={list}>{(shown) => <div className="scroll" tabIndex={0} role="region" aria-label={title}><table className="tight"><thead><tr><th scope="col">File row</th><th scope="col">County</th><th scope="col">Reason</th><th scope="col">Original</th><th scope="col">Proposed</th></tr></thead><tbody>{shown.map((x, i) => <tr key={i}><th scope="row">{x.row}</th><td>{brief(`${x.original.county_name?.trim() ?? ""} ${x.original.year ?? ""}`)}</td><td>{brief(x.reason)}</td><td>{x.changes ? x.changes.map((c) => <code key={c.field}>{c.field}: “{brief(c.from)}”</code>) : <code>{brief(Object.values(x.original).join(", "))}</code>}</td><td>{x.changes ? x.changes.map((c) => <code key={c.field}>“{c.to}”</code>) : "Left out"}</td></tr>)}</tbody></table></div>}</Cut></details>;
}
function Changes({ list }: { list: Change[] }) {
  return <details className="issues"><summary>Changed rows, before and after ({list.length})</summary><Cut list={list}>{(shown) => <div className="scroll" tabIndex={0} role="region" aria-label="Changed rows, before and after"><table className="tight"><thead><tr>{["County", "Year", "Count before", "Count after", "Residents before", "Residents after", "Share before", "Share after", "Points"].map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead><tbody>{shown.map((c) => <tr key={c.fips + c.year}><th scope="row">{c.county}</th><td>{c.year}</td><td>{num(c.before.aapi)}</td><td>{num(c.after.aapi)}</td><td>{num(c.before.total)}</td><td>{num(c.after.total)}</td><td>{pct(c.before.share)}</td><td>{pct(c.after.share)}</td><td>{signed(c.points, 2)}</td></tr>)}</tbody></table></div>}</Cut></details>;
}

/* ---- census mapping ---- */

interface CensusDoc { header: string[]; rows: { geoid: string; name: string | null; raw: (string | null)[]; total: number; asian_alone: number; nhpi_alone: number; margins: Record<string, number | null> }[]; distinct: number; matched: number; source: string; period: string; level: string; owner: string }
function Census() {
  const q = useQuery(get<CensusDoc>("/api/staff/census")), d = q.data, [geoid, setGeoid] = useState("36081"), r = d?.rows.find((x) => x.geoid === geoid);
  return (
    <Await q={q} what="the mapping">{d && r && <div className="stack-lg">
      <section><SyntheticTag>Synthetic schema preview · excluded from publication</SyntheticTag><h2>Preview Census field mapping</h2><p>This shows how a real county table could be read. The values are invented and no Census request is made.</p>
        <dl className="facts wide"><div><dt>Intended source</dt><dd>{d.source}</dd></div><div><dt>Period</dt><dd>{d.period}</dd></div><div><dt>Geography</dt><dd>{d.level}</dd></div><div><dt>Margins of error</dt><dd>Unavailable in this sample</dd></div><div><dt>Data owner</dt><dd>{d.owner}</dd></div><div><dt>Validation</dt><dd>{d.distinct === 62 && d.matched === 62 ? "Passed: 62 distinct county keys, all 62 match" : `Check: ${d.distinct} keys, ${d.matched} match`}</dd></div></dl>
        <Select label="County" value={geoid} options={d.rows.map((x) => ({ code: x.geoid, label: x.name ?? x.geoid }))} onPick={setGeoid} /></section>
      <section><h2>{r.name} County</h2><p className="geoid"><span><small>State</small>{geoid.slice(0, 2)}</span>+<span><small>County</small>{geoid.slice(2)}</span>=<span><small>GEOID</small>{geoid}</span></p>
        <div className="scroll" tabIndex={0} role="region" aria-label="Field mapping"><table className="tight"><caption>Raw row beside its mapped fields</caption><thead><tr><th scope="col">Source column</th><th scope="col">Raw value</th><th scope="col">Mapped to</th></tr></thead><tbody>{d.header.map((h, i) => <tr key={h}><th scope="row"><code>{h}</code></th><td>{r.raw[i] ?? "null"}</td><td>{({ B02001_001E: `Total population, ${num(r.total)}`, B02001_005E: `Asian alone, ${num(r.asian_alone)}`, B02001_006E: `Native Hawaiian and Other Pacific Islander alone, ${num(r.nhpi_alone)}`, NAME: "Label only", state: "First two digits of the GEOID", county: "Last three digits of the GEOID" } as Record<string, string>)[h] ?? (h.endsWith("M") ? "Margin of error, unavailable" : "Not used")}</td></tr>)}</tbody></table></div></section>
      <section><h2>What a real release would need</h2><ul className="points"><li>The two “alone” columns leave out multiracial respondents. Adding them doesn’t give a full AAPI count.</li><li>The demo’s AAPI figure is a separate, hypothetical field with its own definition.</li><li>Margins of error can’t simply be added together.</li><li>Someone has to approve the group definition, the boundary year, suppressed values and every change made to the data.</li></ul></section></div>}</Await>
  );
}

/* ---- inspectors ---- */

interface Row { id: string; age?: number; year: number; county: string; birthplace?: string; ancestry?: string; earnings?: number | null; personal_income?: number | null; household_income: number | null; employment?: string; weight: number; household_id: number; household_size?: number; tenure?: string; household_type?: string; because: { label: string; value: string }[] }
function Inspect() {
  const [p] = useSearchParams(), saved = useQuery(get<{ analyses: Saved[] }>("/api/analyses")), { dict } = useDictionary();
  const list = (saved.data?.analyses ?? []).filter((x) => !x.problem), [id, setId] = useState(""), [group, setGroup] = useState<"match" | "base">("match"), [page, setPage] = useState(1), [open, setOpen] = useState<number | null>(null), [link, setLink] = useState("");
  const pasted = useMemo(() => { try { return link ? decode(new URL(link, location.origin).searchParams.get("q") ?? "") : null; } catch { return null; } }, [link]);
  const spec: Spec | null = pasted ?? (p.get("q") && !id ? decode(p.get("q")!) : null) ?? (list.find((x) => String(x.id) === id) ?? [...list].sort((a, b) => a.id - b.id)[0])?.spec ?? null;
  const q = useQuery({ ...ask<{ rows: Row[]; profiles: number; weight: number; page: number; size: number; unit: string }>("/api/staff/inspect", { spec: spec && complete(spec), group, page }), enabled: !!spec, placeholderData: (x) => x }), d = q.data, people = d?.unit === "people";
  const usd = (n: number | null | undefined) => (n == null ? "Unknown" : money(n)), key = JSON.stringify(spec);
  useEffect(() => { setPage(1); setOpen(null); }, [key, group]);
  return (
    <div className="stack-lg"><section><h2>Inspect mock records</h2><p>Every row is an invented profile that carries weight in the chosen analysis. Nobody here is real, and readers only ever see totals.</p>
      <div className="filters"><Select label="Analysis" value={id} options={[{ code: "", label: p.get("q") ? "From the last screen" : "First example" }, ...list.map((x) => ({ code: String(x.id), label: x.name }))]} onPick={(v) => { setId(v); setLink(""); }} /><label className="field grow"><span className="cap">Or paste an analysis link</span><input value={link} onChange={(e) => setLink(e.target.value)} aria-invalid={!!link && !pasted} /></label><Segmented label="Show" showLabel value={group} options={[{ id: "match", label: "Matched" }, { id: "base", label: "Starting group" }]} onPick={setGroup} /></div>
      {link && !pasted && <p className="invalid" role="alert">That isn’t an analysis link from this demo.</p>}
      {spec && <p>{spec.year}. {[...leaves(complete(spec).base), ...leaves(complete(spec).match)].map((r) => { const c = chip(r, dict); return `${c.name}: ${c.value}`; }).join("; ") || "Everyone"}. <Link to={analyzeLink(complete(spec))}>Open in Analyze</Link></p>}</section>
      <Await q={q} what="records">{d && <section aria-busy={q.isPlaceholderData}><p role="status"><b>{plural(d.profiles, people ? "profile" : "household")}</b> representing {num(d.weight)} simulated {d.unit}</p>
        <div className="scroll" tabIndex={0} role="region" aria-label="Mock records"><table className="tight"><thead><tr>{(people ? ["Mock ID", "Age", "Snapshot", "County", "Birthplace", "Ancestry", "Annual earnings", "Personal income", "Household income", "Employment", "Weight", "Why it qualifies"] : ["Mock ID", "Snapshot", "County", "Size", "Type", "Home", "Household income", "Weight", "Why it qualifies", "Members"]).map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead>
          <tbody>{d.rows.map((r) => <Record key={r.id} open={open === r.household_id} cols={10} roster={r.household_id}><th scope="row">{r.id}</th>{people && <td>{r.age}</td>}<td>{r.year}</td><td>{r.county}</td>{people ? <><td>{r.birthplace}</td><td>{r.ancestry}</td><td>{(r.age ?? 0) < 16 ? "Not applicable" : usd(r.earnings)}</td><td>{(r.age ?? 0) < 16 ? "Not applicable" : usd(r.personal_income)}</td><td>{usd(r.household_income)}</td><td>{r.employment}</td></> : <><td>{r.household_size}</td><td>{r.household_type}</td><td>{r.tenure}</td><td>{usd(r.household_income)}</td></>}<td>{num(r.weight)}</td><td className="reason">{r.because.map((x) => `${x.label}: ${x.value}`).join("; ") || "No rule"}</td>{!people && <td><Btn kind="quiet" aria-expanded={open === r.household_id} onClick={() => setOpen(open === r.household_id ? null : r.household_id)}>Roster</Btn></td>}</Record>)}</tbody></table></div>
        <Pager page={d.page} size={d.size} total={d.profiles} go={setPage} /></section>}</Await></div>
  );
}
function Record({ children, open, roster, cols }: { children: ReactNode; open: boolean; roster: number; cols: number }) {
  const q = useQuery({ ...get<{ members: { id: string; member_no: number; relationship: string; age: number; birthplace: string; language: string | null; earnings: number | null; weight: number }[] }>(`/api/staff/households/${roster}`), enabled: open });
  return <><tr>{children}</tr>{open && <tr className="roster"><td colSpan={cols}>{q.data ? <ul>{q.data.members.map((m) => <li key={m.id}><b>Member {m.member_no}, {m.relationship.toLowerCase()}</b>, age {m.age}, {m.birthplace}, speaks {m.language ?? "an unknown language"}, {m.age < 16 ? "earnings not applicable" : m.earnings == null ? "earnings unknown" : `earns ${money(m.earnings)}`} <span className="hint">{m.id}</span></li>)}</ul> : "Loading…"}</td></tr>}</>;
}

/* ---- archive editor ---- */

/** A form keeps only what a person has changed, until it is saved. Every other field follows the saved values. */
function useEdits<T extends object>(saved: T) {
  const [edits, setEdits] = useState<Partial<T>>({}), v: T = { ...saved, ...edits };
  const without = (o: Partial<T>, than: T) => Object.fromEntries(Object.entries(o).filter(([k, x]) => !same(x, than[k as keyof T]))) as Partial<T>;
  return { v, changed: !same(v, saved), edit: (o: Partial<T>) => setEdits((old) => without({ ...old, ...o }, saved)), stored: (sent: T) => setEdits((old) => without(old, sent)), clear: () => setEdits({}) };
}

interface Draft { id: string; description: string; rights: string; subjects: string[]; saved_at: string }
function Editor() {
  const [p, set] = useSearchParams(), id = p.get("item") ?? "DEMO-003", [find, setFind] = useState(""), typed = useDebounced(find.trim(), 180);
  const item = useQuery(get<Item>(`/api/archive/${id}`)), drafts = useQuery({ ...get<{ drafts: Draft[] }>("/api/staff/drafts"), refetchOnMount: "always" });
  const hits = useQuery({ ...get<{ results: Hit[] }>(`/api/search?kind=item&size=6&q=${encodeURIComponent(typed)}`), enabled: !!typed });
  const draft = drafts.data?.drafts.find((x) => x.id === id);
  return (
    <div className="stack-lg"><section><h2>Archive editor</h2><div className="filters"><label className="field grow"><span className="cap">Find an object</span><input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Title or subject" /></label>{drafts.data && drafts.data.drafts.length > 0 && <Select label="Open a draft" value="" options={[{ code: "", label: plural(drafts.data.drafts.length, "draft") }, ...drafts.data.drafts.map((x) => ({ code: x.id, label: x.id }))]} onPick={(v) => v && set({ item: v })} />}</div>
      {typed && hits.data && <ul className="links">{hits.data.results.map((h) => <li key={h.id}><button type="button" className="textlink" onClick={() => { set({ item: h.id.slice(5) }); setFind(""); }}>{h.title}</button><span className="hint">{h.county}</span></li>)}{!hits.data.results.length && <li>No object matches.</li>}</ul>}</section>
      <Await q={item} what="this object">{item.data && drafts.data && <Form key={id} item={item.data} draft={draft} />}</Await></div>
  );
}
function Form({ item, draft }: { item: Item; draft?: Draft }) {
  const { v, changed, edit, stored, clear } = useEdits(draft ? { description: draft.description, rights: draft.rights, subjects: draft.subjects } : { description: String(item.dc.description), rights: String(item.dc.rights), subjects: item.subjects.map((s) => s.label) });
  const [word, setWord] = useState(""), [confirming, setConfirming] = useState(false);
  const wrong = !v.description.trim() ? "Write a description." : !v.rights.trim() ? "Write a rights statement." : !v.subjects.length ? "Add at least one subject." : "";
  const url = `/api/staff/drafts/${item.id}`, bad = (e: unknown) => say(message(e), true);
  // The service's answer is shown at once. The requests that follow can finish in any order without bringing old text back.
  const keep = (...now: Draft[]) => client.setQueryData<{ drafts: Draft[] }>(["/api/staff/drafts"], (d) => d && { ...d, drafts: [...now, ...d.drafts.filter((x) => x.id !== item.id)] });
  const save = useMutation({ mutationFn: (sent: typeof v) => api<Draft>(url, { method: "PUT", body: sent }), onSuccess: async (d, sent) => { keep(d); await refreshAll(); stored(sent); say("Draft saved. Readers don’t see it yet."); }, onError: bad });
  const drop = useMutation({ mutationFn: () => api(url, { method: "DELETE" }), onSuccess: async () => { keep(); await refreshAll(); clear(); say("Draft removed."); }, onError: bad });
  const publish = useMutation({ mutationFn: () => api<Item>(`${url}/publish`, { body: { confirm: true } }), onSuccess: async (i) => { client.setQueryData([`/api/archive/${item.id}`], i); keep(); setConfirming(false); await refreshAll(); say("Published. Search and connections are up to date."); }, onError: bad });
  const addWord = () => { const w = word.trim().replace(/\s+/g, " "); if (w && v.subjects.length < 8 && !v.subjects.some((s) => s.toLowerCase() === w.toLowerCase())) edit({ subjects: [...v.subjects, w] }); setWord(""); };
  return (
    <div className="editor"><section><h2>{item.title}</h2><p className="hint">{item.id}, in <Link to={`/exhibits/${item.exhibit.id}`}>{item.exhibit.title}</Link>. {draft ? `A draft was saved ${day(draft.saved_at)}.` : "No draft."}</p>
      <form onSubmit={(e) => { e.preventDefault(); if (!wrong) save.mutate(v); }}>
        <label className="field"><span className="cap">Description</span><textarea rows={4} maxLength={2000} value={v.description} onChange={(e) => edit({ description: e.target.value })} required /></label>
        <div className="field"><span className="cap">Subjects</span><div>{v.subjects.map((s) => <span key={s} className="pill">{s}<button type="button" aria-label={`Remove ${s}`} onClick={() => edit({ subjects: v.subjects.filter((x) => x !== s) })}><Icon name="close" size={12} /></button></span>)}</div><div className="row"><input aria-label="New subject" value={word} maxLength={60} onChange={(e) => setWord(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); addWord(); } }} /><Btn icon="plus" onClick={addWord} disabled={!word.trim() || v.subjects.length >= 8}>Add subject</Btn></div></div>
        <label className="field"><span className="cap">Rights</span><textarea rows={2} maxLength={500} value={v.rights} onChange={(e) => edit({ rights: e.target.value })} required /></label>
        <p className="invalid" role="alert">{wrong}</p>
        <div className="row wrap"><Btn type="submit" kind={changed ? "solid" : "line"} disabled={!!wrong || !changed || save.isPending}>Save draft</Btn><Btn kind={draft && !changed ? "solid" : "line"} disabled={!draft || changed || publish.isPending} onClick={() => setConfirming(true)}>Publish to demo</Btn>{draft && <Btn kind="quiet" icon="trash" onClick={() => drop.mutate()}>Remove draft</Btn>}</div>{(changed || !draft) && <p className="hint">Save a draft before publishing.</p>}</form></section>
      <section><h2>Preview</h2><div className="preview"><ItemBody i={item} /><h3>{item.title}</h3><p>{v.description}</p><p>{v.subjects.map((s) => <span key={s} className="pill">{s}</span>)}</p><p className="hint">{v.rights}</p></div><details className="how"><summary>All 15 Dublin Core fields, with these edits</summary><DublinCore dc={{ ...item.dc, description: v.description, rights: v.rights, subject: v.subjects }} /></details><p><Link className="textlink" to={`/archive/${item.id}`}>See what readers see now</Link></p></section>
      {confirming && <Confirm title="Publish this edit?" action="Publish to demo" busy={publish.isPending} onNo={() => setConfirming(false)} onYes={() => publish.mutate()}><p>Readers will see the new description, subjects and rights. Search and connections update at the same time. The identifier stays {item.id}.</p></Confirm>}</div>
  );
}

/* ---- requests and milestones ---- */

interface Consult { id: string; partner: string; program: string; question: string; counties: string[]; year: number; owner: string; status: string; note: string }
interface Mile { id: number; task: string; owner: string; due: string; deliverable: string; state: string }
interface Work { consultations: Consult[]; milestones: Mile[]; release: Release }
const useWork = () => useQuery({ ...get<Work>("/api/staff/workspace"), refetchOnMount: "always" });
interface Ev { county: { name: string; now: { aapi: number; total: number; share: number } }; compare: { name: string; now: { aapi: number; total: number; share: number } } | null; gap: number; formula: string; sentence: string }

function Requests() {
  const q = useWork(), c = q.data?.consultations[0];
  return <Await q={q} what="requests">{c && <Consultation key={c.id} c={c} release={q.data!.release.release_no} refetch={q.refetch} />}</Await>;
}
function Consultation({ c, release, refetch }: { c: Consult; release: number; refetch: () => Promise<unknown> }) {
  const { v, changed, edit, stored } = useEdits({ status: c.status, note: c.note });
  const save = useMutation({ mutationFn: (sent: typeof v) => api<Work>(`/api/staff/consultations/${c.id}`, { method: "PUT", body: sent }), onSuccess: async (w, sent) => { client.setQueryData(["/api/staff/workspace"], w); await refetch(); stored(sent); say("Request updated."); }, onError: (e) => say(message(e), true) });
  const e = useQuery(get<Ev>(`/api/atlas/evidence?county=${c.counties[0]}&compare=${c.counties[1]}&year=${c.year}`)), d = e.data, rows = d ? [d.county, ...(d.compare ? [d.compare] : [])] : [];
  const spec = complete({ year: c.year, counties: [...c.counties].sort(), match: { all: [{ field: "aapi", op: "eq", value: 1 }], any: [], none: [] }, measure: "rate" });
  return (
    <div className="editor"><section className="no-print"><h2>{c.id}</h2><SyntheticTag>Fictional request</SyntheticTag><dl className="facts wide"><div><dt>From</dt><dd>{c.partner}</dd></div><div><dt>Program</dt><dd>{c.program}</dd></div><div><dt>Owner</dt><dd>{c.owner}</dd></div></dl><blockquote>{c.question}</blockquote>
      <form onSubmit={(x) => { x.preventDefault(); save.mutate(v); }}><Select label="Status" value={v.status} options={["Open", "In progress", "Answered"].map((s) => ({ code: s, label: s }))} onPick={(status) => edit({ status })} /><label className="field"><span className="cap">Private note</span><textarea rows={4} maxLength={2000} value={v.note} onChange={(x) => edit({ note: x.target.value })} aria-describedby="private" /></label><p className="hint" id="private">The partner doesn’t see this note.</p><div className="row wrap"><Btn kind="solid" type="submit" disabled={save.isPending || !changed}>Save</Btn><Link className="btn line" to={`/explore?county=${c.counties[0]}&compare=${c.counties[1]}&year=${c.year}&layer=counties&metric=share`}>Open the comparison</Link><Link className="btn line" to={analyzeLink(spec)}>Open in Analyze</Link></div><p className="hint">Nothing is sent. This demo has no way to contact anyone.</p></form></section>
      <section className="response"><div className="row between no-print"><h2>Response to print</h2><Btn icon="print" onClick={() => print()}>Print</Btn></div>
        <Await q={e} what="the response">{d && <article><h3>{rows.map((r) => r.name).join(" and ")}, {c.year}</h3><p>{d.sentence}</p><Bars percent compare={rows[1]?.name} caption="Share by county" bars={rows.map((r) => ({ id: r.name, label: r.name, value: r.now.share, text: pct(r.now.share) }))} />
          <div className="scroll" tabIndex={0} role="region" aria-label="County figures"><table className="tight"><caption>Sample AAPI share of residents, {c.year}</caption><thead><tr><th scope="col">County</th><th scope="col">In the group</th><th scope="col">All residents</th><th scope="col">Share</th></tr></thead><tbody>{rows.map((r) => <tr key={r.name}><th scope="row">{r.name}</th><td>{num(r.now.aapi)}</td><td>{num(r.now.total)}</td><td>{pct(r.now.share)}</td></tr>)}</tbody></table></div>
          <p><b>Denominator.</b> {d.formula}. Each county is divided by its own residents, so the two shares don’t add up to anything.</p><p><b>Caution.</b> These figures describe whole counties. They say nothing about one neighborhood or person.</p><p className="hint">Data release {release}. {DISCLOSURE} Independent demo.</p></article>}</Await></section></div>
  );
}
function Milestones() {
  const q = useWork(), set = useMutation({ mutationFn: (m: { id: number; state: string }) => api(`/api/staff/milestones/${m.id}`, { method: "PUT", body: { state: m.state } }), onSuccess: () => { void q.refetch(); say("Milestone updated."); }, onError: (e) => say(message(e), true) }), list = q.data?.milestones ?? [], done = list.filter((m) => m.state === "Complete").length;
  return (
    <Await q={q} what="milestones"><section><h2>Statewide report, sample plan</h2><p role="status"><b>{done} of {list.length}</b> complete</p><div className="stack" role="img" aria-label={`${done} of ${list.length} complete`}><i className="known" style={{ width: `${(100 * done) / Math.max(1, list.length)}%` }} /></div>
      <ul className="miles">{list.map((m) => <li key={m.id}><div><h3>{m.task}</h3><p>{m.deliverable}</p><p className="hint">{m.owner}, due {day(m.due)}</p></div><div className="row"><Select label="Status" value={m.state} options={["Pending", "In progress", "Ready for review", "Complete"].map((s) => ({ code: s, label: s }))} onPick={(state) => set.mutate({ id: m.id, state })} />{m.state !== "Complete" && <Btn icon="check" onClick={() => set.mutate({ id: m.id, state: "Complete" })}>Mark review complete</Btn>}</div></li>)}</ul><p className="hint">Illustrative dates and roles. This isn’t a real schedule.</p></section></Await>
  );
}
