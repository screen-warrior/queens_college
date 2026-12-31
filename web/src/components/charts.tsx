import { useEffect, useId, useRef, useState } from "react";
import { num, pct } from "../lib/format";
import { topOf } from "../lib/scale";

export interface Bar { id: string; label: string; value: number | null; text: string; note?: string; sparse?: boolean; special?: boolean; tone?: "second" | "muted" }
interface BarsProps { bars: Bar[]; percent?: boolean; selected?: string | null; compare?: string | null; onPick?: (id: string) => void; caption: string; first?: number }

/** Ranked bars from a zero baseline. Bars keep their identity, so lengths animate between real values. */
export function Bars({ bars, percent, selected, compare, onPick, caption, first = 12 }: BarsProps) {
  const [all, setAll] = useState(false);
  const thin = bars.filter((b) => b.sparse && !b.special), special = bars.filter((b) => b.special), solid = bars.filter((b) => !b.sparse && !b.special);
  const top = topOf(bars.map((b) => b.value), percent);
  const shown = all ? solid : solid.slice(0, first);
  const pinned = solid.filter((b) => (b.id === selected || b.id === compare) && !shown.includes(b));
  const row = (b: Bar) => {
    const inside = <><span className="bar-name">{b.label}</span><span className="bar-track"><span className={`bar-fill ${b.special ? "hatch" : ""} ${b.id === compare ? "second" : (b.tone ?? "")}`} style={{ width: `${b.value == null ? 0 : Math.max(b.value > 0 ? 0.6 : 0, Math.min(100, (100 * b.value) / top))}%` }} /></span><span className="bar-value">{b.text}</span></>;
    return <li key={b.id} className={b.id === selected ? "on" : ""}>{onPick ? <button type="button" aria-pressed={b.id === selected} title={b.note} onClick={() => onPick(b.id)}>{inside}</button> : <div title={b.note}>{inside}</div>}</li>;
  };
  return (
    <div className="bars">
      <ul aria-label={caption}>{[...shown, ...pinned].map(row)}{special.map(row)}</ul>
      {solid.length > first && <button type="button" className="textlink" aria-expanded={all} onClick={() => setAll(!all)}>{all ? `Show the top ${first}` : `Show all ${solid.length}`}</button>}
      {thin.length > 0 && <details><summary>{thin.length} thin {thin.length === 1 ? "sample" : "samples"}, left out of the ranking</summary><p className="hint">Fewer than 5 fictional profiles each. Illustrative only.</p><ul>{thin.map(row)}</ul></details>}
    </div>
  );
}

export interface Column { id: number; label: string; value: number; text: string }
/** Vertical columns for an ordered number, such as single years of age. */
export function Columns({ cols, percent, range, selected, onPick, caption, height = 150, every }: { cols: Column[]; percent?: boolean; range?: [number, number]; selected?: number | null; onPick?: (id: number) => void; caption: string; height?: number; every?: number }) {
  const [over, setOver] = useState<number | null>(null);
  const top = topOf(cols.map((c) => c.value), percent);
  const step = 100 / Math.max(1, cols.length), focus = cols.find((c) => c.id === (over ?? selected));
  const tick = every ?? (cols.length > 60 ? 10 : cols.length > 25 ? 5 : 1);
  return (
    <figure className="columns">
      <p className="readout" aria-hidden="true">{focus ? `${focus.label}: ${focus.text}` : `Highest line: ${percent ? pct(top) : num(top)}`}</p>
      <div className="col-plot" style={{ height }} role="group" aria-label={caption}>
        {cols.map((c) => {
          const dim = range && (c.id < range[0] || c.id > range[1]);
          const style = { width: `${step}%` }, fill = <span className={`col-fill ${dim ? "dim" : ""} ${c.id === selected ? "on" : ""}`} style={{ height: `${(100 * c.value) / top}%` }} />;
          const show = { onPointerEnter: () => setOver(c.id), onPointerLeave: () => setOver(null), onFocus: () => setOver(c.id), onBlur: () => setOver(null) };
          return onPick ? <button key={c.id} type="button" className="col" style={style} aria-pressed={c.id === selected} aria-label={`${c.label}: ${c.text}`} onClick={() => onPick(c.id)} {...show}>{fill}</button> : <span key={c.id} className="col" style={style} {...show}>{fill}</span>;
        })}
      </div>
      <div className="col-axis" aria-hidden="true">{cols.map((c, i) => <span key={c.id} style={{ width: `${step}%` }}>{c.id % tick === 0 || (tick === 1 && i % 1 === 0) ? c.id : ""}</span>)}</div>
    </figure>
  );
}

export interface Series { id: string; label: string; points: { x: number; y: number | null }[] }
const STYLES = [{ stroke: "#E71939", dash: undefined }, { stroke: "#000", dash: "7 4" }, { stroke: "#767676", dash: "2 4" }, { stroke: "#860D22", dash: "12 4" }, { stroke: "#F8788F", dash: undefined }];
/** Lines by snapshot. The markers are the only observations; the line between them is a guide. */
export function Lines({ series, format, percent, focus, onFocus, caption, height = 230 }: { series: Series[]; format: (n: number) => string; percent?: boolean; focus?: number | null; onFocus?: (x: number) => void; caption: string; height?: number }) {
  const [over, setOver] = useState<number | null>(null);
  const id = useId();
  const box = useRef<HTMLElement>(null), [W, setW] = useState(640), narrow = W < 460;
  // The drawing is as wide as its box, so the text keeps its real size in a narrow panel.
  useEffect(() => { const el = box.current; if (!el) return; const o = new ResizeObserver(([e]) => { const w = Math.round(e?.contentRect.width ?? 0); if (w > 0) setW(Math.max(260, w)); }); o.observe(el); return () => o.disconnect(); }, []);
  const L = narrow ? 48 : 64, R = series.length > 1 ? (narrow ? 82 : 130) : 28, T = 16, B = 30;
  const xs = [...new Set(series.flatMap((s) => s.points.map((p) => p.x)))].sort((a, b) => a - b);
  const top = topOf(series.flatMap((s) => s.points.map((p) => p.y)), percent);
  const x = (v: number) => L + ((W - L - R) * (v - (xs[0] ?? 0))) / Math.max(1, (xs.at(-1) ?? 1) - (xs[0] ?? 0));
  const y = (v: number) => T + (height - T - B) * (1 - v / top);
  const at = over ?? focus ?? null;
  // Labels at the line ends move apart when two series finish close together.
  const ends = series.map((s, i) => ({ i, s, y: y(s.points.at(-1)?.y ?? 0) })).sort((a, b) => a.y - b.y);
  ends.forEach((e, i) => { const p = ends[i - 1]; if (p && e.y - p.y < 15) e.y = p.y + 15; });
  return (
    <figure className="lines" ref={box}>
      <svg viewBox={`0 0 ${W} ${height}`} role="img" aria-labelledby={id}>
        <title id={id}>{caption}</title>
        {[0, 0.25, 0.5, 0.75, 1].map((q) => <g key={q}><line x1={L} x2={W - R} y1={y(top * q)} y2={y(top * q)} className={q ? "grid" : "base"} /><text x={L - 8} y={y(top * q) + 4} textAnchor="end">{format(top * q)}</text></g>)}
        {at !== null && <line x1={x(at)} x2={x(at)} y1={T} y2={height - B} className="cross" />}
        {series.map((s, i) => {
          const st = STYLES[i % STYLES.length], pts = s.points.filter((p): p is { x: number; y: number } => p.y !== null);
          return <g key={s.id}><polyline points={pts.map((p) => `${x(p.x)},${y(p.y)}`).join(" ")} fill="none" stroke={st?.stroke} strokeDasharray={st?.dash} strokeWidth="2.5" strokeLinejoin="round" />{pts.map((p) => <circle key={p.x} cx={x(p.x)} cy={y(p.y)} r={p.x === at ? 6.5 : 4.5} fill={st?.stroke} stroke="#fff" strokeWidth="2" />)}</g>;
        })}
        {series.length > 1 && ends.map((e) => <text key={e.s.id} x={W - R + 12} y={e.y + 4} className="end">{e.s.label}</text>)}
        {xs.map((v) => <text key={v} x={x(v)} y={height - 8} textAnchor="middle" className={v === at ? "end" : ""}>{v}</text>)}
        {xs.map((v, i) => <rect key={v} x={i ? (x(xs[i - 1] ?? v) + x(v)) / 2 : 0} width={i ? x(v) - x(xs[i - 1] ?? v) : L + 20} y={0} height={height} fill="transparent" onPointerEnter={() => setOver(v)} onPointerLeave={() => setOver(null)} onClick={() => onFocus?.(v)} style={{ cursor: onFocus ? "pointer" : undefined }} />)}
      </svg>
      <figcaption>
        {onFocus ? <span className="year-dots" role="group" aria-label="Highlight a snapshot">{xs.map((v) => <button type="button" key={v} aria-pressed={v === focus} onFocus={() => setOver(v)} onBlur={() => setOver(null)} onClick={() => onFocus(v)}>{v}</button>)}</span> : null}
        <span className="readout" aria-live="off">{at !== null && series.map((s) => <b key={s.id}>{s.label} {at}: {((v) => (v == null ? "no value" : format(v)))(s.points.find((p) => p.x === at)?.y)}</b>)}</span>
      </figcaption>
    </figure>
  );
}
