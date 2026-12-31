/** Map and chart scales. One red ramp for magnitude, with zero and no data drawn separately. */
export const RAMP = ["#FFF1F3", "#FFC2CC", "#F8788F", "#E71939", "#860D22"] as const;
export const ZERO = "#FFFFFF";

/** Round a cut point to two significant digits, so legends stay readable. */
function neat(n: number): number {
  if (n === 0) return 0;
  const p = 10 ** (Math.floor(Math.log10(Math.abs(n))) - 1);
  return Number((Math.round(n / p) * p).toPrecision(12));
}

/** Four increasing cut points, taken from fifths of the values above zero. */
export function breaksFor(values: (number | null | undefined)[]): number[] {
  const v = values.filter((x): x is number => x != null && x > 0).sort((a, b) => a - b);
  if (!v.length) return [];
  const cuts = [0.2, 0.4, 0.6, 0.8].map((q) => neat(v[Math.min(v.length - 1, Math.floor(q * v.length))] ?? 0));
  return [...new Set(cuts)].filter((c) => c > (v[0] ?? 0));
}
export function binOf(n: number, breaks: number[]): number {
  let i = 0;
  while (i < breaks.length && n >= (breaks[i] ?? Infinity)) i++;
  return i;
}
/** With fewer bins the ramp still runs from pale to deep. */
export function rampFor(bins: number): string[] {
  if (bins <= 1) return [RAMP[2]];
  return Array.from({ length: bins }, (_, i) => RAMP[Math.round((i * 4) / (bins - 1))] ?? RAMP[4]);
}
export function colorOf(n: number | null | undefined, breaks: number[]): string | null {
  if (n == null) return null;
  return n === 0 ? ZERO : (rampFor(breaks.length + 1)[binOf(n, breaks)] ?? RAMP[4]);
}
export function niceMax(n: number): number {
  if (n <= 0) return 1;
  const p = 10 ** Math.floor(Math.log10(n));
  return [1, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10].map((m) => m * p).find((m) => m >= n) ?? 10 * p;
}
/** The top of a percentage axis moves in wide steps, so a share that rises from 25.0 to 25.5 gets a longer bar and the others keep theirs. */
export function percentMax(n: number): number {
  const step = n > 10 ? 10 : n > 1 ? 2 : 0;
  return step ? step * Math.ceil(n / step - 1e-9) : niceMax(n);
}
export const topOf = (values: (number | null | undefined)[], percent = false) => (percent ? percentMax : niceMax)(Math.max(0, ...values.map((v) => v ?? 0)));
