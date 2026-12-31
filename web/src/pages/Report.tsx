import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router";
import { Bars, Lines } from "../components/charts";
import { Await, Btn, DownloadBtn, Menu, Segmented, Select, SyntheticTag, say } from "../components/ui";
import { saveFigure } from "../lib/chartImage";
import { get, message, useTitle } from "../lib/data";
import { DISCLOSURE, day, moved, num, pct, signed } from "../lib/format";
import { YEARS } from "../lib/spec";
import type { Point, Release } from "../lib/types";

interface Row { fips: string; name: string; region: string; a0: number; t0: number; a1: number; t1: number; s0: number; s1: number; added: number; change: number | null; points: number }
interface Doc { start: number; end: number; state: Point[]; counties: Row[]; summary: string[]; spotlight: Row; exhibits: { exhibit_id: string; title: string; introduction: string; place: string; county: string }[]; release: Release; regions: { region: string; aapi: number; total: number; share: number }[]; history: { release_no: number; at: string; note: string; changed_rows: number }[] }
const PARTS = [["summary", "Summary"], ["trend", "State trend"], ["change", "County comparison"], ["spotlight", "County spotlight"], ["stories", "Local stories"], ["method", "Method and data"]] as const;
/** As with a browser’s own section links, the next Tab continues from the section. */
const tabFrom = (id: string) => { const h = document.getElementById(id)?.querySelector("h2"); h?.setAttribute("tabindex", "-1"); h?.focus({ preventScroll: true }); };

export function Report() {
  useTitle("Statewide report");
  const [p, set] = useSearchParams(), start = p.get("start") ?? "2020", end = p.get("end") ?? "2024", spot = p.get("spotlight") ?? "36081", [by, setBy] = useState<"points" | "s1" | "added">("points");
  const q = useQuery({ ...get<Doc>(`/api/report?start=${start}&end=${end}&spotlight=${spot}`), placeholderData: (x) => x }), d = q.data;
  // The sections arrive after the address is read. The first figures lead to the one it names, and later ones never move the page.
  const { hash } = useLocation(), early = useRef(!d);
  useEffect(() => { if (!d || !early.current) return; early.current = false; document.getElementById(hash.slice(1))?.scrollIntoView(); tabFrom(hash.slice(1)); }, [d, hash]);
  const change = (k: string) => (v: string | number) => set((o) => { o.set(k, String(v)); return o; }, { replace: true, preventScrollReset: true });
  const rows = [...(d?.counties ?? [])].sort((a, b) => b[by] - a[by]), tell = (r: Row) => (by === "points" ? `${signed(r.points, 2)} points` : by === "s1" ? pct(r.s1) : signed(r.added, 0).replace(/\d+/, (n) => num(Number(n)))), name = d ? { points: `Change in share, ${d.start} to ${d.end}, percentage points`, s1: `Share in ${d.end}`, added: `Change in count, ${d.start} to ${d.end}` }[by] : "";
  const image = (type: "svg" | "png") => void saveFigure({ title: name, scope: `Top 20 of 62 New York counties, sample AAPI group.`, source: `Source: synthetic county file, data release ${d?.release.release_no}.`, percent: by !== "added", rows: rows.slice(0, 20).map((r) => ({ label: r.name, value: Math.max(0, r[by]), text: tell(r) })) }, type).then(() => say("Image ready."), (e) => say(message(e), true));
  return (
    <div className="page report">
      <Await q={q} what="the report">{d && <>
        <header><SyntheticTag>Sample data, release {d.release.release_no}</SyntheticTag><h1>AAPI communities across New York</h1><p className="lead">A sample statewide report. Every number below is computed from the published synthetic file.</p>
          <div className="row wrap no-print"><Btn kind="solid" icon="print" onClick={() => print()}>Print or save as PDF</Btn><DownloadBtn url="/api/atlas/export.csv">Download full CSV</DownloadBtn></div></header>
        <div className="report-grid"><nav aria-label="Contents" className="contents no-print"><p className="cap">Contents</p><ol>{PARTS.map(([id, t]) => <li key={id}><Link to={{ search: String(p), hash: id }} onClick={() => tabFrom(id)}>{t}</Link></li>)}</ol></nav>
          <div className="report-body">
            <section id="summary"><h2>Summary</h2>{d.summary.map((s) => <p key={s}>{s}</p>)}</section>
            <section id="trend"><h2>State trend</h2><Lines percent series={[{ id: "ny", label: "State", points: d.state.map((s) => ({ x: s.year, y: s.share })) }]} format={(n) => pct(n)} caption="Statewide sample AAPI share by snapshot" /><div className="scroll"><table className="tight"><caption>Statewide counts and share</caption><thead><tr><th scope="col">Year</th><th scope="col">Sample AAPI</th><th scope="col">All residents</th><th scope="col">Share</th></tr></thead><tbody>{d.state.map((s) => <tr key={s.year}><th scope="row">{s.year}</th><td>{num(s.aapi)}</td><td>{num(s.total)}</td><td>{pct(s.share)}</td></tr>)}</tbody></table></div></section>
            <section id="change"><h2>County comparison</h2>
              <div className="row wrap no-print"><Select label="From" value={Number(start)} options={YEARS.filter((y) => y < Number(end)).map((y) => ({ code: y, label: String(y) }))} onPick={change("start")} /><Select label="To" value={Number(end)} options={YEARS.filter((y) => y > Number(start)).map((y) => ({ code: y, label: String(y) }))} onPick={change("end")} /><Segmented label="Show" showLabel value={by} options={[{ id: "points", label: "Change in share" }, { id: "s1", label: "Share" }, { id: "added", label: "Change in count" }]} onPick={setBy} /><Menu label="Save chart" kind="line" icon="download" choices={[{ label: "PNG image", onPick: () => image("png") }, { label: "SVG image", onPick: () => image("svg") }]} /></div>
              <figure><figcaption className="cap">{name}</figcaption><Bars percent={by !== "added"} bars={rows.map((r) => ({ id: r.fips, label: r.name, value: Math.abs(r[by]), text: tell(r), tone: r[by] < 0 ? "second" as const : undefined }))} caption={name} first={15} selected={d.spotlight.fips} onPick={change("spotlight")} /></figure>
              {by !== "s1" && rows.some((r) => r[by] < 0) && <p className="hint no-print">Red bars are increases. Black bars, at the end of the full list, are decreases.</p>}
              <details><summary>All 62 counties as a table</summary><div className="scroll" tabIndex={0} role="region" aria-label="County table"><table className="tight"><thead><tr><th scope="col">County</th><th scope="col">{d.start}</th><th scope="col">{d.end}</th><th scope="col">Points</th><th scope="col">Count change</th></tr></thead><tbody>{rows.map((r) => <tr key={r.fips}><th scope="row"><Link to={`/explore?county=${r.fips}&year=${d.end}`}>{r.name}</Link></th><td>{pct(r.s0)}</td><td>{pct(r.s1)}</td><td>{signed(r.points, 2)}</td><td>{r.added > 0 ? "+" : r.added < 0 ? "−" : ""}{num(Math.abs(r.added))}</td></tr>)}</tbody></table></div></details>
              <h3>By region in {d.end}</h3><Bars percent caption="Share by region" bars={d.regions.map((r) => ({ id: r.region, label: r.region, value: r.share, text: pct(r.share) }))} /></section>
            <section id="spotlight"><h2>County spotlight</h2><div className="no-print"><Select label="County" value={d.spotlight.fips} options={[...d.counties].sort((a, b) => a.name.localeCompare(b.name)).map((r) => ({ code: r.fips, label: r.name }))} onPick={change("spotlight")} /></div><p className="figure"><span className="big">{pct(d.spotlight.s1)}</span><span>{d.spotlight.name} County in {d.end}: {num(d.spotlight.a1)} of {num(d.spotlight.t1)} residents</span></p><p>The share was {pct(d.spotlight.s0)} in {d.start}, so it {moved(d.spotlight.points, " percentage points")}. The count {d.spotlight.a0 || !d.spotlight.a1 ? moved(d.spotlight.change ?? 0, "%") : `rose from zero to ${num(d.spotlight.a1)}`}.</p><p className="no-print"><Link className="btn line" to={`/explore?county=${d.spotlight.fips}&year=${d.end}`}>Open in the explorer</Link></p></section>
            <section id="stories"><h2>Local stories</h2><ul className="links">{d.exhibits.map((e) => <li key={e.exhibit_id}><Link to={`/exhibits/${e.exhibit_id}`}>{e.title}</Link><span className="hint">{e.place}, {e.county}</span><p>{e.introduction}</p></li>)}</ul></section>
            <section id="method"><h2>Method and data</h2><p>Statewide share = 100 × the sum of county AAPI counts ÷ the sum of county residents. County percentages are never averaged. A county with no valid figure would show as unavailable, not zero, and an incomplete snapshot can’t be published.</p><p>The snapshots are invented and don’t follow the same people over time. A real report would use non-overlapping five-year survey periods.</p><div className="scroll"><table className="tight"><caption>Releases</caption><thead><tr><th scope="col">Release</th><th scope="col">Date</th><th scope="col">Note</th><th scope="col">Rows changed</th></tr></thead><tbody>{d.history.map((h, i) => <tr key={i}><th scope="row">{h.release_no}</th><td>{day(h.at)}</td><td>{h.note}</td><td>{num(h.changed_rows)}</td></tr>)}</tbody></table></div><p><b>{DISCLOSURE}</b> Independent demo. <Link to="/methods">Read the full methods</Link>.</p></section>
          </div></div></>}</Await>
    </div>
  );
}
