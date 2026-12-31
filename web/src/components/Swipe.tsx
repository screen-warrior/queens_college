import { useRef, useState } from "react";
import type { Counties, Pt } from "../lib/geo";
import { AtlasMap, type Camera, type MapHandle } from "./AtlasMap";
import type { Values } from "./SvgMap";
import { Btn } from "./ui";

/** Two years on one geography with the same colors. A divider shows more of one or the other. */
export function Swipe({ geo, left, right, years, breaks, selected, compare, home, camera, onSelect }: { geo: Counties; left: Values; right: Values; years: [number, number]; breaks: number[]; selected?: string | null; compare?: string | null; home?: [Pt, Pt]; camera?: Camera | null; onSelect: (f: string) => void }) {
  const [at, setAt] = useState(50), a = useRef<MapHandle>(null), b = useRef<MapHandle>(null), busy = useRef(false), box = useRef<HTMLDivElement>(null);
  const follow = (to: typeof a) => (c: Camera) => { if (busy.current) return; busy.current = true; to.current?.jump(c); busy.current = false; };
  const drag = (e: React.PointerEvent) => { const r = box.current!.getBoundingClientRect(); setAt(Math.round(Math.max(0, Math.min(100, (100 * (e.clientX - r.left)) / r.width)))); };
  const shared = { geo, breaks, mode: "counties" as const, selected, compare, home, camera, onSelect, bare: true };
  return (
    <div className="swipe">
      <div className="swipe-maps" ref={box}>
        <AtlasMap {...shared} values={left} handle={a} onMove={follow(b)} label={`County share in ${years[0]}`} />
        <div className="swipe-top" style={{ clipPath: `inset(0 0 0 ${at}%)` }}><AtlasMap {...shared} values={right} handle={b} onMove={follow(a)} label={`County share in ${years[1]}`} /></div>
        <span className="swipe-year l">{years[0]}</span><span className="swipe-year r">{years[1]}</span>
        <div className="swipe-bar" style={{ left: `${at}%` }} onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)} onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) drag(e); }}><i /></div>
      </div>
      <div className="row swipe-tools"><Btn onClick={() => setAt(100)}>Only {years[0]}</Btn><label className="slider grow"><span>Divider</span><input type="range" min="0" max="100" value={at} aria-valuetext={`${at}% of the map shows ${years[0]}`} onChange={(e) => setAt(Number(e.target.value))} /></label><Btn onClick={() => setAt(0)}>Only {years[1]}</Btn></div>
    </div>
  );
}
