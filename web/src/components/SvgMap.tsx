import { memo, useId, type ReactNode } from "react";
import { SVG, centerOf, flat, pathOf, type Counties } from "../lib/geo";
import { colorOf } from "../lib/scale";
import type { Zone } from "../lib/types";

export type Values = Map<string, { v: number | null; text: string }>;
interface Props { geo: Counties; values: Values; breaks: number[]; selected?: string | null; compare?: string | null; onSelect?: (fips: string) => void; label: string; zones?: Zone[]; draw?: boolean; circles?: number; children?: ReactNode }

/** A light drawing of the same counties. It serves the home page, side-by-side maps, print, and devices without WebGL. */
export const SvgMap = memo(function SvgMap({ geo, values, breaks, selected, compare, onSelect, label, zones, draw, circles, children }: Props) {
  const hatch = `h${useId().replace(/\W/g, "")}`;
  const mark = (fips: string | null | undefined, cls: string) => { const f = geo.features.find((x) => x.properties.fips === fips); return f && <g className={cls}><path d={pathOf(f)} className="halo" /><path d={pathOf(f)} className="edge" /></g>; };
  const most = Math.max(1, ...(zones ?? []).map((z) => z.n));
  return (
    <svg className={`svgmap ${draw ? "draw" : ""}`} viewBox={`0 0 ${SVG.w} ${SVG.h}`} role="img" aria-label={label}>
      <defs><pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)"><rect width="6" height="6" fill="#f2f2f2" /><path d="M0 0V6" stroke="#8a8a8a" strokeWidth="2" /></pattern></defs>
      <g className="counties">
        {geo.features.map((f) => {
          const { fips, name } = f.properties, v = values.get(fips);
          return <path key={fips} d={pathOf(f)} pathLength={1} fill={circles ? "#f4f4f4" : (colorOf(v?.v, breaks) ?? `url(#${hatch})`)} onClick={onSelect && (() => onSelect(fips))} className={onSelect ? "live" : ""} data-fips={fips}><title>{`${name}: ${v?.text ?? "No data"}`}</title></path>;
        })}
      </g>
      {circles && geo.features.map((f) => { const v = values.get(f.properties.fips)?.v ?? 0, [x, y] = flat(centerOf(f)); return v > 0 && <circle key={f.properties.fips} cx={x} cy={y} r={34 * Math.sqrt(v / circles)} className="bubble" />; })}
      {zones?.filter((z) => z.n > 0).map((z) => { const [x, y] = flat([z.lon, z.lat]); return <circle key={z.id} cx={x} cy={y} r={1 + 6 * Math.sqrt(z.n / most)} className="bubble" />; })}
      {mark(compare, "sel two")}{mark(selected, "sel")}{children}
    </svg>
  );
});

export function Legend({ breaks, format, title, note, compact }: { breaks: number[]; format: (n: number) => string; title: string; note?: ReactNode; compact?: boolean }) {
  const bins = breaks.length + 1;
  const name = (i: number) => (!breaks.length ? "Above zero" : i === 0 ? `Under ${format(breaks[0] ?? 0)}` : i === breaks.length ? `${format(breaks[i - 1] ?? 0)} or more` : `${format(breaks[i - 1] ?? 0)} to ${format(breaks[i] ?? 0)}`);
  return (
    <div className={`legend ${compact ? "compact" : ""}`}>
      <p className="cap">{title}</p>
      <ul>{Array.from({ length: bins }, (_, i) => <li key={i}><i style={{ background: colorOf(i ? (breaks[i - 1] ?? 0) : (breaks[0] ?? 2) / 2, breaks) ?? "" }} />{name(i)}</li>)}<li><i className="zero" />Zero</li><li><i className="hatch" />No data</li></ul>
      {note && <p className="hint">{note}</p>}
    </div>
  );
}
