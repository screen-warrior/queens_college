import type { Feature, FeatureCollection, MultiPolygon } from "geojson";

export type Counties = FeatureCollection<MultiPolygon, { fips: string; name: string }>;
export type Pt = [number, number];
export const NY: [Pt, Pt] = [[-79.85, 40.45], [-71.8, 45.05]];
export const NYC: [Pt, Pt] = [[-74.28, 40.48], [-73.68, 40.93]];

export function boundsOf(f: Feature<MultiPolygon>): [Pt, Pt] {
  let [a, b, c, d] = [Infinity, Infinity, -Infinity, -Infinity];
  for (const poly of f.geometry.coordinates) for (const p of poly[0] ?? []) {
    const [x = 0, y = 0] = p;
    a = Math.min(a, x); b = Math.min(b, y); c = Math.max(c, x); d = Math.max(d, y);
  }
  return [[a, b], [c, d]];
}
/** The area center of a county's largest part, for labels, circles and flow lines. */
export function centerOf(f: Feature<MultiPolygon>): Pt {
  let best: Pt = [0, 0], most = 0;
  for (const poly of f.geometry.coordinates) {
    const r = poly[0] ?? [];
    let area = 0, x = 0, y = 0;
    for (let i = 0; i + 1 < r.length; i++) {
      const [x0 = 0, y0 = 0] = r[i] ?? [], [x1 = 0, y1 = 0] = r[i + 1] ?? [], k = x0 * y1 - x1 * y0;
      area += k; x += (x0 + x1) * k; y += (y0 + y1) * k;
    }
    if (Math.abs(area) > most) { most = Math.abs(area); best = [x / (3 * area), y / (3 * area)]; }
  }
  return best;
}
/** A gently curved line, so opposite directions between two counties don't overlap. */
export function arc([x0, y0]: Pt, [x1, y1]: Pt, n = 32): Pt[] {
  const mx = (x0 + x1) / 2 - (y1 - y0) * 0.18, my = (y0 + y1) / 2 + (x1 - x0) * 0.18;
  return Array.from({ length: n + 1 }, (_, i) => { const t = i / n, u = 1 - t; return [u * u * x0 + 2 * u * t * mx + t * t * x1, u * u * y0 + 2 * u * t * my + t * t * y1]; });
}
/** Flat map used by the fallback, small maps and print. New York is small enough for one standard parallel. */
export const SVG = { w: 640, h: 500 };
const K = Math.cos((42.8 * Math.PI) / 180), S = Math.min(620 / ((NY[1][0] - NY[0][0]) * K), 480 / (NY[1][1] - NY[0][1]));
export const flat = ([x = 0, y = 0]: number[]): Pt => [10 + (x - NY[0][0]) * K * S, 10 + (NY[1][1] - y) * S];
const made = new WeakMap<Feature<MultiPolygon>, string>();
export function pathOf(f: Feature<MultiPolygon>): string {
  let d = made.get(f);
  if (!d) {
    d = f.geometry.coordinates.flatMap((poly) => poly.map((r) => `M${r.map((p) => flat(p).map((n) => n.toFixed(1)).join(",")).join("L")}Z`)).join("");
    made.set(f, d);
  }
  return d;
}
