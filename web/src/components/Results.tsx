import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { ask, get, message } from "../lib/data";
import { isSpecial, num, pct, plural, reading } from "../lib/format";
import type { Counties } from "../lib/geo";
import { breaksFor, colorOf } from "../lib/scale";
import type { Dict } from "../lib/spec";
import type { Answer, Cell, Code, Field, MapAnswer, Spec, Trend, Zone } from "../lib/types";
import { AtlasMap, type GroupInfo, type MapHandle, type Mode, type Picked } from "./AtlasMap";
import { Bars, Columns, Lines } from "./charts";
import { GroupCard, LayersPanel, LAYERS, PlaceCard, useLayerSettings, useOverlays } from "./Layers";
import { Legend } from "./SvgMap";
import { Btn, Check, Segmented } from "./ui";

export interface Mark { field: string; code: Code; label: string }
type Pick = (m: Mark | null) => void;
export const said = (c: Cell, a: Pick2) => (c.suppressed ? "Hidden, under 5 profiles" : reading(a.spec.measure, c.value, a.metric));
interface Pick2 { spec: Spec; metric?: Field | null }

/** A percentage axis has its own steps, so a small change in the data never rescales the chart. */
const inPercent = (s: Spec) => s.measure === "distribution" || s.measure === "rate";

/** The answer in one line, then its numerator and denominator in words and figures. */
export function Headline({ a, metric }: { a: Answer; metric?: Field | null }) {
  const t = a.total, u = a.text.unit, m = a.spec.measure;
  if (t.suppressed) return <p className="headline"><span className="big">Hidden</span><span>Fewer than 5 fictional profiles match a sensitive field, so no figure is shown.</span></p>;
  const left = <>{t.missing > 0 && `${num(t.missing)} unknown are left out.`} {t.inapplicable > 0 && `The question doesn’t apply to ${num(t.inapplicable)}.`}</>;
  if (m === "rate" && !t.denominator) return <p className="headline"><span className="big">No eligible records</span><span>Nobody in this group has a known answer, so there is no percentage. {left}</span></p>;
  return (
    <p className="headline">
      <span className="big">{m === "distribution" ? num(t.matched) : reading(m, t.value, metric)}</span>
      <span>{m === "distribution" && <>{u} match. Each group’s percentage divides by these {num(t.matched)}, so the groups add to 100%. {left}</>}
        {m === "rate" && <><b>{num(t.matched)}</b> of <b>{num(t.denominator)}</b> {u} with a known answer. {left}</>}
        {m === "count" && <>{u} match, by weight. {left}</>}{m === "median" && <>is the middle weighted value among {num(t.known)} {u} with a known answer. {t.missing > 0 && `${num(t.missing)} unknown are left out.`}</>}
        {" "}Based on {plural(t.profiles ?? 0, "fictional profile")}.{t.sparse && " That is a thin sample, so read it as illustrative."}</span>
    </p>
  );
}

/** For a number, empty groups before the first and after the last answer say nothing. Gaps in between stay. */
function trim(list: Cell[], g: "g0" | "g1", f: Field): Cell[] {
  if (f.kind !== "number") return list;
  const some = (r: Cell) => !!r.matched || !!r.missing || !!r.suppressed, numbers = list.filter((r) => typeof r[g] === "number");
  const first = numbers.findIndex(some), last = numbers.findLastIndex(some);
  return first < 0 ? list : [...numbers.slice(first, last + 1), ...list.filter((r) => typeof r[g] !== "number")];
}
/** Highest first, then thin samples, then Unknown and Doesn’t apply. Numbers, such as ages, keep their order. */
const ranked = (a: Answer, list: Cell[], f: Field) => (f.kind === "number" || a.spec.order !== "value" ? list : [...list].sort((x, y) => Number(isSpecial(x.g0)) - Number(isSpecial(y.g0)) || Number(x.sparse) - Number(y.sparse) || (y.value ?? -1) - (x.value ?? -1)));
/** The chart’s groups in the order it shows them, with thin samples last. The saved picture takes the same list. */
export function charted(a: Answer, row: Field): Cell[] {
  const rows = a.spec.col ? ranked(a, a.rowTotals, row) : a.rows, special = (r: Cell) => isSpecial(r.g0);
  if (row.kind === "number") return trim(rows, "g0", row).filter((r) => !special(r));
  return [...rows.filter((r) => !special(r) && !r.sparse), ...rows.filter(special), ...rows.filter((r) => !special(r) && r.sparse)];
}
export function ResultChart({ a, dict, mark, pick }: { a: Answer; dict: Dict; mark: Mark | null; pick?: Pick }) {
  const row = dict.get(a.spec.row ?? ""), metric = dict.get(a.spec.metric ?? "");
  if (!row) return <p className="hint">Add a field to Rows to split this figure into groups.</p>;
  const rows = charted(a, row), on = mark?.field === row.key ? String(mark.code) : null;
  const choose = pick && ((id: string) => { const r = rows.find((x) => String(x.g0) === id); if (r) pick(on === id ? null : { field: row.key, code: r.g0!, label: r.l0! }); });
  if (row.kind === "number") return <NumberColumns a={a} rows={rows} axis="0" field={row} mark={mark} pick={pick} />;
  return <Bars percent={inPercent(a.spec)} caption={a.text.title} selected={on} onPick={choose} bars={rows.map((r) => ({ id: String(r.g0), label: r.l0!, value: r.value, text: said(r, { spec: a.spec, metric }), sparse: r.sparse, special: isSpecial(r.g0), note: r.denominator ? `${num(r.matched)} of ${num(r.denominator)}` : undefined }))} />;
}
export function NumberColumns({ a, rows, axis, field, mark, pick }: { a: Answer; rows: Cell[]; axis: "0" | "1"; field: Field; mark: Mark | null; pick?: Pick }) {
  const g = `g${axis}` as "g0" | "g1", cols = trim(rows, g, field).filter((r) => typeof r[g] === "number" && (r.value ?? 0) >= 0).map((r) => ({ id: Number(r[g]), label: field.key === "age" ? `Age ${r[g]}` : `${field.label} ${r[g]}`, value: r.value ?? 0, text: said(r, { spec: a.spec }) }));
  return <Columns percent={inPercent(a.spec)} cols={cols} caption={`${a.text.title}, by ${field.label.toLowerCase()}`} selected={mark?.field === field.key ? Number(mark.code) : null} onPick={pick && ((id) => pick(mark?.field === field.key && mark.code === id ? null : { field: field.key, code: id, label: field.key === "age" ? `age ${id}` : `${field.label} ${id}` }))} />;
}

export function ResultTable({ a, dict, mark, pick }: { a: Answer; dict: Dict; mark: Mark | null; pick?: Pick }) {
  const row = dict.get(a.spec.row ?? ""), metric = dict.get(a.spec.metric ?? ""), share = inPercent(a.spec);
  const line = (r: Cell, key: string, label: string, head = false) => (
    <tr key={key} className={`${mark && mark.field === row?.key && mark.code === r.g0 ? "on" : ""} ${head ? "sum" : ""}`}>
      <th scope="row">{pick && row && !head && r.g0 !== "~na" ? <button type="button" className="textlink" aria-pressed={mark?.field === row.key && mark.code === r.g0} onClick={() => pick({ field: row.key, code: r.g0!, label })}>{label}</button> : label}</th>
      <td><b>{said(r, { spec: a.spec, metric })}</b></td>{a.spec.measure !== "median" && <td>{num(r.matched)}</td>}{(share || a.spec.measure === "median") && <td>{num(a.spec.measure === "median" ? r.known : r.denominator)}</td>}<td>{num(r.missing)}</td><td>{num(r.profiles)}{r.sparse && <small> thin</small>}</td>
    </tr>);
  return (
    <table className="tight"><caption>{a.text.sentence} {metric && "Median in dollars or units shown."}</caption>
      <thead><tr><th scope="col">{row?.label ?? "Group"}</th><th scope="col">{{ distribution: "Percent", rate: "Percent", count: "Count", median: "Median" }[a.spec.measure]}</th>{a.spec.measure !== "median" && <th scope="col">Matching</th>}{share && <th scope="col">Out of</th>}{a.spec.measure === "median" && <th scope="col">With a known value</th>}<th scope="col">Unknown</th><th scope="col">Profiles</th></tr></thead>
      <tbody>{row && a.rows.map((r) => line(r, String(r.g0), r.l0!))}{line(a.total, "total", row ? "Total" : a.text.where, true)}</tbody></table>
  );
}

export function CrossTab({ a, dict, mark, pick }: { a: Answer; dict: Dict; mark: Mark | null; pick?: Pick }) {
  const [shade, setShade] = useState(true), [all, setAll] = useState(false);
  const row = dict.get(a.spec.row!)!, col = dict.get(a.spec.col!)!, metric = dict.get(a.spec.metric ?? "");
  const cells = useMemo(() => new Map(a.rows.map((r) => [`${r.g0}|${r.g1}`, r])), [a.rows]);
  const breaks = useMemo(() => breaksFor(a.rows.map((r) => r.value)), [a.rows]);
  const keep = (list: Cell[], g: "g0" | "g1") => list.filter((r) => !isSpecial(r[g]) || r.matched || r.missing), cols = trim(keep(a.colTotals, "g1"), "g1", col), rows = ranked(a, trim(keep(a.rowTotals, "g0"), "g0", row), row);
  const shown = all ? rows : rows.slice(0, 20), tell = (r: Cell) => said(r, { spec: a.spec, metric });
  const head = (f: Field, code: Code, label: string) => pick && code !== "~na" ? <button type="button" className="textlink" aria-pressed={mark?.field === f.key && mark.code === code} onClick={() => pick({ field: f.key, code, label })}>{label}</button> : label;
  return (
    <div>
      <div className="row between"><p className="hint">{a.spec.measure === "distribution" ? "All cells together add to 100%." : a.spec.measure === "rate" ? "Each cell divides by the known answers inside that cell." : ""}</p><Check label="Shade cells" on={shade} set={setShade} /></div>
      <div className="scroll" tabIndex={0} role="region" aria-label="Cross-tab"><table className="cross"><caption>{a.text.sentence}</caption>
        <thead><tr><th scope="col">{row.label}</th>{cols.map((c) => <th key={String(c.g1)} scope="col" className={mark?.field === col.key && mark.code === c.g1 ? "on" : ""}>{head(col, c.g1!, c.l1!)}</th>)}<th scope="col">All</th></tr></thead>
        <tbody>{shown.map((r) => <tr key={String(r.g0)} className={mark?.field === row.key && mark.code === r.g0 ? "on" : ""}><th scope="row">{head(row, r.g0!, r.l0!)}</th>{cols.map((c) => { const x = cells.get(`${r.g0}|${c.g1}`), k = shade && x ? colorOf(x.value, breaks) : null; return <td key={String(c.g1)} style={k ? { background: k, color: k === "#860D22" || k === "#E71939" ? "#fff" : "#000" } : undefined} className={x?.sparse ? "thin" : ""}>{x ? tell(x) : "–"}</td>; })}<td className={r.sparse ? "thin" : ""}><b>{tell(r)}</b></td></tr>)}</tbody>
        <tfoot><tr><th scope="row">All</th>{cols.map((c) => <td key={String(c.g1)} className={c.sparse ? "thin" : ""}><b>{tell(c)}</b></td>)}<td className={a.total.sparse ? "thin" : ""}><b>{tell(a.total)}</b></td></tr></tfoot></table></div>
      {rows.length > 20 && <Btn onClick={() => setAll(!all)}>{all ? "Show fewer rows" : `Show all ${rows.length} rows`}</Btn>}
      <p className="hint">Italic cells rest on fewer than 5 fictional profiles.</p>
    </div>
  );
}

export function TrendView({ spec, dict, goYear }: { spec: Spec; dict: Dict; goYear: (y: number) => void }) {
  const q = useQuery({ ...ask<Trend>("/api/analyze/trend", { ...spec, view: "split", layers: [] }), placeholderData: (p) => p }), metric = dict.get(spec.metric ?? "");
  const names = new Map(dict.get("county")?.codes.map((c) => [c.code, c.label]));
  if (!q.data) return q.error ? <p className="notice bad" role="alert">{message(q.error)}</p> : <div className="loading" role="status">Running six snapshots…</div>;
  const t = q.data, tell = (n: number | null) => reading(t.measure, n, metric);
  const series = t.apart ? spec.counties.map((c) => ({ id: c, label: String(names.get(c)), points: t.points.map((p) => ({ x: p.year, y: p.rows.find((r) => r.g0 === c)?.value ?? null })) })) : [{ id: "all", label: "Total", points: t.points.map((p) => ({ x: p.year, y: p.total.value })) }];
  return (
    <div aria-busy={q.isPlaceholderData}>
      <Lines percent={inPercent(spec)} series={series} format={tell} focus={spec.year} onFocus={goYear} caption="Result by snapshot" height={270} />
      <table className="tight"><caption>Each snapshot is a different invented population.</caption><thead><tr><th scope="col">Snapshot</th>{series.map((s) => <th key={s.id} scope="col">{s.label}</th>)}<th scope="col">Out of</th><th scope="col">Profiles</th></tr></thead><tbody>{t.points.map((p) => <tr key={p.year} className={p.year === spec.year ? "on" : ""}><th scope="row">{p.year}</th>{series.map((s) => <td key={s.id}>{tell(s.points.find((x) => x.x === p.year)?.y ?? null)}</td>)}<td>{num(p.total.denominator)}</td><td>{num(p.total.profiles)}</td></tr>)}</tbody></table>
      {t.note && <p className="hint">{t.note}</p>}
    </div>
  );
}

/** The same question on the map. Areas and heat use this question’s own weights, never a default layer. */
export function ResultMap({ spec, dict, mark, pick, setLayers }: { spec: Spec; dict: Dict; mark: Mark | null; pick: Pick; setLayers: (l: Spec["layers"]) => void }) {
  const [base, setBase] = useState<"counties" | "clusters" | "heat">("counties"), [group, setGroup] = useState<GroupInfo | null>(null), [place, setPlace] = useState<Picked | null>(null), [panel, setPanel] = useState(false), [plain, setPlain] = useState(false);
  const geo = useQuery(get<Counties>("/api/geo/counties")), map = useRef<MapHandle>(null), settings = useLayerSettings();
  const q = useQuery({ ...ask<MapAnswer>("/api/analyze/map", { ...spec, row: "county", col: null, view: "split", layers: [], order: "value" }), placeholderData: (p) => p });
  const spots = useQuery({ ...get<{ zones: [string, string, number, number, number][] }>("/api/atlas/zones?year=2024"), enabled: base !== "counties" });
  const metric = dict.get(spec.metric ?? "") ?? null, names = useMemo(() => new Map((dict.get("county")?.codes ?? []).map((c) => [String(c.code), c.label])), [dict]);
  const measure = spec.measure, d = q.data;
  const values = useMemo(() => new Map((d?.counties ?? []).map((r) => [String(r.g0), { v: r.value, text: `${reading(measure, r.value, metric)}${r.sparse ? ", thin sample" : ""}` }])), [d, measure, metric]);
  const breaks = useMemo(() => breaksFor((d?.counties ?? []).map((r) => r.value)), [d]);
  const zones = useMemo<Zone[]>(() => { const at = new Map((spots.data?.zones ?? []).map((z) => [z[0], z])); return (d?.zones ?? []).flatMap(([id, n]) => { const z = at.get(id); return z ? [{ id, fips: z[1], lon: z[2], lat: z[3], n }] : []; }); }, [d, spots.data]);
  const county = mark?.field === "county" ? String(mark.code) : null, found = useOverlays(spec.layers, settings.filters, spec.year, county);
  // A drawing without WebGL has no clusters and no heat, so it shows the county figures with their own legend.
  const drawn: Mode = measure === "count" ? "circles" : "counties", mode = base === "counties" ? drawn : base, shown = plain ? drawn : mode, circleMax = Math.max(1, ...(d?.counties ?? []).map((r) => r.value ?? 0));
  const choose = (f: string) => { setGroup(null); pick({ field: "county", code: f, label: `${names.get(f)} County` }); };
  if (!geo.data || !d) return q.error || geo.error ? <p className="notice bad" role="alert">{message(q.error ?? geo.error)}</p> : <div className="loading" role="status">Drawing the map…</div>;
  return (
    <div className="result-map" aria-busy={q.isPlaceholderData}>
      <div className="row between wrap"><Segmented label="Map view" value={base} options={[{ id: "counties", label: "Counties" }, { id: "clusters", label: "Clusters", why: measure === "median" ? "A median has no area counts" : null }, { id: "heat", label: "Heatmap", why: measure === "median" ? "A median has no area counts" : null }]} onPick={(b) => { setBase(b); setGroup(null); }} />
        <Btn icon="layers" kind="quiet" aria-expanded={panel} onClick={() => setPanel(!panel)}>Layers{spec.layers.length ? ` (${spec.layers.length})` : ""}</Btn></div>
      <div className="stage-map"><AtlasMap geo={geo.data} mode={mode} instead={drawn} onPlain={setPlain} values={values} breaks={breaks} circleMax={circleMax} zones={base === "counties" ? undefined : zones} heatRef={Math.max(1, (d.total.matched ?? 1) / 2000)} selected={county} onSelect={choose} limit={spec.counties.length ? spec.counties : undefined} overlays={found.data} order={spec.layers} opacity={settings.opacity} still={settings.still} handle={map} onGroup={setGroup} onPick={setPlace} gentle label={`${d.text.title}, ${spec.year}. The table lists the same values.`} />
        {group && <GroupCard g={group} unit={`matching ${spec.unit}`} names={names} onClose={() => setGroup(null)} onCounty={choose} />}{place && !group && <PlaceCard p={place} data={found.data} names={names} onClose={() => setPlace(null)} />}
      </div>
      <div className="stage-key">{shown === "counties" ? <Legend compact breaks={breaks} format={(n) => reading(measure, n, metric)} title={`${{ distribution: "Percent of all matches", rate: "Percent of each county’s group", count: "Count", median: `Median ${metric?.label.toLowerCase() ?? ""}` }[measure]}, by county`} />
        : shown === "circles" ? <p className="hint">Circle area shows matching {spec.unit}. Largest: {num(circleMax)}.</p>
        : shown === "heat" ? <div><div className="heatkey"><span>Lower</span><i /><span>Higher</span></div><p className="hint">Relative intensity, simulated locations. The scale is set by this question’s total, {num(d.total.matched)} {spec.unit}. Zooming changes the pattern.</p></div>
        : <p className="hint">{num(zones.length)} synthetic areas hold {num(zones.reduce((t, z) => t + z.n, 0))} matching {spec.unit}. The number on a circle counts areas.</p>}
        {!plain && spec.layers.length > 0 && <ul className="overlay-key">{spec.layers.map((o) => <li key={o}><i className={`key ${LAYERS[o].key}`} />{LAYERS[o].name}{o === "organizations" && found.sites ? `: ${num(found.sites.sites.length)} sites, counted separately` : ""}</li>)}</ul>}</div>
      {panel && <LayersPanel on={spec.layers} change={setLayers} filters={settings.filters} setFilters={settings.set} found={found} map={map} county={county} names={names} />}
    </div>
  );
}

/** Coverage: who is in the figure, who isn’t, and which groups are too thin to rank. */
export function Coverage({ a, widen, everywhere }: { a: Answer; widen: (() => void) | null; everywhere: (() => void) | null }) {
  const t = a.total, thin = a.rows.filter((r) => r.sparse), of = (n: number) => (t.base ? pct((100 * n) / t.base) : "–");
  const parts = [["Known answer", t.known, "known"], ["Unknown answer", t.missing, "unk"], ["Question doesn’t apply", t.inapplicable, "na"]] as const;
  return (
    <div>
      <div className="stack" role="img" aria-label={parts.map(([n, v]) => `${n}: ${num(v)}`).join(", ")}>{parts.map(([n, v, c]) => v > 0 && <i key={n} className={c} style={{ width: `${(100 * v) / Math.max(1, t.base)}%` }} />)}</div>
      <dl className="facts">{parts.map(([n, v, c]) => <div key={n}><dt><i className={`key-${c}`} />{n}</dt><dd>{num(v)} <small>{of(v)}</small></dd></div>)}
        <div><dt>Starting group</dt><dd>{num(t.base)}</dd></div><div><dt>Can’t tell if they’re in the starting group</dt><dd>{num(t.base_unknown)}</dd></div><div><dt>Fictional profiles behind the figure</dt><dd>{num(t.profiles)}</dd></div><div><dt>Thin groups</dt><dd>{thin.length} of {a.rows.length}</dd></div></dl>
      <p className="hint">A group with fewer than {a.sparseBelow} profiles is illustrative and stays out of the ranking. No confidence interval is shown, because the data is invented.</p>
      {thin.length > 0 && <details><summary>List thin groups</summary><p>{thin.map((r) => [r.l0, r.l1].filter(Boolean).join(", ")).slice(0, 80).join(" · ")}</p></details>}
      {(widen || everywhere) && (thin.length > 0 || t.sparse) && <div className="row wrap">{widen && <Btn onClick={widen}>Widen the age range…</Btn>}{everywhere && <Btn onClick={everywhere}>Use all of New York…</Btn>}</div>}
    </div>
  );
}
export function HowPanel({ a, metric }: { a: Answer; metric?: Field | null }) {
  const t = a.total, median = a.spec.measure === "median";
  return (
    <div>
      <p>{a.text.formula}</p>
      <dl className="facts">{!median && <div><dt>Numerator</dt><dd>{num(t.matched)}</dd></div>}
        {a.spec.measure === "count" ? null : <div><dt>{median ? "Eligible weight" : "Denominator"}</dt><dd>{num(median ? t.known : t.denominator)}</dd></div>}
        <div><dt>Result</dt><dd>{said(t, { spec: a.spec, metric })}</dd></div><div><dt>Left out, unknown</dt><dd>{num(t.missing)}</dd></div><div><dt>Left out, doesn’t apply</dt><dd>{num(t.inapplicable)}</dd></div>
        <div><dt>Profiles with weight</dt><dd>{num(t.profiles)}</dd></div><div><dt>Data release</dt><dd>{a.release.release_no}</dd></div></dl>
      {a.text.denominator && <p className="hint">Denominator: {a.text.denominator}.</p>}
      {median && <p className="hint">The first value where the running weight reaches half the total. It isn’t an average.</p>}
    </div>
  );
}
