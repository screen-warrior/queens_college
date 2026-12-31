import type { Code, Field, Measure } from "./types";

const whole = new Intl.NumberFormat("en-US", { maximumFractionDigits: 0 });
export const num = (n: number | null | undefined) => (n == null ? "–" : whole.format(n));
export const money = (n: number) => (n < 0 ? `−$${whole.format(-n)}` : `$${whole.format(n)}`);

/** Small percentages keep a second digit, so a county at 0.27% never reads as 0.3 or zero. */
export function pct(n: number | null | undefined): string {
  if (n == null) return "–";
  if (n === 0) return "0%";
  if (n < 0.01) return "<0.01%";
  return `${n.toFixed(n < 1 ? 2 : 1)}%`;
}
/** Rounds first, so a difference too small to show reads as zero and not as minus zero. */
export function signed(n: number, digits = 1): string {
  const text = Math.abs(n).toFixed(digits);
  return `${Number(text) === 0 ? "" : n > 0 ? "+" : "−"}${text}`;
}
/** A change in words. One too small to show isn’t called 0.0, and no change at all says so. */
export function moved(by: number, unit: string): string {
  const size = Math.abs(by).toFixed(1);
  return by ? `${by > 0 ? "rose" : "fell"} by ${size === "0.0" ? "less than 0.1" : size}${unit}` : "stayed the same";
}
export const compact = (n: number) => (n >= 1e6 ? `${(n / 1e6).toFixed(1)}M` : n >= 1e4 ? `${Math.round(n / 1e3)}k` : whole.format(n));

export function amount(f: Pick<Field, "fmt">, n: number): string {
  if (f.fmt === "usd") return money(n);
  if (f.fmt === "pct") return `${whole.format(n)}%`;
  if (f.fmt === "year") return String(n);
  return f.fmt === "decimal" && n % 1 ? n.toFixed(1) : whole.format(n);
}
export function reading(measure: Measure, n: number | null, metric?: Field | null): string {
  if (n == null) return "–";
  if (measure === "count") return num(n);
  if (measure === "median") return metric ? amount(metric, n) : num(n);
  return pct(n);
}
/** A stored moment shows its New York date. A plain date, such as a due date, has no time zone to move between. */
export const day = (iso: string) => new Date(iso).toLocaleDateString("en-US", { year: "numeric", month: "short", day: "numeric", timeZone: iso.includes("T") ? "America/New_York" : "UTC" });
export const plural = (n: number, one: string, many = `${one}s`) => `${num(n)} ${n === 1 ? one : many}`;
/** Ends a sentence with a period, unless the title at its end already closes it, as in “Who gets the window?” */
export const ended = (text: string) => (/[.?!]”?$/.test(text) ? text : `${text}.`);
export const isSpecial = (c: Code | undefined) => c === "~unknown" || c === "~na";
export const DISCLOSURE = "Synthetic data. Every observation, person and result is fictional.";
