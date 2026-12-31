import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState, useSyncExternalStore } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import { KINDS, openLink } from "../components/Shell";
import { Await, Btn, Icon, Marked, Pager, Select, SyntheticTag } from "../components/ui";
import { get, useAtlas, useDebounced, useTitle } from "../lib/data";
import { ended, plural } from "../lib/format";
import type { Hit } from "../lib/types";

export function SearchPage() {
  useTitle("Search");
  const [p, set] = useSearchParams(), [text, setText] = useState(p.get("q") ?? ""), typed = useDebounced(text.trim(), 180), atlas = useAtlas(), query = p.get("q") ?? "";
  const change = (o: Record<string, string>) => set((old) => { const n = new URLSearchParams(old); if (!("page" in o)) n.delete("page"); for (const [k, v] of Object.entries(o)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: !("page" in o), preventScrollReset: true });
  useEffect(() => { if (typed !== query) change({ q: typed }); }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps
  const seen = useRef(query);
  useEffect(() => { if (query !== seen.current) { seen.current = query; setText((t) => (t.trim() === query ? t : query)); } }, [query]);
  const q = useQuery({ ...get<{ total: number; kinds: Record<string, number>; results: Hit[]; page: number; size: number }>(`/api/search?${p}`), enabled: !!query, placeholderData: (x) => x }), d = query ? q.data : undefined;
  const kind = p.get("kind") ?? "", county = p.get("county") ?? "";
  return (
    <div className="page"><h1>Search</h1>
      <form role="search" className="filters" onSubmit={(e) => e.preventDefault()}>
        <label className="field grow"><span className="cap">Search everything</span><input type="search" value={text} maxLength={120} onChange={(e) => setText(e.target.value)} placeholder="Counties, neighborhoods, objects, services" /></label>
        <Select label="Record kind" value={kind} options={[{ code: "", label: "Any" }, ...Object.entries(KINDS).map(([code, k]) => ({ code, label: `${k.name}${d?.kinds[code] ? ` (${d.kinds[code]})` : ""}` }))]} onPick={(k) => change({ kind: k })} />
        <Select label="County" value={county} options={[{ code: "", label: "Any" }, ...(atlas.data?.counties ?? []).map((c) => ({ code: c.fips, label: c.name }))]} onPick={(c) => change({ county: c })} />
        {(kind || county) && <Btn icon="close" onClick={() => change({ kind: "", county: "" })}>Clear filters</Btn>}
      </form>
      {!query ? <p>Type a word to search counties, neighborhoods, subjects, exhibits, archive objects, organizations and services.</p> : <Await q={q} what="results">{d && <>
        <p role="status"><b>{plural(d.total, "result")}</b> for “{query}”</p>
        {d.total === 0 && <div className="none"><p>Nothing matches. Try fewer letters, another word{kind || county ? ", or clear the filters" : ""}.</p>{(kind || county) && <Btn onClick={() => change({ kind: "", county: "" })}>Clear filters</Btn>}</div>}
        <ul className="hits" aria-busy={q.isPlaceholderData}>{d.results.map((h) => (
          <li key={h.id}><Icon name={KINDS[h.kind]?.icon ?? "list"} /><div><h2><Link to={openLink(h.id, h.fips)} state={{ back: location.pathname + location.search }}><Marked bits={h.titleParts} /></Link></h2>{h.parts.length > 0 && <p><Marked bits={h.parts} /></p>}<p className="hint">{KINDS[h.kind]?.name}{h.county && h.kind !== "county" ? ` in ${h.county} County` : ""}</p></div>
            <div className="row wrap"><Link className="btn line" to={`/connections/${h.id}`}>Connections</Link>{h.fips && <Link className="btn line" to={`/explore?county=${h.fips}`}>View on map</Link>}{h.kind === "county" && <Link className="btn line" to={`/directory?county=${h.fips}`}>Services</Link>}</div></li>))}</ul>
        <Pager page={d.page} size={d.size} total={d.total} go={(n) => { change({ page: String(n) }); scrollTo(0, 0); }} /></>}</Await>}
    </div>
  );
}

interface Near { id: string; kind: string; title: string; fips: string | null; relation: string; label: string; way: "in" | "out" }
interface Hub { node: { id: string; kind: string; title: string; fips: string | null; body: string }; counties: string[]; path: { id: string; title: string }[]; total: number; page: number; size: number; neighbors: Near[] }
const RING = 8;
const phone = matchMedia("(max-width: 760px)"), onPhone = (f: () => void) => { phone.addEventListener("change", f); return () => phone.removeEventListener("change", f); };
/** Where a linked record sits, in percent. A phone has no room beside the middle one, so there they fill two columns above and below it. */
function place(i: number, all: number, narrow: boolean): { x: number; y: number } {
  if (narrow) { const columns = all > 2 ? 2 : 1, row = Math.floor(i / columns), above = Math.ceil(all / columns / 2); return { x: columns === 1 || (all % 2 && i === all - 1) ? 50 : i % 2 ? 75 : 25, y: 50 + 20 * (row < above ? row - above : row - above + 1) }; }
  const t = -Math.PI / 2 + (i * 2 * Math.PI) / all + (all === 2 ? Math.PI / 2 : 0);
  return { x: 50 + 37 * Math.cos(t), y: 50 + 39 * Math.sin(t) };
}
/** The selected record sits in the middle. Its direct links settle around it, and the same list sits beside it. */
export function Connections() {
  const id = useParams().id ?? "", [p, set] = useSearchParams(), page = Number(p.get("page")) || 1, via = p.get("via"), nav = useNavigate(), atlas = useAtlas(), narrow = useSyncExternalStore(onPhone, () => phone.matches);
  const q = useQuery({ ...get<Hub>(`/api/connections/${id}?page=${page}${via ? `&via=${encodeURIComponent(via)}` : ""}`), placeholderData: (x) => x }), d = q.data, fresh = d?.node.id === id;
  const [why, setWhy] = useState<string | null>(null);
  const path = d ? [...d.path, d.node] : [];
  useTitle(d ? `${d.node.title}, connections` : "Connections");
  useEffect(() => setWhy(null), [id, page]);
  // Going to a record that is already on the path shortens the path to it, so no step appears twice.
  const to = (x: string) => { const at = path.findIndex((s) => s.id === x), steps = (at < 0 ? path : path.slice(0, at)).slice(-6); return `/connections/${x}${steps.length ? `?via=${steps.map((s) => s.id).join(",")}` : ""}`; };
  const names = new Map(atlas.data?.counties.map((c) => [c.fips, c.name])), chosen = d?.neighbors.find((n) => n.id === why);
  // Keep every record that was just on screen, so the picked one travels to the center.
  const spots = d ? [{ id: d.node.id, kind: d.node.kind, title: d.node.title, x: 50, y: 50, hub: true, n: null as Near | null }, ...d.neighbors.slice(0, RING).map((n, i, all) => ({ id: n.id, kind: n.kind, title: n.title, ...place(i, all.length, narrow), hub: false, n }))] : [];
  const line = (n: Near) => (n.way === "out" ? `“${d?.node.title}” ${n.relation} “${n.title}”` : `“${n.title}” ${n.relation} “${d?.node.title}”`);
  return (
    <div className="page">
      <nav aria-label="Path" className="crumbs"><Link to="/search">Search</Link>{d?.path.map((s) => <Link key={s.id} to={to(s.id)}>{s.title}</Link>)}{d && <span aria-current="page">{d.node.title}</span>}</nav>
      <Await q={q} what="connections">{d && <div className="connect" aria-busy={!fresh}>
        <header><p className="hint">{KINDS[d.node.kind]?.name}</p><h1>{d.node.title}</h1>{d.node.body !== d.node.title && <p>{d.node.body}</p>}
          <div className="row wrap"><Link className="btn solid" to={openLink(d.node.id, d.node.fips)}>Open record</Link>{[1, 2].includes(d.counties.length) && <Link className="btn line" to={`/explore?county=${d.counties.join("&compare=")}`}>View on map</Link>}<Btn icon="left" onClick={() => void nav(-1)}>Back</Btn>{path.length > 1 && <Btn icon="replay" onClick={() => void nav(to(path[0]!.id))}>Reset</Btn>}</div>
          {d.counties.length > 0 && <p className="hint">{d.counties.length === 1 ? "County" : "Counties"}: {d.counties.map((c) => names.get(c)).join(", ")}. Population figures are shown by county only.</p>}</header>
        <div className="orbit" role="group" aria-label={`Records linked to ${d.node.title}. The list has the same records.`}>
          <svg viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden="true" key={d.node.id + d.page}>{spots.slice(1).map((s) => <polyline key={s.id} points={`50,50 ${narrow ? `50,${s.y} ` : ""}${s.x},${s.y}`} />)}</svg>
          {spots.slice(1).map((s) => <span key={`l${s.id}`} className="orbit-label" style={{ left: `${50 + (s.x - 50) * 0.53}%`, top: `${50 + (s.y - 50) * 0.53}%` }}>{s.n?.label}</span>)}
          {[...spots].sort((a, b) => a.id.localeCompare(b.id)).map((s) => <button key={s.id} type="button" className={`node ${s.hub ? "hub" : ""}`} style={{ left: `${s.x}%`, top: `${s.y}%` }} aria-current={s.hub || undefined} onClick={() => !s.hub && void nav(to(s.id))}><Icon name={KINDS[s.kind]?.icon ?? "list"} size={15} /><span>{s.title}</span></button>)}
        </div>
        <section className="near"><h2>{plural(d.total, "linked record")}</h2><ul>{d.neighbors.map((n) => <li key={n.id}><div><small>{n.label}</small><Link to={to(n.id)}>{n.title}</Link><span className="hint">{KINDS[n.kind]?.name}{n.fips && n.kind !== "county" ? `, ${names.get(n.fips)}` : ""}</span></div><Btn kind="quiet" aria-expanded={why === n.id} onClick={() => setWhy(why === n.id ? null : n.id)}>Why related?</Btn>{why === n.id && chosen && <p className="why" role="status">{ended(line(chosen))} This link is stored in the archive database. It isn’t guessed from names or distance.</p>}</li>)}</ul>
          <Pager page={d.page} size={d.size} total={d.total} go={(n) => set((o) => { o.set("page", String(n)); return o; }, { preventScrollReset: true })} /></section>
      </div>}</Await>
    </div>
  );
}

export function Directory() {
  useTitle("Community directory");
  const [p, set] = useSearchParams(), atlas = useAtlas();
  const q = useQuery({ ...get<{ total: number; page: number; size: number; organizations: { org_id: string; name: string; about: string; sites: number }[]; services: { code: string; label: string }[] }>(`/api/organizations?${p}`), placeholderData: (x) => x }), d = q.data;
  const change = (k: string) => (v: string) => set((o) => { o.delete("page"); if (v) o.set(k, v); else o.delete(k); return o; });
  return (
    <div className="page"><h1>Community directory</h1><p className="lead">Fictional organizations and the services each site lists. A listing doesn’t show capacity, eligibility or use.</p>
      <div className="filters"><Select label="County" value={p.get("county") ?? ""} options={[{ code: "", label: "Any" }, ...(atlas.data?.counties ?? []).map((c) => ({ code: c.fips, label: c.name }))]} onPick={change("county")} /><Select label="Service" value={p.get("service") ?? ""} options={[{ code: "", label: "Any" }, ...(d?.services ?? [])]} onPick={change("service")} /></div>
      <Await q={q} what="the directory">{d && <><p role="status"><b>{plural(d.total, "organization")}</b></p>{d.total === 0 && <p>No organization lists this service here. That isn’t the same as no service existing.</p>}<ul className="hits">{d.organizations.map((o) => <li key={o.org_id}><Icon name="home" /><div><h2><Link to={`/directory/${o.org_id}`}>{o.name}</Link></h2><p>{o.about}</p><p className="hint">{plural(o.sites, "site")}</p></div></li>)}</ul><Pager page={d.page} size={d.size} total={d.total} go={(n) => { set((o) => { o.set("page", String(n)); return o; }); scrollTo(0, 0); }} /></>}</Await></div>
  );
}
interface Org { org_id: string; name: string; about: string; source: string; sites: { site_id: string; label: string; county: string; fips: string; step_free: string; checked_on: string | null; offers: { service: string; hours: string | null; languages: string[]; languages_known: boolean }[] }[] }
export function OrganizationPage() {
  const { id } = useParams(), q = useQuery(get<Org>(`/api/organizations/${id}`)), o = q.data;
  useTitle(o?.name ?? "Organization");
  return (
    <div className="page"><p><Link className="textlink" to="/directory">Community directory</Link></p><Await q={q} what="this organization">{o && <article>
      <SyntheticTag>Fictional organization</SyntheticTag><h1>{o.name}</h1><p className="lead">{o.about}</p><p><Link className="btn line" to={`/connections/organization:${o.org_id}`}>Connections</Link></p>
      {o.sites.map((s) => <section key={s.site_id} className="site"><h2>{s.label}, {s.county} County</h2><p>Step-free access: <b>{s.step_free}</b>. {s.checked_on ? `Checked ${s.checked_on}` : "Not checked yet"}. <Link to={`/explore?county=${s.fips}&overlays=organizations`}>View on map</Link></p>
        <div className="scroll" tabIndex={0} role="region" aria-label={`Services at ${s.label}`}><table className="tight"><thead><tr><th scope="col">Service</th><th scope="col">Hours</th><th scope="col">Languages</th></tr></thead><tbody>{s.offers.map((f) => <tr key={f.service}><th scope="row">{f.service}</th><td>{f.hours ?? "Hours not confirmed yet"}</td><td>{f.languages_known ? f.languages.join(", ") : "Languages not confirmed yet"}</td></tr>)}</tbody></table></div></section>)}
      <p className="hint">{o.source}. No contact details are given because no such organization exists.</p></article>}</Await></div>
  );
}
