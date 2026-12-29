import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router";
import { Await, Btn, DownloadBtn, Icon, Marked, Pager, Select, SyntheticTag, copyText } from "../components/ui";
import { get, useDebounced, useTitle } from "../lib/data";
import { plural } from "../lib/format";
import type { Card, ExhibitCard, Item } from "../lib/types";

export const Picture = ({ id, alt, big }: { id: string; alt: string | null; big?: boolean }) => <img src={`/api/media/${id}.svg`} alt={alt ?? ""} loading={big ? "eager" : "lazy"} className={big ? "picture" : ""} />;
interface Facet { code: string; label: string; n: number }
interface Reply { total: number; items: Card[]; page: number; size: number; facets: { kinds: Facet[]; places: Facet[]; subjects: Facet[]; years: { first: number; last: number } } }

export function Archive() {
  useTitle("Archive");
  const [p, set] = useSearchParams(), [text, setText] = useState(p.get("q") ?? ""), typed = useDebounced(text.trim(), 180);
  const change = (o: Record<string, string>) => set((old) => { const n = new URLSearchParams(old); n.delete("page"); for (const [k, v] of Object.entries(o)) if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true, preventScrollReset: true });
  useEffect(() => { if (typed !== (p.get("q") ?? "")) change({ q: typed }); }, [typed]); // eslint-disable-line react-hooks/exhaustive-deps
  const q = useQuery({ ...get<Reply>(`/api/archive?${p}`), placeholderData: (x) => x }), d = q.data, f = d?.facets;
  const options = (list?: Facet[]) => [{ code: "", label: "Any" }, ...(list ?? []).map((x) => ({ code: x.code, label: `${x.label} (${x.n})` }))];
  const years = f ? [{ code: "", label: "Any" }, ...Array.from({ length: Math.ceil((f.years.last - f.years.first) / 5) + 1 }, (_, i) => String(f.years.first + i * 5)).map((y) => ({ code: y, label: y }))] : [{ code: "", label: "Any" }];
  const active = ["q", "kind", "place", "subject", "start", "end"].some((k) => p.get(k));
  return (
    <div className="page">
      <h1>Localized history archive</h1><p className="lead">500 fictional objects from 25 neighborhood exhibits: drawings, handbills, letters and written transcripts.</p>
      <form role="search" className="filters" onSubmit={(e) => e.preventDefault()}>
        <label className="field grow"><span className="cap">Search the archive</span><input type="search" value={text} maxLength={120} onChange={(e) => setText(e.target.value)} placeholder="Try measuring glass" /></label>
        <Select label="Type" value={p.get("kind") ?? ""} options={options(f?.kinds)} onPick={(kind) => change({ kind })} /><Select label="Neighborhood" value={p.get("place") ?? ""} options={options(f?.places)} onPick={(place) => change({ place })} /><Select label="Subject" value={p.get("subject") ?? ""} options={options(f?.subjects)} onPick={(subject) => change({ subject })} />
        <Select label="From" value={p.get("start") ?? ""} options={years} onPick={(start) => change({ start })} /><Select label="To" value={p.get("end") ?? ""} options={years} onPick={(end) => change({ end })} />
        <Select label="Sort" value={p.get("sort") ?? "relevance"} options={[{ code: "relevance", label: "Best match" }, { code: "oldest", label: "Oldest first" }, { code: "newest", label: "Newest first" }, { code: "title", label: "Title" }]} onPick={(sort) => change({ sort: sort === "relevance" ? "" : sort })} />
        {active && <Btn icon="close" onClick={() => { setText(""); set({}, { replace: true }); }}>Clear filters</Btn>}
      </form>
      <Await q={q} what="the archive">{d && <>
        <p role="status"><b>{plural(d.total, "object")}</b>{active ? " match" : ""}</p>
        {d.total === 0 ? <div className="none"><p>Nothing matches these filters.</p><Btn onClick={() => { setText(""); set({}, { replace: true }); }}>Clear filters</Btn></div> : <ul className="cards" aria-busy={q.isPlaceholderData}>{d.items.map((i) => <ItemCard key={i.id} i={i} />)}</ul>}
        <Pager page={d.page} size={d.size} total={d.total} go={(n) => { set((o) => { o.set("page", String(n)); return o; }); scrollTo(0, 0); }} /></>}</Await>
    </div>
  );
}
function ItemCard({ i }: { i: Card }) {
  return <li><Link to={`/archive/${i.id}`} state={{ back: location.pathname + location.search }} className="card">{i.format === "image" ? <Picture id={i.id} alt={i.alt} /> : <blockquote>{i.excerpt}</blockquote>}<div><p className="hint">{i.kind}, {i.year}</p><h2>{i.title}</h2><p>{i.parts ? <Marked bits={i.parts} /> : i.description}</p><p className="hint">{i.place}, {i.county}</p></div></Link></li>;
}

const DC = ["title", "creator", "subject", "description", "publisher", "contributor", "date", "type", "format", "identifier", "source", "language", "relation", "coverage", "rights"];
export function DublinCore({ dc }: { dc: Item["dc"] }) {
  return <dl className="dc">{DC.map((k) => <div key={k}><dt>{k}</dt><dd>{Array.isArray(dc[k]) ? dc[k].join("; ") : dc[k]}</dd></div>)}</dl>;
}
export function ItemBody({ i }: { i: Item }) {
  return i.format === "image" ? <Picture id={i.id} alt={i.alt} big /> : <div className="transcript"><p className="hint">{i.kind === "Transcript" ? "A written example. There is no recording." : "A written example."}</p>{i.excerpt?.split("\n").map((t, k) => <p key={k}>{t}</p>)}</div>;
}
export function ItemPage() {
  const { id } = useParams(), q = useQuery(get<Item>(`/api/archive/${id}`)), i = q.data;
  useTitle(i?.title ?? "Archive item");
  const back = (history.state as { usr?: { back?: string } } | null)?.usr?.back;
  return (
    <div className="page"><p><Link className="textlink" to={back ?? "/archive"}>{back && back !== "/archive" ? "Back to results" : "All archive objects"}</Link></p>
      <Await q={q} what="this object">{i && <article className="item">
        <div className="item-main"><ItemBody i={i} /></div>
        <div className="item-side">
          <SyntheticTag /><h1>{i.title}</h1><p className="hint">{i.kind}, {i.year}. {i.place}, {i.county} County</p><p>{i.description}</p>
          <p>{i.subjects.map((s) => <Link key={s.id} className="pill" to={`/archive?subject=${s.id}`}>{s.label}</Link>)}</p>
          <dl className="facts wide"><div><dt>Exhibit</dt><dd><Link to={`/exhibits/${i.exhibit.id}#${i.id}`}>{i.exhibit.title}</Link></dd></div><div><dt>Creator</dt><dd>{i.creator}</dd></div><div><dt>Rights</dt><dd>{i.dc.rights}</dd></div><div><dt>Identifier</dt><dd>{i.id}</dd></div></dl>
          <div className="row wrap"><Link className="btn solid" to={`/connections/item:${i.id}`}>Connections</Link><Link className="btn line" to={`/explore?county=${i.fips}`}>{i.county} County on the map</Link><Btn icon="copy" onClick={() => void copyText(`${i.creator}. “${i.title}.” ${i.year}. ${i.dc.publisher}, ${i.id}. Fictional demonstration item.`, "Citation copied.")}>Copy citation</Btn></div>
          <details className="how"><summary>Dublin Core metadata</summary><DublinCore dc={i.dc} /><DownloadBtn url={`/api/archive/${i.id}/metadata.json`}>Download JSON</DownloadBtn></details>
          <nav className="pager" aria-label="Exhibit order">{i.previous ? <Link to={`/archive/${i.previous.id}`}><Icon name="left" />{i.previous.title}</Link> : <span />}{i.next && <Link to={`/archive/${i.next.id}`}>{i.next.title}<Icon name="right" /></Link>}</nav>
        </div></article>}</Await></div>
  );
}

export function Exhibits() {
  useTitle("Exhibits");
  const q = useQuery(get<{ exhibits: ExhibitCard[] }>("/api/exhibits")), [region, setRegion] = useState("");
  const all = q.data?.exhibits ?? [], regions = [...new Set(all.map((e) => e.region))].sort();
  return (
    <div className="page"><h1>Exhibits</h1><p className="lead">Short fictional stories, each set in one New York neighborhood.</p>
      <Select label="Region" value={region} options={[{ code: "", label: "All regions" }, ...regions.map((r) => ({ code: r, label: r }))]} onPick={setRegion} />
      <Await q={q} what="exhibits"><ul className="cards covers">{all.filter((e) => !region || e.region === region).map((e) => <li key={e.id}><Link to={`/exhibits/${e.id}`} className="card"><Picture id={e.cover} alt={e.alt} /><div><p className="hint">{e.theme}</p><h2>{e.title}</h2>{e.title_other && <p className="other">{e.title_other}</p>}<p>{e.introduction}</p><p className="hint">{e.place}, {e.county} · {plural(e.items, "object")}</p></div></Link></li>)}</ul></Await></div>
  );
}
interface Full { id: string; title: string; title_other: string | null; introduction: string; theme: string; place: string; county: string; fips: string; essay: string[]; items: Card[]; previous: { id: string; title: string } | null; next: { id: string; title: string } | null }
export function ExhibitPage() {
  const { id } = useParams(), q = useQuery(get<Full>(`/api/exhibits/${id}`)), e = q.data;
  useTitle(e?.title ?? "Exhibit");
  useEffect(() => { if (e && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView(); }, [e]);
  return (
    <div className="page"><p><Link className="textlink" to="/exhibits">All exhibits</Link></p>
      <Await q={q} what="this exhibit">{e && <article className="exhibit">
        <header><div><SyntheticTag>Fictional exhibit</SyntheticTag><h1>{e.title}</h1>{e.title_other && <p className="other">{e.title_other}</p>}<p className="lead">{e.introduction}</p><p className="hint">{e.place}, {e.county} County</p><div className="row wrap"><Link className="btn solid" to={`/explore?county=${e.fips}`}>{e.county} County on the map</Link><Link className="btn line" to={`/connections/exhibit:${e.id}`}>Connections</Link></div></div>{e.items[0]?.format === "image" && <Link to={`/archive/${e.items[0].id}`}><Picture id={e.items[0].id} alt={e.items[0].alt} big /></Link>}</header>
        <div className="essay"><p>{e.essay[0]}</p></div>
        <h2>Objects in order</h2><ol className="sequence">{e.items.slice(0, Math.ceil(e.items.length / 2)).map((i) => <Piece key={i.id} i={i} />)}</ol>
        <div className="essay"><p>{e.essay[1]}</p></div>
        <ol className="sequence" start={Math.ceil(e.items.length / 2) + 1}>{e.items.slice(Math.ceil(e.items.length / 2)).map((i) => <Piece key={i.id} i={i} />)}</ol>
        <h2>Chronology</h2><ol className="chrono">{[...e.items].sort((a, b) => a.year - b.year).map((i) => <li key={i.id}><time>{i.year}</time><Link to={`/archive/${i.id}`}>{i.title}</Link></li>)}</ol>
        <nav className="pager" aria-label="Other exhibits">{e.previous ? <Link to={`/exhibits/${e.previous.id}`}><Icon name="left" />{e.previous.title}</Link> : <span />}{e.next && <Link to={`/exhibits/${e.next.id}`}>{e.next.title}<Icon name="right" /></Link>}</nav>
      </article>}</Await></div>
  );
}
const Piece = ({ i }: { i: Card }) => <li id={i.id}><Link to={`/archive/${i.id}`}>{i.format === "image" ? <Picture id={i.id} alt={i.alt} /> : <blockquote>{(i.text ?? "").slice(0, 240)}{(i.text ?? "").length > 240 ? "…" : ""}</blockquote>}<div><p className="hint">{i.kind}, {i.year}</p><h3>{i.title}</h3><p>{i.description}</p></div></Link></li>;
