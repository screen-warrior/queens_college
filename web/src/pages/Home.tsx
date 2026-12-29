import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useNavigate } from "react-router";
import { Legend, SvgMap } from "../components/SvgMap";
import { Await, Select } from "../components/ui";
import { get, useAtlas, useTitle } from "../lib/data";
import { num, pct } from "../lib/format";
import type { Counties } from "../lib/geo";
import { breaksFor } from "../lib/scale";
import { YEARS } from "../lib/spec";
import type { ExhibitCard } from "../lib/types";

export function Home() {
  useTitle("Home");
  const atlas = useAtlas(), geo = useQuery(get<Counties>("/api/geo/counties")), exhibits = useQuery(get<{ exhibits: ExhibitCard[] }>("/api/exhibits"));
  const [year, setYear] = useState(2024), [over, setOver] = useState<string | null>(null), nav = useNavigate();
  const breaks = useMemo(() => breaksFor(atlas.data?.counties.flatMap((c) => c.series.map((s) => s.share)) ?? []), [atlas.data]);
  const values = useMemo(() => new Map((atlas.data?.counties ?? []).map((c) => { const s = c.series.find((x) => x.year === year); return [c.fips, { v: s?.share ?? null, text: `${pct(s?.share)} in ${year}` }]; })), [atlas.data, year]);
  const shown = atlas.data?.counties.find((c) => c.fips === (over ?? "36081")), at = shown?.series.find((s) => s.year === year);
  const open = (fips: string) => void nav(`/explore?county=${fips}&year=${year}`);
  const featured = exhibits.data?.exhibits.filter((e) => e.featured).slice(0, 3) ?? [];
  return (
    <>
      <section className="hero">
        <div className="hero-text">
          <h1>New York, county by county</h1>
          <p className="lead">Compare sample AAPI population figures, then explore neighborhood stories from the archive.</p>
          <div className="row"><Link className="btn solid" to="/analyze">Build an analysis</Link><Link className="btn line" to="/explore?county=36081">Explore Queens</Link></div>
          <Link className="textlink" to="/archive">Browse the archive</Link>
        </div>
        <div className="hero-map">
          <Await q={{ isPending: false, data: atlas.data && geo.data, error: atlas.error ?? geo.error, refetch: () => { void atlas.refetch(); void geo.refetch(); } }} what="the map">
            {geo.data && <div onPointerOver={(e) => setOver((e.target as Element).getAttribute("data-fips"))} onPointerLeave={() => setOver(null)}>
              <SvgMap geo={geo.data} values={values} breaks={breaks} selected={over ?? "36081"} onSelect={open} draw label={`Map of New York counties by sample AAPI share in ${year}. Use the county list to choose one.`} />
            </div>}
            <div className="hero-read">
              <p aria-live="off"><b>{shown?.name} County</b><span className="big">{pct(at?.share)}</span><span>{num(at?.aapi)} of {num(at?.total)} residents, {year}</span></p>
              <div className="row"><Select label="Year" value={year} options={YEARS.map((y) => ({ code: y, label: String(y) }))} onPick={setYear} />
                <Select label="Open a county" value="" options={[{ code: "", label: "Choose…" }, ...(atlas.data?.counties ?? []).map((c) => ({ code: c.fips, label: c.name }))]} onPick={(f) => f && open(f)} /></div>
              <Legend compact breaks={breaks} format={(n) => pct(n)} title={`Sample AAPI share of residents, ${year}`} />
            </div>
          </Await>
        </div>
      </section>
      <section className="band"><div className="page">
        <div className="row between"><h2>Stories from the archive</h2><Link className="textlink" to="/exhibits">All 25 exhibits</Link></div>
        <div className="features">{featured.map((e) => (
          <Link key={e.id} to={`/exhibits/${e.id}`} className="feature"><img src={`/api/media/${e.cover}.svg`} alt={e.alt} loading="lazy" /><div><p className="hint">{e.place}, {e.county}</p><h3>{e.title}</h3><p>{e.introduction}</p></div></Link>))}
        </div>
      </div></section>
      <section className="page split-2">
        <div><h2>How the report is built</h2><p>The statewide share is the total sample AAPI count divided by all residents. It’s never an average of county percentages. Every chart, table and download reads the same published release.</p><p><Link className="textlink" to="/report">Read the statewide report</Link></p></div>
        <div><h2>What’s real here</h2><p>County names and boundaries are real. Every population figure, person, organization and archive object is invented for this demo, so nothing here describes a real community.</p><p><Link className="textlink" to="/methods">Read the methods</Link></p></div>
      </section>
    </>
  );
}
