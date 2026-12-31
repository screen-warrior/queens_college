import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Await } from "../components/ui";
import { get, useDictionary, useTitle } from "../lib/data";
import { amount, num, plural } from "../lib/format";

interface Manifest { edition: string; seed: number; counts: Record<string, number>; fields: { total: number; original: number; added: number; calculated: number }; boundaries: string; missing: string; money: string; units: string; release_no: number }
export function Methods() {
  useTitle("Methods");
  const m = useQuery(get<Manifest>("/api/manifest")), q = useDictionary(), [find, setFind] = useState("");
  const fields = [...q.dict.values()].filter((f) => `${f.label} ${f.group} ${f.help}`.toLowerCase().includes(find.toLowerCase())), d = m.data;
  return (
    <div className="page prose">
      <h1>Methods and data dictionary</h1><p className="lead">How the demo makes its data, counts it and describes it.</p>
      <h2>Nothing here is a real finding</h2><p>A generator with a fixed seed invents every person, household, organization and archive object. County names and boundaries are real. Areas are random points inside each county, not census tracts, and nobody has a name, address or birth date.</p>
      <Await q={m} what="the release details">{d && <dl className="facts wide"><div><dt>Data release</dt><dd>{d.release_no}</dd></div><div><dt>Edition and seed</dt><dd>{d.edition}, {d.seed}</dd></div><div><dt>People and households</dt><dd>{num(d.counts.person)} fictional people in {num(d.counts.household)} households</dd></div><div><dt>Places</dt><dd>{num(d.counts.county)} counties and {num(d.counts.zone)} synthetic areas, in 6 snapshots</dd></div><div><dt>Fields</dt><dd>{d.fields.total}: {d.fields.original} original, {d.fields.added} added, {d.fields.calculated} calculated</dd></div><div><dt>Boundaries</dt><dd>{d.boundaries}</dd></div><div><dt>Money</dt><dd>{d.money}</dd></div></dl>}</Await>
      <h2>How counting works</h2><ul><li>Each fictional person stands for a number of simulated residents, called a weight. Every count adds weights.</li><li>Every percentage is 100 × numerator ÷ denominator, from raw weights. Percentages are never averaged.</li><li>A household has its own weight, the smallest one among its members. It counts once, however many members fit a rule, so a count of households is never larger than the count of people in them.</li><li>A weighted median is the first value where the running weight reaches half the total.</li><li>Someone with two ancestries counts once when either one fits.</li><li>In “Count those who”, a question that doesn’t apply to someone leaves them out of the count and the percentage, whether you require an answer or exclude it. In “Start with”, excluding an answer keeps them, because a child is not an employed person.</li></ul>
      <h2>Unknown, zero and not applicable</h2><p>{d?.missing} Zero is a real value. The three are never merged, and unknown answers leave the denominator of a rate.</p>
      <h2>Thin samples</h2><p>A group with fewer than five fictional profiles is marked as illustrative and left out of rankings. For citizenship and disability fields such a group is hidden. Hiding a cell doesn’t stop someone working it out from the totals, so a real release would need a full disclosure review.</p>
      <h2>Maps</h2><p>County colors keep the same cut points in every year. Clusters count areas, not people. The heatmap shows relative intensity of simulated locations at the current zoom. It isn’t density or a hotspot test.</p>
      <h2>Snapshots</h2><p>Each snapshot from 2014 to 2024 is a separate invented population, so a trend compares groups, not the same people. Archive dates are the dates of the fictional objects.</p>
      <h2>A future source</h2><p>A real edition could use the American Community Survey. Its birthplace code 217 is Korea, which can’t support a claim about South Korea alone. The “alone” race columns leave out multiracial respondents, so adding them is not a full AAPI count. Public microdata uses areas of at least 100,000 people, called PUMAs. A large county has several, and small counties share one.</p>
      <h2 id="fields">Data dictionary</h2>
      <Await q={q} what="the dictionary"><label className="field"><span className="cap">Find a field</span><input type="search" value={find} onChange={(e) => setFind(e.target.value)} /></label><p role="status">{plural(fields.length, "field")}</p>
        {fields.map((f) => <details key={f.key} className="def"><summary><b>{f.label}</b> <span className="hint">{f.group}</span></summary><p>{f.help}</p><dl className="facts wide"><div><dt>Recorded for</dt><dd>{{ person: "Each person", household: "Each household, once", area: "Each area" }[f.unit]}</dd></div><div><dt>Covers</dt><dd>{f.coverage}</dd></div><div><dt>Values</dt><dd>{f.kind === "number" ? `Whole numbers, usually ${amount(f, f.lo)} to ${amount(f, f.hi)}` : f.codes.length > 20 ? `${f.codes.length} options` : f.codes.map((c) => c.label).join("; ")}</dd></div><div><dt>Unknown answers</dt><dd>{f.ops.includes("missing") ? "Kept as unknown and reported beside the result" : "None"}</dd></div><div><dt>Can group results</dt><dd>{f.groupable ? "Yes" : "No, use it as a condition"}</dd></div><div><dt>Possible future source</dt><dd>{f.acs || "None"}</dd></div><div><dt>Database key</dt><dd><code>{f.key}</code></dd></div></dl></details>)}</Await>
    </div>
  );
}
