/** Self-contained figures: title, scope, source and the synthetic label travel inside the picture. */
import { saveBlob } from "./api";
import { DISCLOSURE } from "./format";
import { topOf } from "./scale";

export interface Figure { title: string; scope: string; source: string; percent?: boolean; rows: { label: string; value: number | null; text: string }[] }
const esc = (s: string) => s.replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]!);
function wrap(s: string, n: number): string[] {
  const out = [""];
  for (const w of s.split(" ")) if ((out.at(-1) + w).length > n) out.push(`${w} `); else out[out.length - 1] += `${w} `;
  return out.map((l) => l.trim()).filter(Boolean);
}
export function figureSvg(f: Figure): string {
  const head = wrap(f.title, 66), scope = wrap(f.scope, 100), top = 34 + head.length * 28 + scope.length * 20, h = top + 30 + f.rows.length * 26, max = topOf(f.rows.map((r) => r.value), f.percent);
  const text = (x: number, y: number, s: string, o = "") => `<text x="${x}" y="${y}" ${o}>${esc(s)}</text>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="900" height="${h + 74}" viewBox="0 0 900 ${h + 74}" font-family="'Public Sans','Segoe UI',Arial,sans-serif" font-size="14" fill="#000"><title>${esc(f.title)}</title><rect width="900" height="100%" fill="#fff"/><rect width="900" height="6" fill="#E71939"/>
${head.map((l, i) => text(30, 44 + i * 28, l, 'font-size="22" font-weight="700"')).join("")}${scope.map((l, i) => text(30, 44 + head.length * 28 + i * 20 - 4, l, 'fill="#444"')).join("")}
${f.rows.map((r, i) => { const y = top + 26 + i * 26, w = r.value == null ? 0 : (500 * r.value) / max; return `${text(210, y + 5, r.label.length > 26 ? `${r.label.slice(0, 25)}…` : r.label, 'text-anchor="end"')}<rect x="222" y="${y - 8}" width="${w.toFixed(1)}" height="16" fill="#E71939" stroke="#860D22" stroke-width=".6"/>${text(230 + w, y + 5, r.text, 'font-weight="600"')}`; }).join("")}
<path d="M222 ${top + 10}V${h}" stroke="#000"/>${text(30, h + 32, f.source, 'font-size="12" fill="#444"')}${text(30, h + 52, `${DISCLOSURE} Independent demo.`, 'font-size="12" font-weight="700"')}</svg>`;
}
/** The title as a file name. A long one ends after a whole word. */
export function fileName(title: string): string {
  const words = title.toLowerCase().replace(/,/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
  return `synthetic-${words.length > 80 ? words.slice(0, 81).replace(/-[^-]*$/, "") : words}`;
}
export async function saveFigure(f: Figure, type: "svg" | "png") {
  const svg = new Blob([figureSvg(f)], { type: "image/svg+xml" }), name = fileName(f.title);
  if (type === "svg") return saveBlob(svg, `${name}.svg`);
  const url = URL.createObjectURL(svg), img = new Image();
  try {
    img.src = url;
    await img.decode();
    const c = document.createElement("canvas");
    c.width = img.naturalWidth * 2; c.height = img.naturalHeight * 2;
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    const png = await new Promise<Blob | null>((ok) => c.toBlob(ok, "image/png"));
    if (!png) throw new Error("This browser couldn’t make the image. Try the SVG instead.");
    saveBlob(png, `${name}.png`);
  } finally { URL.revokeObjectURL(url); }
}
