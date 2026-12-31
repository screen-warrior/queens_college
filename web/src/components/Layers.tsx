import { useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { Link } from "react-router";
import { create } from "zustand";
import { get } from "../lib/data";
import { num, plural } from "../lib/format";
import { useMotion } from "../lib/motion";
import type { Facility, Flow, HistoryPlace, OverlayId, Route, Site } from "../lib/types";
import type { GroupInfo, MapHandle, Overlays, Picked } from "./AtlasMap";
import { Btn, Check, Dialog, Icon, Select } from "./ui";

export const LAYERS: Record<OverlayId, { name: string; about: string; key: string }> = {
  organizations: { name: "Community organizations", about: "Fictional service sites. A listing doesn’t show use, eligibility or capacity.", key: "square" },
  facilities: { name: "Schools, clinics and libraries", about: "Simulated public facilities with fictional names.", key: "triangle" },
  routes: { name: "Transit routes and stops", about: "Simulated lines. They don’t give travel times.", key: "route" },
  jobs: { name: "Commuting between counties", about: "Total simulated jobs from home county to work county. The totals say nothing about who commutes.", key: "flow" },
  history: { name: "Local history places", about: "Archive places by the date of their objects, separate from the population year.", key: "diamond" },
};
/** Each layer has its own filters, so a choice made for one never hides places in another. */
export interface Filters { organizations: { service: string; language: string; access: string; unknown: boolean }; facilities: { kind: string; language: string; access: string }; history: { start: number; end: number; subject: string } }
const plain: Filters = { organizations: { service: "", language: "", access: "", unknown: false }, facilities: { kind: "", language: "", access: "" }, history: { start: 1960, end: 2025, subject: "" } };
const FITS: Record<string, RegExp> = { service: /^[a-z]{2,20}$/, language: /^[a-z]{2,5}$/, access: /^(yes|no|unknown)$/, unknown: /^1$/, kind: /^(school|clinic|library)$/, start: /^(19[6-9]|20[0-2])[05]$/, end: /^(19[6-9]|20[0-2])[05]$/, subject: /^.{1,60}$/ };
/** Explore keeps the filters in its address, as organizations_language and so on. A link that names only a language or an access choice means every layer that has one. */
export function filtersFrom(p: URLSearchParams): Filters {
  const read = <T extends object>(id: string, set: T) => Object.fromEntries(Object.entries(set).map(([k, d]) => { const v = p.get(`${id}_${k}`) ?? p.get(k) ?? ""; return [k, !FITS[k]?.test(v) ? d : typeof d === "number" ? Number(v) : typeof d === "boolean" ? true : v]; })) as T;
  return { organizations: read("organizations", plain.organizations), facilities: read("facilities", plain.facilities), history: read("history", plain.history) };
}
export function filtersTo(f: Filters = plain) {
  const out: Record<string, string | number | boolean | null> = {};
  for (const id of ["organizations", "facilities", "history"] as const) for (const [k, v] of Object.entries(f[id])) { out[k] = null; out[`${id}_${k}`] = v === (plain[id] as Record<string, unknown>)[k] ? null : v; }
  return out;
}
/** Presentation settings shared by both maps, with the filters of the analysis map. They never change a population figure. */
export const useLayerSettings = create<{ filters: Filters; opacity: Partial<Record<OverlayId, number>>; still: boolean; set: (filters: Filters) => void; fade: (id: OverlayId, v: number) => void; pause: (v: boolean) => void; reset: () => void }>((set) => ({
  filters: plain, opacity: {}, still: false,
  set: (filters) => set({ filters }), fade: (id, v) => set((s) => ({ opacity: { ...s.opacity, [id]: v } })), pause: (still) => set({ still }), reset: () => set({ filters: plain, opacity: {}, still: false }),
}));

interface SitesReply { sites: Site[]; organizations: number; byCounty: Record<string, number>; services: { code: string; label: string }[]; languages: { code: string; label: string }[] }
const qs = (o: Record<string, string | number | boolean>) => { const p = new URLSearchParams(Object.entries(o).filter(([, v]) => v !== "" && v !== false).map(([k, v]) => [k, String(v)])); return p.size ? `?${p}` : ""; };

export function useOverlays(on: OverlayId[], { organizations: o, facilities: f, history: h }: Filters, year: number, county?: string | null) {
  const is = (id: OverlayId) => ({ enabled: on.includes(id) });
  const sites = useQuery({ ...get<SitesReply>(`/api/layers/sites${qs({ service: o.service, language: o.language, access: o.access, unknown_language: o.unknown })}`), ...is("organizations"), placeholderData: (p) => p });
  const fac = useQuery({ ...get<{ facilities: Facility[] }>(`/api/layers/facilities${qs({ kind: f.kind, language: f.language, access: f.access })}`), ...is("facilities"), placeholderData: (p) => p });
  const routes = useQuery({ ...get<{ routes: Route[] }>("/api/layers/routes"), ...is("routes") });
  const jobs = useQuery({ ...get<{ flows: Flow[]; year: number; note: string }>(`/api/layers/jobs${qs({ year, county: county ?? "" })}`), ...is("jobs"), placeholderData: (p) => p });
  const history = useQuery({ ...get<{ places: HistoryPlace[] }>(`/api/layers/history${qs({ start: Math.min(h.start, h.end), end: Math.max(h.start, h.end), subject: h.subject })}`), ...is("history"), placeholderData: (p) => p });
  const key = on.join();
  const data = useMemo<Overlays>(() => ({
    organizations: key.includes("organizations") ? sites.data?.sites : undefined, facilities: key.includes("facilities") ? fac.data?.facilities : undefined, routes: key.includes("routes") ? routes.data?.routes : undefined,
    jobs: key.includes("jobs") ? jobs.data?.flows : undefined, history: key.includes("history") ? history.data?.places : undefined,
  }), [key, sites.data, fac.data, routes.data, jobs.data, history.data]);
  return { data, sites: sites.data, jobs: jobs.data, error: [sites, fac, routes, jobs, history].find((q) => q.error)?.error };
}
type Found = ReturnType<typeof useOverlays>;

const ACCESS = [{ code: "", label: "Any" }, { code: "yes", label: "Step-free" }, { code: "no", label: "Not step-free" }, { code: "unknown", label: "Unknown" }];
const YEARS = Array.from({ length: 14 }, (_, i) => 1960 + i * 5).map((y) => ({ code: y, label: String(y) }));

export function LayersPanel({ on, change, filters: f, setFilters, found, map, county, names }: { on: OverlayId[]; change: (ids: OverlayId[], reset?: boolean) => void; filters: Filters; setFilters: (f: Filters) => void; found: Found; map: RefObject<MapHandle | null>; county?: string | null; names: Map<string, string> }) {
  const { opacity, still, fade, pause, reset } = useLayerSettings();
  const set = <K extends keyof Filters>(id: K, x: Partial<Filters[K]>) => setFilters({ ...f, [id]: { ...f[id], ...x } });
  const reduced = useMotion((s) => s.reduced);
  const lookups = useQuery({ ...get<SitesReply>("/api/layers/sites"), staleTime: Infinity });
  const facets = useQuery(get<{ facets: { subjects: { code: string; label: string }[] } }>("/api/archive"));
  const [list, setList] = useState<OverlayId | null>(null);
  const shift = (id: OverlayId, by: number) => { const next = on.filter((x) => x !== id); next.splice(on.indexOf(id) + by, 0, id); change(next); };
  const any = [{ code: "", label: "Any" }];
  const both = (id: "organizations" | "facilities") => <><Select label="Language" value={f[id].language} options={[...any, ...(lookups.data?.languages ?? [])]} onPick={(language) => set(id, { language })} /><Select label="Physical access" value={f[id].access} options={ACCESS} onPick={(access) => set(id, { access })} /></>;
  const o = found.data;
  const summary: Record<OverlayId, string> = {
    organizations: found.sites ? `${plural(found.sites.organizations, "organization")} at ${plural(found.sites.sites.length, "site")}${county ? `, ${found.sites.byCounty[county] ?? 0} in ${names.get(county)}` : ""}. ${num(found.sites.sites.filter((s) => s.unknown_languages).length)} sites have a service with unknown languages.` : "Loading…",
    facilities: o.facilities ? `${plural(o.facilities.length, "facility", "facilities")}. ${num(o.facilities.filter((x) => x.step_free === "unknown").length)} with unknown access.` : "Loading…",
    routes: o.routes ? `${plural(o.routes.length, "route")}, ${plural(o.routes.reduce((n, r) => n + r.stops.length, 0), "stop")}.` : "Loading…",
    jobs: o.jobs ? `The ${o.jobs.length} largest county pairs${county ? ` touching ${names.get(county)}` : ""} in ${found.jobs?.year}. ${found.jobs?.note ?? ""}` : "Loading…",
    history: o.history ? `${plural(o.history.length, "place")} with objects from ${Math.min(f.history.start, f.history.end)} to ${Math.max(f.history.start, f.history.end)}.` : "Loading…",
  };
  return (
    <section className="layers" aria-labelledby="layers-h">
      <div className="row between"><h3 id="layers-h"><Icon name="layers" />Layers</h3><Btn kind="quiet" onClick={() => { reset(); change([], true); }}>Reset layers</Btn></div>
      <p className="hint">Layers add places on top of the map. They never change a population figure.</p>
      {(Object.keys(LAYERS) as OverlayId[]).sort((a, b) => (on.indexOf(a) + 1 || 99) - (on.indexOf(b) + 1 || 99)).map((id) => {
        const active = on.includes(id), i = on.indexOf(id);
        return (
          <div key={id} className={`layer ${active ? "on" : ""}`}>
            <Check on={active} set={(v) => change(v ? [...on, id] : on.filter((x) => x !== id))} label={<><i className={`key ${LAYERS[id].key}`} />{LAYERS[id].name}</>} />
            {active && <div className="layer-more">
              <p role="status">{summary[id]}</p>
              {id === "organizations" && <div className="grid2"><Select label="Service" value={f.organizations.service} options={[...any, ...(lookups.data?.services ?? [])]} onPick={(service) => set(id, { service })} />{both(id)}<Check label="Languages unknown" on={f.organizations.unknown} set={(unknown) => set(id, { unknown })} /></div>}
              {id === "facilities" && <div className="grid2"><Select label="Kind" value={f.facilities.kind} options={[{ code: "", label: "All" }, { code: "school", label: "Schools" }, { code: "clinic", label: "Clinics" }, { code: "library", label: "Libraries" }]} onPick={(kind) => set(id, { kind })} />{both(id)}</div>}
              {id === "history" && <div className="grid2"><Select label="From" value={f.history.start} options={YEARS} onPick={(start) => set(id, { start })} /><Select label="To" value={f.history.end} options={YEARS} onPick={(end) => set(id, { end })} /><Select label="Subject" value={f.history.subject} options={[...any, ...(facets.data?.facets.subjects ?? [])]} onPick={(subject) => set(id, { subject })} /></div>}
              {id === "jobs" && <div className="row"><Check label="Static arrows only" on={still || reduced} set={pause} />{!still && !reduced && <Btn kind="quiet" icon="replay" onClick={() => map.current?.replay()}>Replay</Btn>}</div>}
              <label className="slider"><span>Opacity</span><input type="range" min="0.2" max="1" step="0.1" value={opacity[id] ?? 1} onChange={(e) => fade(id, Number(e.target.value))} /></label>
              <div className="row"><Btn kind="quiet" icon="list" onClick={() => setList(id)}>List</Btn><Btn kind="quiet" icon="up" hideLabel disabled={i >= on.length - 1} onClick={() => shift(id, 1)}>Draw higher</Btn><Btn kind="quiet" icon="down" hideLabel disabled={i <= 0} onClick={() => shift(id, -1)}>Draw lower</Btn></div>
              <p className="hint">{LAYERS[id].about}</p>
            </div>}
          </div>
        );
      })}
      {list && <FeatureList id={list} data={o} names={names} county={county} onClose={() => setList(null)} />}
    </section>
  );
}

/** The same places as an ordinary table, for keyboards and screen readers. */
function FeatureList({ id, data, names, county, onClose }: { id: OverlayId; data: Overlays; names: Map<string, string>; county?: string | null; onClose: () => void }) {
  const [here, setHere] = useState(!!county), [n, setN] = useState(50);
  const rows: { key: string; fips: string[]; cells: (string | React.ReactNode)[] }[] =
    id === "organizations" ? (data.organizations ?? []).map((s) => ({ key: s.site_id, fips: [s.fips], cells: [<Link to={`/directory/${s.org_id}`}>{s.name}</Link>, s.label, names.get(s.fips), s.services, s.unknown_languages ? "Some unknown" : "Listed", s.step_free, s.checked_on || "Not checked yet"] }))
    : id === "facilities" ? (data.facilities ?? []).map((s) => ({ key: s.id, fips: [s.fips], cells: [s.name, s.kind, s.county, s.program, s.language, s.step_free, s.period] }))
    : id === "routes" ? (data.routes ?? []).map((r) => ({ key: r.id, fips: r.stops.map((s) => s.fips), cells: [r.name, r.mode, r.stops.map((s) => s.name).join(" → "), r.period] }))
    : id === "jobs" ? (data.jobs ?? []).map((j) => ({ key: j.origin + j.dest, fips: [j.origin, j.dest], cells: [j.origin_name, j.dest_name, num(j.jobs)] }))
    : (data.history ?? []).map((h) => ({ key: h.exhibit_id, fips: [h.fips], cells: [h.name, names.get(h.fips), <Link to={`/exhibits/${h.exhibit_id}`}>{h.title}</Link>, h.items, `${h.first}–${h.last}`] }));
  const heads = { organizations: ["Organization", "Site", "County", "Services", "Languages", "Step-free", "Checked"], facilities: ["Name", "Kind", "County", "Program", "Language", "Step-free", "Period"], routes: ["Route", "Mode", "Stops", "Period"], jobs: ["Home county", "Work county", "Jobs"], history: ["Place", "County", "Exhibit", "Objects", "Dates"] }[id];
  const seen = rows.filter((r) => !here || !county || r.fips.includes(county));
  return (
    <Dialog title={LAYERS[id].name} onClose={onClose} wide>
      <div className="row between"><p>{plural(seen.length, "row")}. Fictional records.</p>{county && <Check label={`Only ${names.get(county)}`} on={here} set={setHere} />}</div>
      <div className="scroll" tabIndex={0} role="region" aria-label={`${LAYERS[id].name} table`}><table><thead><tr>{heads.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead><tbody>{seen.slice(0, n).map((r) => <tr key={r.key}>{r.cells.map((c, i) => <td key={i}>{c}</td>)}</tr>)}</tbody></table></div>
      {seen.length > n && <Btn onClick={() => setN(n + 100)}>Show more</Btn>}
    </Dialog>
  );
}

/** Under a narrow map a card can open below the edge of the window. The page moves just far enough to show it. */
function useInView(what: unknown) {
  const box = useRef<HTMLElement>(null), reduced = useMotion((s) => s.reduced), how = useRef(reduced);
  how.current = reduced;
  useEffect(() => { box.current?.scrollIntoView({ block: "nearest", behavior: how.current ? "auto" : "smooth" }); }, [what]); // in braces: a newer browser returns a promise here, which React would take for a cleanup
  return box;
}

/** What a population group on the map holds. */
export function GroupCard({ g, unit, names, onClose, onCounty }: { g: GroupInfo; unit: string; names: Map<string, string>; onClose: () => void; onCounty: (fips: string) => void }) {
  const [n, setN] = useState(20), box = useInView(g);
  return (
    <aside ref={box} className="pop" aria-label="Selected group of areas">
      <header><h3>{plural(g.count, "synthetic area")}</h3><Btn icon="close" kind="quiet" hideLabel onClick={onClose}>Close group</Btn></header>
      <p><b>{num(g.sum)}</b> {unit}, across {g.counties.map((c, i) => <span key={c}>{i ? ", " : ""}<button type="button" className="textlink" onClick={() => onCounty(c)}>{names.get(c)}</button></span>)}</p>
      <details><summary>List the areas</summary><ul className="mini">{g.members.slice(0, n).map((m) => <li key={m.id}><span>{m.id}</span><span>{names.get(m.fips)}</span><b>{num(m.n)}</b></li>)}</ul>{g.count > n && <button type="button" className="textlink" onClick={() => setN(n + 100)}>Show more</button>}</details>
      <p className="hint">Simulated locations. They aren’t real tracts, addresses or people.</p>
    </aside>
  );
}
export function PlaceCard({ p, data, names, onClose }: { p: Picked; data: Overlays; names: Map<string, string>; onClose: () => void }) {
  const has = <T,>(rows: T[] | undefined, id: (r: T) => string) => (rows ?? []).filter((r) => p.ids.includes(id(r))), box = useInView(p);
  return (
    <aside ref={box} className="pop" aria-label="Selected place">
      <header><h3>{LAYERS[p.kind].name}</h3><Btn icon="close" kind="quiet" hideLabel onClick={onClose}>Close place</Btn></header>
      {p.kind === "organizations" && has(data.organizations, (s) => s.site_id).map((s) => <div key={s.site_id} className="place"><b>{s.name}</b><p>{s.label}, {names.get(s.fips)} County</p><p>{s.services}</p><p className="hint">Step-free: {s.step_free}. {s.checked_on ? `Checked ${s.checked_on}` : "Not checked yet"}.</p><Link to={`/directory/${s.org_id}`}>Open directory entry</Link></div>)}
      {p.kind === "facilities" && has(data.facilities, (s) => s.id).map((s) => <div key={s.id} className="place"><b>{s.name}</b><p>{s.program}, {s.county} County</p><p className="hint">Language: {s.language}. Step-free: {s.step_free}.</p></div>)}
      {p.kind === "routes" && has(data.routes, (s) => s.id).map((s) => <div key={s.id} className="place"><b>{s.name}</b><p>{s.mode}</p><p>{s.stops.map((x) => x.name).join(" → ")}</p></div>)}
      {p.kind === "history" && has(data.history, (s) => s.exhibit_id).map((s) => <div key={s.exhibit_id} className="place"><b>{s.title}</b><p>{s.name}, {names.get(s.fips)} County</p><p className="hint">{plural(s.items, "object")}, {s.first}–{s.last}</p><Link to={`/exhibits/${s.exhibit_id}`}>Open exhibit</Link></div>)}
      <p className="hint">Fictional demonstration records.</p>
    </aside>
  );
}
