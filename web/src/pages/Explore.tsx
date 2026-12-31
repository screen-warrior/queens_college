import { useQuery } from "@tanstack/react-query";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router";
import { AtlasMap, type Camera, type GroupInfo, type MapHandle, type Mode, type Picked } from "../components/AtlasMap";
import { Bars, Lines } from "../components/charts";
import { GroupCard, LayersPanel, LAYERS, PlaceCard, filtersFrom, filtersTo, useLayerSettings, useOverlays } from "../components/Layers";
import { Legend, SvgMap } from "../components/SvgMap";
import { Swipe } from "../components/Swipe";
import { Timeline } from "../components/Timeline";
import { Await, Btn, Check, DownloadBtn, Icon, Segmented, Select, copyText } from "../components/ui";
import { get, message, useAtlas, useTitle } from "../lib/data";
import { DISCLOSURE, num, pct, plural, signed } from "../lib/format";
import { NY, NYC, type Counties } from "../lib/geo";
import { breaksFor } from "../lib/scale";
import { YEARS, analyzeLink, complete, encode } from "../lib/spec";
import type { Answer, County, OverlayId, Point, Zone } from "../lib/types";

const THEMES = [{ code: "rent", label: "Rent burden" }, { code: "owner", label: "Owner cost burden" }, { code: "language", label: "Speaks English less than very well" }, { code: "offline", label: "No internet at home" }, { code: "broadband", label: "No fixed broadband" }, { code: "cellular", label: "Cellular data only" }];
const HOW: Record<string, string> = {
  counties: "Color shows the share of all residents who are in the sample AAPI group. The cut points stay the same in every year.",
  circles: "Circle area shows the number of people in the sample AAPI group.",
  clusters: "The number on a circle is how many synthetic areas it holds, not people. Select a circle to see its simulated count. A group can cross county lines.",
  heat: "Relative intensity, from simulated locations. It shows where simulated counts sit close together at this zoom. It isn’t people per square mile, and zooming changes the pattern.",
  theme: "Color shows the share of eligible records whose answer is known. Changing the theme changes who is eligible.",
};
type Base = "counties" | "clusters" | "heat" | "theme";
const CITY = ["36005", "36047", "36061", "36081", "36085"];

/** Everything needed to return to this view lives in the address. */
function useView() {
  const [p, set] = useSearchParams();
  const one = <T extends string>(k: string, ok: readonly T[], d: T): T => (ok.includes(p.get(k) as T) ? (p.get(k) as T) : d);
  const fips = (k: string) => (/^36\d{3}$/.test(p.get(k) ?? "") ? p.get(k) : null);
  const year = Number(one("year", YEARS.map(String), "2024")), cam = (p.get("at") ?? "").split(",").map(Number), y2 = Number(p.get("then"));
  const county = fips("county"), compare = fips("compare");
  const view = {
    county, compare: compare === county ? null : compare, year, metric: one("metric", ["share", "count"], "share"), layer: one<Base>("layer", ["counties", "clusters", "heat", "theme"], "counties"),
    theme: one("theme", THEMES.map((t) => t.code), "rent"), threshold: Math.min(80, Math.max(10, Number(p.get("threshold")) || 30)), limit: p.get("limit") === "1",
    then: YEARS.includes(y2) && y2 !== year ? y2 : null, overlays: [...new Set((p.get("overlays") ?? "").split(","))].filter((x): x is OverlayId => x in LAYERS),
    filters: filtersFrom(p), camera: cam.length === 3 && cam.every(Number.isFinite) ? { lng: cam[0]!, lat: cam[1]!, z: cam[2]! } : null,
  };
  const go = useCallback((o: Record<string, string | number | boolean | null>, replace = false) => {
    // This page stays up while the next one loads, with its map still moving. The address is no longer its own by then.
    if (!/^\/explore\/?$/.test(location.pathname)) return;
    const n = new URLSearchParams(location.search);
    for (const [k, v] of Object.entries(o)) if (v === null || v === false || v === "") n.delete(k); else n.set(k, v === true ? "1" : String(v));
    set(n, { replace, preventScrollReset: true });
  }, [set]);
  return { view, go };
}

export function Explore() {
  const { view: v, go } = useView();
  const atlas = useAtlas(), geo = useQuery(get<Counties>("/api/geo/counties"));
  const areas = v.layer === "clusters" || v.layer === "heat", themed = v.layer === "theme";
  const zonesQ = useQuery({ ...get<{ zones: [string, string, number, number, number][] }>(`/api/atlas/zones?year=${v.year}`), enabled: areas, placeholderData: (p) => p });
  const themeQ = useQuery({ ...get<Answer & { name: string; every: (number | null)[] }>(`/api/layers/theme/${v.theme}?year=${v.year}&threshold=${v.threshold}`), enabled: themed, placeholderData: (p) => p });
  const map = useRef<MapHandle>(null);
  const [tab, setTab] = useState<"evidence" | "layers" | "table">("evidence"), [group, setGroup] = useState<GroupInfo | null>(null), [place, setPlace] = useState<Picked | null>(null), [open, setOpen] = useState(true);
  const [playing, setPlaying] = useState(false), [plain, setPlain] = useState(false), lost = useRef("");
  const found = useOverlays(v.overlays, v.filters, v.year, v.county), settings = useLayerSettings();
  const names = useMemo(() => new Map((atlas.data?.counties ?? []).map((c) => [c.fips, c.name])), [atlas.data]);
  const list = atlas.data?.counties ?? [];
  useTitle(v.county ? `${names.get(v.county) ?? ""} County` : "Explore");

  const shares = useCallback((year: number) => new Map((atlas.data?.counties ?? []).map((c) => { const s = c.series.find((x) => x.year === year); return [c.fips, { v: s?.share ?? null, text: `${pct(s?.share)}, ${num(s?.aapi)} people` }]; })), [atlas.data]);
  const values = useMemo(() => {
    if (themed) return new Map((themeQ.data?.rows ?? []).map((r) => [String(r.g0), { v: r.value, text: pct(r.value) }]));
    if (areas || v.metric === "share") return shares(v.year);
    return new Map((atlas.data?.counties ?? []).map((c) => { const n = c.series.find((x) => x.year === v.year)?.aapi ?? null; return [c.fips, { v: n, text: `${num(n)} people` }]; }));
  }, [themed, areas, themeQ.data, v.metric, v.year, atlas.data, shares]);
  const breaks = useMemo(() => breaksFor(themed ? (themeQ.data?.every ?? []) : (atlas.data?.counties ?? []).flatMap((c) => c.series.map((s) => s.share))), [themed, themeQ.data, atlas.data]);
  const circleMax = useMemo(() => Math.max(1, ...(atlas.data?.counties ?? []).flatMap((c) => c.series.map((s) => s.aapi))), [atlas.data]);
  const zones = useMemo<Zone[]>(() => (zonesQ.data?.zones ?? []).map(([id, fips, lon, lat, n]) => ({ id, fips, lon, lat, n })), [zonesQ.data]);
  // The heat scale comes from the 2014 total, so it is the same for every snapshot, filter and size of the data.
  const heatRef = (atlas.data?.state[0]?.aapi ?? 2500) / 2500;
  const limit = useMemo(() => (v.limit && v.county ? [v.county, ...(v.compare ? [v.compare] : [])] : undefined), [v.limit, v.county, v.compare]);
  // A choice made by hand ends the playback.
  const pick = useCallback((o: Parameters<typeof go>[0]) => { setPlaying(false); go(o); }, [go]);
  const select = useCallback((f: string) => {
    const compare = v.compare === f ? null : v.compare;
    lost.current = document.activeElement?.closest(".dock, .pop") ? `${f} ${compare}` : ""; // the pressed control goes away with its table or card
    setGroup(null); setPlace(null); setTab("evidence"); setOpen(true); pick({ county: f, compare });
  }, [pick, v.compare]);
  const arrive = useCallback((pair: string, head: HTMLElement | null) => { // the panel's new heading takes the focus that went away
    if (lost.current !== pair) return;
    lost.current = "";
    if (document.activeElement === document.body) { head?.focus({ preventScroll: true }); head?.scrollIntoView({ block: "nearest" }); }
  }, []);
  const setYear = useCallback((y: number, auto?: boolean) => { if (!auto) setPlaying(false); setGroup(null); go({ year: y }, auto); }, [go]);
  const camera = useCallback((c: Camera) => go({ at: `${c.lng},${c.lat},${c.z}` }, true), [go]);
  // A drawing, on paper or without WebGL, has no clusters and no heat. It shows the county shares then.
  const drawn: Mode = !themed && !areas && v.metric === "count" ? "circles" : "counties", mode: Mode = areas ? (v.layer as "clusters" | "heat") : drawn, shown = plain ? drawn : mode;
  const code = themeQ.data?.name ?? v.theme; // the title waits for its figures
  const figure = themed ? `${THEMES.find((t) => t.code === code)?.label}${code === "rent" || code === "owner" ? `, ${v.threshold}% of income or more` : ""}` : drawn === "circles" ? "Sample AAPI population" : "Sample AAPI share of residents";
  const title = shown === "heat" ? "Relative intensity, simulated locations" : shown === "clusters" ? "Synthetic areas" : figure;
  const pair = v.then ? [Math.min(v.then, v.year), Math.max(v.then, v.year)] as [number, number] : null, when = pair ? pair.join(" and ") : v.year;
  const chosen = [v.county, v.compare].filter((f) => f !== null), home = chosen.length && chosen.every((f) => CITY.includes(f)) ? NYC : NY;
  const circles = (widest: string) => <div className="circlekey">{[0.1, 0.4, 1].map((q) => { const size = `calc(${widest} * ${Math.sqrt(q)})`; return <span key={q}><i style={{ width: size, height: size }} />{num(Math.round((circleMax * q) / 1000) * 1000)}</span>; })}</div>;
  const scope = limit ? limit.map((f) => names.get(f)).join(" and ") : "New York State";
  const options = list.map((c) => ({ code: c.fips, label: c.name }));
  const error = zonesQ.error ?? themeQ.error ?? found.error;

  return (
    <div className="explore">
      <h1 className="sr">Explore New York counties</h1>
      <div className="bar">
        <Segmented label="Map view" showLabel value={v.layer} options={[{ id: "counties", label: "Counties" }, { id: "clusters", label: "Clusters" }, { id: "heat", label: "Heatmap" }, { id: "theme", label: "Themes" }]} onPick={(layer) => { setGroup(null); pick({ layer, then: null }); }} />
        {themed ? <><Select label="Theme" value={v.theme} options={THEMES} onPick={(theme) => pick({ theme })} />{(v.theme === "rent" || v.theme === "owner") && <Select label="At least" value={v.threshold} options={[20, 30, 40, 50].map((n) => ({ code: n, label: `${n}% of income` }))} onPick={(threshold) => pick({ threshold })} />}</>
          : <Segmented label="Figure" showLabel value={v.metric as "share" | "count"} options={[{ id: "share", label: "Share", why: areas ? "Areas show counts only" : null }, { id: "count", label: "Count", why: areas ? "Areas show counts only" : null }]} onPick={(metric) => pick({ metric, then: null })} />}
        <Select label="County" value={v.county ?? ""} options={[{ code: "", label: "All counties" }, ...options]} onPick={(f) => (f ? select(f) : pick({ county: null, compare: null, limit: null }))} />
        <Select label="Compare with" value={v.compare ?? ""} options={[{ code: "", label: v.county ? "None" : "Choose a county first" }, ...(v.county ? options.filter((o) => o.code !== v.county) : [])]} onPick={(f) => pick({ compare: f || null })} />
        <Btn icon="replay" onClick={() => { setGroup(null); setPlace(null); settings.reset(); pick({ county: null, compare: null, year: null, metric: null, layer: null, theme: null, threshold: null, limit: null, then: null, overlays: null, at: null, ...filtersTo() }); map.current?.fit(); }}>Reset</Btn>
      </div>
      <Await q={{ isPending: false, data: atlas.data && geo.data, error: atlas.error ?? geo.error, refetch: () => { void atlas.refetch(); void geo.refetch(); } }} what="the map">
        <div className="explore-grid">
          <section className="stage" aria-label="Map">
            <div className="stage-map">
              {geo.data && (pair ? <Swipe geo={geo.data} left={shares(pair[0])} right={shares(pair[1])} years={pair} breaks={breaks} selected={v.county} compare={v.compare} home={home} camera={v.camera} onSelect={select} />
                : <AtlasMap geo={geo.data} mode={mode} values={values} breaks={breaks} circleMax={circleMax} zones={areas ? zones : undefined} heatRef={heatRef} selected={v.county} compare={v.compare} onSelect={select} limit={limit} overlays={found.data} order={v.overlays} opacity={settings.opacity} still={settings.still} home={home} camera={v.camera} onCamera={camera} onHand={() => setPlaying(false)} onPlain={setPlain} handle={map} onGroup={setGroup} onPick={setPlace} label={`${title}, ${v.year}, ${scope}. The Table tab lists the ${plain && areas ? "areas" : "same values"}.`} />)}
              {group && <GroupCard g={group} unit="people in the sample group" names={names} onClose={() => setGroup(null)} onCounty={select} />}
              {place && !group && <PlaceCard p={place} data={found.data} names={names} onClose={() => setPlace(null)} />}
            </div>
            <div className="stage-key">
              <div><p className="scope"><b>{title}</b>, {when}, {scope}</p>
                {shown === "counties" ? <Legend breaks={breaks} format={(n) => pct(n)} title="Percent" compact /> : shown === "heat" ? <div className="heatkey"><span>Lower</span><i /><span>Higher</span></div> : shown === "circles" ? circles("52px") : <p className="hint">Filled circles hold several areas. Open circles are single areas.</p>}
                {!plain && v.overlays.length > 0 && <ul className="overlay-key" aria-label="Layers shown">{v.overlays.map((o) => <li key={o}><i className={`key ${LAYERS[o].key}`} />{LAYERS[o].name}</li>)}</ul>}
              </div>
              <details className="how"><summary>How this layer works</summary><p>{HOW[themed ? "theme" : shown]}</p>{themed && themeQ.data && <p>{themeQ.data.text.formula}</p>}</details>
            </div>
            <div className="stage-time"><Timeline year={v.year} go={setYear} locked={!!v.then} playing={playing} setPlaying={setPlaying} />
              {v.layer === "counties" && v.metric === "share" && <Select label="Compare years" value={v.then ?? 0} options={[{ code: 0, label: "Off" }, ...YEARS.filter((y) => y !== v.year).map((y) => ({ code: y, label: `${v.year} with ${y}` }))]} onPick={(y) => pick({ then: y || null })} />}
              <Check label="Limit map to selected counties" on={v.limit && !!v.county} set={(limit) => go({ limit: limit && !!v.county })} hint={v.county ? undefined : "Choose a county first"} /></div>
            {error ? <p className="notice bad" role="alert"><Icon name="alert" />{message(error)}</p> : null}
            {geo.data && <div className="print-only paper">
              <p className="scope"><b>{figure}</b>, {when}, {scope}</p>
              <div className="row">{(pair ?? [v.year]).map((y) => <figure key={y}><SvgMap geo={geo.data} values={pair ? shares(y) : values} breaks={breaks} selected={v.county} compare={v.compare} limit={limit} circles={drawn === "circles" ? circleMax : undefined} label={`${figure}, ${y}`} />{pair && <figcaption>{y}</figcaption>}</figure>)}</div>
              {drawn === "circles" ? circles("14.9mm") : <Legend breaks={breaks} format={(n) => pct(n)} title="Percent" compact />}
              {areas && <p>Clusters and heat are for the screen, so this map shows the county shares.</p>}
              <p><b>{DISCLOSURE}</b></p>
            </div>}
            {pair && <YearTable rows={[["New York State", atlas.data?.state], ...list.filter((c) => c.fips === v.county || c.fips === v.compare).map((c): [string, Point[]] => [`${c.name} County`, c.series])]} a={pair[0]} b={pair[1]} />}
          </section>
          <section className={`dock ${open ? "" : "shut"}`} aria-label="Details">
            <div className="dock-head"><Segmented label="Panel" value={tab} options={[{ id: "evidence", label: "Evidence" }, { id: "layers", label: `Layers${v.overlays.length ? ` (${v.overlays.length})` : ""}` }, { id: "table", label: "Table" }]} onPick={(t) => { setTab(t); setOpen(true); }} /><Btn kind="quiet" icon={open ? "down" : "up"} hideLabel className="only-small" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? "Collapse panel" : "Expand panel"}</Btn></div>
            <div className="dock-body" hidden={!open}>
              {tab !== "table" && <div className={tab === "evidence" ? undefined : "print-only"}>{v.county ? <Evidence county={v.county} compare={v.compare} year={v.year} setYear={setYear} theme={themed ? themeQ.data : undefined} themeTitle={title} arrive={arrive} pickCompare={(f) => { lost.current = `${v.county} ${f}`; pick({ compare: f }); }} /> : <Statewide counties={list} state={atlas.data?.state ?? []} year={v.year} setYear={setYear} select={select} theme={themed ? themeQ.data : undefined} themeTitle={title} />}</div>}
              {tab === "layers" && <LayersPanel on={v.overlays} change={(o, reset) => go({ overlays: o.join(","), ...(reset && filtersTo()) })} filters={v.filters} setFilters={(f) => go(filtersTo(f))} found={found} map={map} county={v.county} names={names} />}
              {tab === "table" && (areas ? <ZoneTable zones={limit ? zones.filter((z) => limit.includes(z.fips)) : zones} names={names} select={select} /> : <CountyTable counties={list} year={v.year} selected={v.county} select={select} theme={themed ? themeQ.data : undefined} title={title} />)}
            </div>
          </section>
        </div>
      </Await>
    </div>
  );
}

function YearTable({ rows, a, b }: { rows: [string, Point[] | undefined][]; a: number; b: number }) {
  return <table className="tight"><caption>Share in {a} and {b}</caption><thead><tr><th scope="col">Area</th><th scope="col">{a}</th><th scope="col">{b}</th><th scope="col">Difference</th></tr></thead><tbody>{rows.map(([n, s]) => { const x = s?.find((p) => p.year === a)?.share, y = s?.find((p) => p.year === b)?.share; return <tr key={n}><th scope="row">{n}</th><td>{pct(x)}</td><td>{pct(y)}</td><td>{x != null && y != null ? `${signed(y - x)} points` : "–"}</td></tr>; })}</tbody></table>;
}

function Statewide({ counties, state, year, setYear, select, theme, themeTitle }: { theme?: Answer; themeTitle: string; counties: County[]; state: Point[]; year: number; setYear: (y: number) => void; select: (f: string) => void }) {
  const now = state.find((s) => s.year === year);
  const bars = counties.map((c) => ({ id: c.fips, label: c.name, value: c.series.find((s) => s.year === year)?.share ?? null })).sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).map((b) => ({ ...b, text: pct(b.value) }));
  const ranked = (theme?.rows ?? []).filter((r) => r.g0 !== null && r.g0 !== undefined).map((r) => ({ id: String(r.g0), label: r.l0 ?? "", value: r.value, text: pct(r.value), sparse: r.sparse })).sort((a, b) => (b.value ?? 0) - (a.value ?? 0));
  return (
    <div className="evidence">
      <h2>New York State</h2>
      {theme && <><p className="figure"><span className="big">{pct(theme.total.value)}</span><span>{themeTitle}. {num(theme.total.matched)} of {num(theme.total.denominator)} {theme.text.unit} with a known answer.</span></p><h3>Highest percentages in {year}</h3><Bars percent bars={ranked} caption={`Counties by ${themeTitle}`} onPick={select} first={8} /><h3>Sample AAPI group</h3></>}
      <p className="figure"><span className="big">{pct(now?.share)}</span><span>{num(now?.aapi)} of {num(now?.total)} residents in {year}</span></p>
      <p className="no-print">Choose a county on the map, in the list above or below.</p>
      <h3>Highest shares in {year}</h3><Bars percent bars={bars} caption={`Counties by share in ${year}`} onPick={select} first={8} />
      <h3>Statewide share</h3><Lines percent series={[{ id: "ny", label: "State", points: state.map((s) => ({ x: s.year, y: s.share })) }]} format={(n) => pct(n)} focus={year} onFocus={setYear} caption="Statewide sample AAPI share by snapshot" height={190} />
    </div>
  );
}

interface One { fips: string; name: string; series: Point[]; now: Point; first: Point; points: number; change: number }
interface Reply { county: One; compare: One | null; state: Point; gap: number; sentence: string; formula: string; stories: { name: string; exhibit_id: string; title: string; fips: string }[]; release: { release_no: number } }
function Evidence({ county, compare, year, setYear, theme, themeTitle, arrive, pickCompare }: { county: string; compare: string | null; year: number; setYear: (y: number) => void; theme?: Answer; themeTitle: string; arrive: (pair: string, head: HTMLElement | null) => void; pickCompare: (f: string) => void }) {
  const q = useQuery({ ...get<Reply>(`/api/atlas/evidence?county=${county}&year=${year}${compare ? `&compare=${compare}` : ""}`), placeholderData: (p) => p });
  const d = q.data, a = d?.county, b = d?.compare, cell = theme?.rows.find((r) => r.g0 === county);
  // The analysis and the download carry the question that the map shows.
  const chosen = compare ? [county, compare].sort() : [county], spec = complete({ ...(theme?.spec ?? { match: { all: [{ field: "aapi", op: "eq", value: 1 }], any: [], none: [] }, measure: "rate" }), year, counties: chosen });
  const head = useRef<HTMLHeadingElement>(null), ready = !!d && !q.isPlaceholderData;
  useEffect(() => { if (ready) arrive(`${county} ${compare}`, head.current); }, [ready, county, compare, arrive]);
  return (
    <Await q={q} what="the evidence">{d && a && (
      <div className="evidence" aria-busy={q.isPlaceholderData}>
        <h2 ref={head} tabIndex={-1}>{a.name} County{b && <> <small>and</small> {b.name} County</>}</h2>
        {theme && <div className="figure"><span className="big">{pct(cell?.value)}</span><span>{themeTitle}. {cell?.value == null ? "No eligible records." : `${num(cell.matched)} of ${num(cell.denominator)} ${theme.text.unit} with a known answer. ${num(cell.missing)} unknown.`}{cell?.sparse ? " Fewer than 5 profiles, so illustrative only." : ""}</span></div>}
        <div className="figure"><span className="big">{pct(a.now.share)}</span><span>{num(a.now.aapi)} of {num(a.now.total)} residents are in the sample AAPI group, {year}</span></div>
        <p role="status">{d.sentence}</p>
        <Bars percent caption="Share compared" bars={[{ id: a.fips, label: a.name, value: a.now.share, text: pct(a.now.share) }, ...(b ? [{ id: b.fips, label: b.name, value: b.now.share, text: pct(b.now.share) }] : []), { id: "ny", label: "State", value: d.state.share, text: pct(d.state.share), tone: "muted" }]} compare={b?.fips} selected={a.fips} />
        {!b && <p className="no-print"><button type="button" className="textlink" onClick={() => pickCompare(county === "36047" ? "36081" : "36047")}>Compare with {county === "36047" ? "Queens" : "Kings"} County</button></p>}
        <h3>All snapshots</h3>
        <Lines percent series={[a, ...(b ? [b] : [])].map((c) => ({ id: c.fips, label: c.name, points: c.series.map((s) => ({ x: s.year, y: s.share })) }))} format={(n) => pct(n)} focus={year} onFocus={setYear} caption={`Share by snapshot for ${a.name}${b ? ` and ${b.name}` : ""}`} height={210} />
        <table className="tight"><caption>Change from {a.first.year} to {year}</caption><thead><tr><th scope="col">County</th><th scope="col">Share, in percentage points</th><th scope="col">Count, in percent</th></tr></thead><tbody>{[a, ...(b ? [b] : [])].map((c) => <tr key={c.fips}><th scope="row">{c.name}</th><td>{signed(c.points)}</td><td>{signed(c.change)}%</td></tr>)}</tbody></table>
        <h3>Stories from {a.name}{b ? ` and ${b.name}` : ""}</h3>
        {d.stories.length ? <ul className="links">{d.stories.map((s) => <li key={s.exhibit_id}><Link to={`/exhibits/${s.exhibit_id}`}>{s.title}</Link><span className="hint">{s.name}</span></li>)}</ul> : <p>No archive objects are set in this county. <Link to="/exhibits">See all exhibits</Link>.</p>}
        <p className="hint">These stories don’t explain the figures, and county figures don’t describe one neighborhood.</p>
        <div className="row wrap"><Link className="btn solid" to={analyzeLink(spec)}>Build an analysis</Link><DownloadBtn url={theme ? `/api/analyze/export.csv?${new URLSearchParams({ q: encode(spec) })}` : `/api/atlas/export.csv?counties=${chosen.join(",")}`}>Download selected data</DownloadBtn><Btn icon="link" onClick={() => void copyText(location.href, "Link copied. It opens the release that’s published when someone signs in.")}>Copy comparison link</Btn><Link className="btn line" to={`/connections/county:${county}`}>Connections</Link></div>
        <details className="how"><summary>How calculated</summary><p>{d.formula}. Release {d.release.release_no}.</p></details>
      </div>)}
    </Await>
  );
}

type Order = "name" | "a" | "b" | "c";
function CountyTable({ counties, year, selected, select, theme, title }: { counties: County[]; year: number; selected: string | null; select: (f: string) => void; theme?: Answer; title: string }) {
  const [by, setBy] = useState<Order>("c");
  const cells = new Map(theme?.rows.map((r) => [r.g0, r]));
  const rows = counties.map((c) => { const s = c.series.find((x) => x.year === year), t = cells.get(c.fips); return theme ? { ...c, a: t?.matched ?? null, b: t?.denominator ?? null, c: t?.value ?? null } : { ...c, a: s?.aapi ?? null, b: s?.total ?? null, c: s?.share ?? null }; }).sort((x, y) => (by === "name" ? x.name.localeCompare(y.name) : (y[by] ?? -1) - (x[by] ?? -1)));
  const head = (k: Order, t: string) => <th scope="col" aria-sort={by === k ? (k === "name" ? "ascending" : "descending") : undefined}><button type="button" onClick={() => setBy(k)}>{t}{by === k && <Icon name={k === "name" ? "up" : "down"} size={13} />}</button></th>;
  return <table className="tight"><caption>{title}, {year}</caption><thead><tr>{head("name", "County")}{head("a", theme ? "Matching" : "Count")}{head("b", theme ? "Out of" : "Residents")}{head("c", "Share")}</tr></thead><tbody>{rows.map((r) => <tr key={r.fips} className={r.fips === selected ? "on" : ""}><th scope="row"><button type="button" className="textlink" aria-pressed={r.fips === selected} onClick={() => select(r.fips)}>{r.name}</button></th><td>{num(r.a)}</td><td>{num(r.b)}</td><td>{pct(r.c)}</td></tr>)}</tbody></table>;
}
export function ZoneTable({ zones, names, select, unit = "people" }: { zones: Zone[]; names: Map<string, string>; select: (f: string) => void; unit?: string }) {
  const [n, setN] = useState(50), [text, setText] = useState("");
  const rows = useMemo(() => zones.filter((z) => z.n > 0 && `${z.id} ${names.get(z.fips)}`.toLowerCase().includes(text.toLowerCase())).sort((a, b) => b.n - a.n), [zones, names, text]);
  return (
    <>
      <label className="field"><span className="cap">Find a county or area</span><input value={text} onChange={(e) => { setText(e.target.value); setN(50); }} /></label>
      <table className="tight"><caption>{plural(rows.length, "synthetic area")}, {num(rows.reduce((t, z) => t + z.n, 0))} {unit}</caption><thead><tr><th scope="col">Area</th><th scope="col">County</th><th scope="col">Simulated count</th></tr></thead><tbody>{rows.slice(0, n).map((z) => <tr key={z.id}><th scope="row">{z.id}</th><td><button type="button" className="textlink" onClick={() => select(z.fips)}>{names.get(z.fips)}</button></td><td>{num(z.n)}</td></tr>)}</tbody></table>
      {rows.length > n && <Btn onClick={() => setN(n + 100)}>Show more</Btn>}
    </>
  );
}
