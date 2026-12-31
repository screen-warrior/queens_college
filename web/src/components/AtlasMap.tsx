import type { Feature, FeatureCollection, LineString, Point } from "geojson";
import * as maplibregl from "maplibre-gl";
import { type GeoJSONSource, type Map as GL, type MapGeoJSONFeature } from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?url";
import { useEffect, useImperativeHandle, useMemo, useRef, useState, type Ref } from "react";
import { NY, NYC, arc, boundsOf, centerOf, type Counties, type Pt } from "../lib/geo";
import { useMotion } from "../lib/motion";
import { colorOf } from "../lib/scale";
import type { Facility, Flow, HistoryPlace, OverlayId, Route, Site, Zone } from "../lib/types";
import { SvgMap, type Values } from "./SvgMap";
import { Btn } from "./ui";

maplibregl.setWorkerUrl(workerUrl);

export type Mode = "counties" | "circles" | "clusters" | "heat";
export interface Overlays { organizations?: Site[]; facilities?: Facility[]; routes?: Route[]; jobs?: Flow[]; history?: HistoryPlace[] }
export interface Camera { lng: number; lat: number; z: number }
export interface GroupInfo { count: number; sum: number; counties: string[]; members: { id: string; fips: string; n: number }[] }
export interface Picked { kind: "organizations" | "facilities" | "history" | "routes"; ids: string[] }
export interface MapHandle { fit: () => void; nyc: () => void; zoomTo: (fips: string) => void; replay: () => void; jump: (c: Camera) => void }
interface Props {
  geo: Counties; mode: Mode; instead?: Mode; values: Values; breaks: number[]; circleMax?: number; zones?: Zone[]; heatRef?: number; selected?: string | null; compare?: string | null; onSelect?: (fips: string) => void;
  limit?: string[]; overlays?: Overlays; order?: OverlayId[]; opacity?: Partial<Record<OverlayId, number>>; still?: boolean; home?: [Pt, Pt]; camera?: Camera | null; onCamera?: (c: Camera) => void; onMove?: (c: Camera) => void;
  onHand?: () => void; onPlain?: (plain: boolean) => void; onGroup?: (g: GroupInfo | null) => void; onPick?: (p: Picked) => void; label: string; gentle?: boolean; handle?: Ref<MapHandle>; bare?: boolean;
}

const FONT = ["Public Sans Variable", "Segoe UI", "Arial"];
const empty: FeatureCollection = { type: "FeatureCollection", features: [] };
const spot = (c: Camera) => `${c.lng},${c.lat},${c.z}`;
const points = <T,>(rows: T[], at: (r: T) => Pt, props: (r: T) => Record<string, unknown>): FeatureCollection => ({ type: "FeatureCollection", features: rows.map((r) => ({ type: "Feature", geometry: { type: "Point", coordinates: at(r) }, properties: props(r) })) });

/** Small symbols drawn here, so places never look like population circles. */
function symbol(draw: (c: CanvasRenderingContext2D) => void, size = 48): ImageData {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const c = canvas.getContext("2d")!;
  draw(c);
  return c.getImageData(0, 0, size, size);
}
const shape = (pts: [number, number][], fill: string, stroke = "#fff") => symbol((c) => { c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); c.closePath(); c.lineJoin = "round"; c.lineWidth = 9; c.strokeStyle = stroke; c.stroke(); c.lineWidth = 4; c.strokeStyle = "#000"; c.stroke(); c.fillStyle = fill; c.fill(); });
const SHAPES = {
  square: () => shape([[10, 10], [38, 10], [38, 38], [10, 38]], "#000"), triangle: () => shape([[24, 7], [42, 39], [6, 39]], "#fff"), diamond: () => shape([[24, 5], [43, 24], [24, 43], [5, 24]], "#E71939"),
  arrow: () => symbol((c) => { c.beginPath(); c.moveTo(42, 24); c.lineTo(12, 9); c.lineTo(20, 24); c.lineTo(12, 39); c.closePath(); c.lineWidth = 6; c.strokeStyle = "#fff"; c.stroke(); c.fillStyle = "#000"; c.fill(); }),
  hatch: () => symbol((c) => { c.fillStyle = "#f2f2f2"; c.fillRect(0, 0, 16, 16); c.strokeStyle = "#8a8a8a"; c.lineWidth = 3; for (const d of [-16, 0, 16]) { c.beginPath(); c.moveTo(d, 16); c.lineTo(d + 16, 0); c.stroke(); } }, 16),
};
const GROUP: Record<OverlayId, string[]> = { organizations: ["org-group", "org-count", "org"], facilities: ["fac-group", "fac-count", "fac"], routes: ["route-halo", "route", "stop"], jobs: ["job-halo", "job", "job-arrow", "job-dot"], history: ["hist"] };
const OPACITY: Record<string, string[]> = { symbol: ["icon-opacity", "text-opacity"], line: ["line-opacity"], circle: ["circle-opacity", "circle-stroke-opacity"], fill: ["fill-opacity"] };

function addLayers(m: GL, geo: Counties) {
  for (const [n, draw] of Object.entries(SHAPES)) m.addImage(n, draw(), { pixelRatio: 2 });
  const fade = { duration: 300, delay: 0 };
  m.addSource("counties", { type: "geojson", data: geo });
  m.addSource("names", { type: "geojson", data: points(geo.features, centerOf, (f) => ({ ...f.properties, big: ["36081", "36047", "36061", "36005", "36085", "36029", "36055", "36067", "36001", "36059", "36103", "36119"].indexOf(f.properties.fips) })) });
  m.addSource("bubbles", { type: "geojson", data: empty });
  m.addSource("zones", { type: "geojson", data: empty, cluster: true, clusterRadius: 45, clusterMaxZoom: 13, clusterProperties: { sum: ["+", ["get", "n"]] } });
  m.addSource("heat", { type: "geojson", data: empty });
  m.addSource("split", { type: "geojson", data: empty });
  for (const s of ["org", "fac"]) m.addSource(s, { type: "geojson", data: empty, cluster: true, clusterRadius: 38, clusterMaxZoom: 12 });
  for (const s of ["hist", "route", "stop", "job", "job-end", "job-dot"]) m.addSource(s, { type: "geojson", data: empty });

  m.addLayer({ id: "ground", type: "fill", source: "counties", paint: { "fill-color": "#f6f6f6" } });
  m.addLayer({ id: "fill", type: "fill", source: "counties", paint: { "fill-color": "#f6f6f6", "fill-opacity": 0, "fill-opacity-transition": fade } });
  m.addLayer({ id: "nodata", type: "fill", source: "counties", filter: ["in", ["get", "fips"], ["literal", []]], paint: { "fill-pattern": "hatch", "fill-opacity-transition": fade } });
  m.addLayer({ id: "heat", type: "heatmap", source: "heat", paint: {
    // The radius and strength depend on zoom alone, so every snapshot is drawn on the same scale. The strength is low where New York City fills the map, and the colors change fastest at the pale end, so both the city and the small places keep their pattern.
    "heatmap-weight": ["get", "w"], "heatmap-radius": ["interpolate", ["linear"], ["zoom"], 5, 14, 8, 28, 11, 46, 14, 80], "heatmap-intensity": ["interpolate", ["linear"], ["zoom"], 5, 0.07, 6, 0.1, 8, 0.04, 9.5, 0.06, 11, 0.18, 14, 0.8],
    "heatmap-color": ["interpolate", ["linear"], ["heatmap-density"], 0, "rgba(255,194,204,0)", 0.025, "rgba(255,194,204,.65)", 0.15, "#F8788F", 0.45, "#E71939", 1, "#860D22"], "heatmap-opacity": 0, "heatmap-opacity-transition": fade } });
  m.addLayer({ id: "edge", type: "line", source: "counties", paint: { "line-color": "#8b8b8b", "line-width": ["interpolate", ["linear"], ["zoom"], 5, 0.6, 9, 1.4] } });
  for (const [id, dash] of [["compare", [2, 1.5]], ["selected", null]] as const) {
    m.addLayer({ id: `${id}-halo`, type: "line", source: "counties", filter: ["==", ["get", "fips"], ""], layout: { "line-join": "round" }, paint: { "line-color": "#fff", "line-width": 7 } });
    m.addLayer({ id, type: "line", source: "counties", filter: ["==", ["get", "fips"], ""], layout: { "line-join": "round" }, paint: { "line-color": "#000", "line-width": 3, ...(dash ? { "line-dasharray": [...dash] } : {}) } });
  }
  m.addLayer({ id: "bubbles", type: "circle", source: "bubbles", paint: { "circle-radius": ["get", "r"], "circle-color": "#E71939", "circle-opacity": 0, "circle-stroke-color": "#860D22", "circle-stroke-width": 1.2, "circle-stroke-opacity": 0, "circle-opacity-transition": fade, "circle-stroke-opacity-transition": fade } });
  const size = ["interpolate", ["linear"], ["get", "point_count"], 2, 13, 50, 20, 500, 30] as unknown as number;
  m.addLayer({ id: "group", type: "circle", source: "zones", filter: ["has", "point_count"], paint: { "circle-radius": size, "circle-color": ["step", ["get", "point_count"], "#AE122B", 25, "#860D22"], "circle-stroke-color": "#fff", "circle-stroke-width": 2, "circle-opacity": 0, "circle-stroke-opacity": 0, "circle-opacity-transition": fade, "circle-stroke-opacity-transition": fade } });
  m.addLayer({ id: "leaf", type: "circle", source: "zones", filter: ["!", ["has", "point_count"]], paint: { "circle-radius": ["interpolate", ["linear"], ["sqrt", ["get", "n"]], 0, 4, 60, 11], "circle-color": "#fff", "circle-stroke-color": "#AE122B", "circle-stroke-width": 2.5, "circle-opacity": 0, "circle-stroke-opacity": 0, "circle-opacity-transition": fade, "circle-stroke-opacity-transition": fade } });
  m.addLayer({ id: "group-count", type: "symbol", source: "zones", filter: ["has", "point_count"], layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": FONT, "text-size": 12.5, "text-allow-overlap": true }, paint: { "text-color": "#fff", "text-opacity": 0, "text-opacity-transition": fade } });
  m.addLayer({ id: "split", type: "circle", source: "split", paint: { "circle-radius": ["get", "r"], "circle-color": "#AE122B", "circle-stroke-color": "#fff", "circle-stroke-width": 2 } });
  m.addLayer({ id: "names", type: "symbol", source: "names", layout: { "text-field": ["step", ["zoom"], ["case", [">=", ["get", "big"], 0], ["get", "name"], ""], 6.8, ["get", "name"]], "text-font": FONT, "text-size": ["interpolate", ["linear"], ["zoom"], 5, 11, 9, 14], "symbol-sort-key": ["case", ["<", ["get", "big"], 0], 99, ["get", "big"]], "text-padding": 2, "text-radial-offset": 1 }, paint: { "text-color": "#000", "text-halo-color": "#fff", "text-halo-width": 1.8 } });

  m.addLayer({ id: "route-halo", type: "line", source: "route", layout: { "line-join": "round", "line-cap": "round" }, paint: { "line-color": "#fff", "line-width": 6 } });
  m.addLayer({ id: "route", type: "line", source: "route", layout: { "line-join": "round" }, paint: { "line-color": "#000", "line-width": 2.5, "line-dasharray": [3, 1.2] } });
  m.addLayer({ id: "stop", type: "circle", source: "stop", paint: { "circle-radius": 4.5, "circle-color": "#fff", "circle-stroke-color": "#000", "circle-stroke-width": 2 } });
  m.addLayer({ id: "job-halo", type: "line", source: "job", layout: { "line-cap": "round" }, paint: { "line-color": "#fff", "line-width": ["+", 3, ["get", "w"]] } });
  m.addLayer({ id: "job", type: "line", source: "job", layout: { "line-cap": "round" }, paint: { "line-color": "#474747", "line-width": ["get", "w"] } });
  m.addLayer({ id: "job-arrow", type: "symbol", source: "job-end", layout: { "icon-image": "arrow", "icon-size": 0.75, "icon-rotate": ["get", "turn"], "icon-rotation-alignment": "map", "icon-allow-overlap": true } });
  m.addLayer({ id: "job-dot", type: "circle", source: "job-dot", paint: { "circle-radius": 5, "circle-color": "#E71939", "circle-stroke-color": "#fff", "circle-stroke-width": 1.5 } });
  for (const [s, icon, ink] of [["org", "square", "#fff"], ["fac", "triangle", "#000"]] as const) {
    m.addLayer({ id: `${s}-group`, type: "symbol", source: s, filter: ["has", "point_count"], layout: { "icon-image": icon, "icon-size": ["interpolate", ["linear"], ["get", "point_count"], 2, 1.25, 60, 2], "icon-allow-overlap": true } });
    m.addLayer({ id: `${s}-count`, type: "symbol", source: s, filter: ["has", "point_count"], layout: { "text-field": ["get", "point_count_abbreviated"], "text-font": FONT, "text-size": 11, "text-allow-overlap": true, "text-offset": [0, s === "fac" ? 0.35 : 0] }, paint: { "text-color": ink } });
    m.addLayer({ id: s, type: "symbol", source: s, filter: ["!", ["has", "point_count"]], layout: { "icon-image": icon, "icon-size": 0.72, "icon-allow-overlap": true } });
  }
  m.addLayer({ id: "hist", type: "symbol", source: "hist", layout: { "icon-image": "diamond", "icon-size": 0.95, "icon-allow-overlap": true, "text-field": ["step", ["zoom"], "", 7.5, ["get", "name"]], "text-font": FONT, "text-size": 12, "text-offset": [0, 1.3], "text-anchor": "top", "text-optional": true }, paint: { "text-halo-color": "#fff", "text-halo-width": 2 } });
}

export function AtlasMap(p: Props) {
  const { geo, mode, values, breaks, circleMax = 1, zones, heatRef = 1, selected, compare, limit, overlays, order, opacity, still, camera, label, gentle, handle, bare } = p;
  const box = useRef<HTMLDivElement>(null), map = useRef<GL | null>(null), live = useRef(p);
  live.current = p;
  const [ready, setReady] = useState(false), [failed, setFailed] = useState(() => new URLSearchParams(location.search).get("webgl") === "off");
  const reduced = useMotion((s) => s.reduced);
  const calm = useRef(reduced);
  calm.current = reduced;
  const centers = useMemo(() => new Map(geo.features.map((f) => [f.properties.fips, centerOf(f)])), [geo]);
  const raf = useRef(0), parting = useRef(0), quiet = useRef(false), known = useRef(camera ? spot(camera) : null);
  const [round, setRound] = useState(0);
  const pad = 26;
  const bounds = (b: [Pt, Pt], ms = 600, padding = pad) => map.current?.fitBounds(b, { padding, duration: calm.current ? 0 : ms });
  const zoomTo = (fips: string) => { const f = geo.features.find((x) => x.properties.fips === fips); if (f) bounds(boundsOf(f), 650, 60); };
  useImperativeHandle(handle, () => ({ fit: () => bounds(NY), nyc: () => bounds(NYC), zoomTo, replay: () => setRound((n) => n + 1), jump: (c) => map.current?.jumpTo({ center: [c.lng, c.lat], zoom: c.z }) }));

  useEffect(() => { live.current.onPlain?.(failed); }, [failed]);
  useEffect(() => {
    if (failed || !box.current) return;
    let m: GL;
    try {
      m = new maplibregl.Map({
        container: box.current, style: { version: 8, sources: {}, layers: [{ id: "bg", type: "background", paint: { "background-color": "#fff" } }] },
        ...(live.current.camera ? { center: [live.current.camera.lng, live.current.camera.lat] as Pt, zoom: live.current.camera.z } : { bounds: live.current.home ?? NY, fitBoundsOptions: { padding: pad } }),
        attributionControl: false, dragRotate: false, pitchWithRotate: false, touchPitch: false, minZoom: 4.5, maxZoom: 15, maxBounds: [[-84, 38.5], [-68, 47]],
        cooperativeGestures: gentle || matchMedia("(pointer: coarse)").matches, fadeDuration: calm.current ? 0 : 200, canvasContextAttributes: { preserveDrawingBuffer: false },
      });
    } catch { setFailed(true); return; }
    map.current = m;
    m.touchZoomRotate.disableRotation();
    m.keyboard.disableRotation();
    m.getCanvas().setAttribute("aria-label", live.current.label);
    m.on("error", (e) => { if (/webgl/i.test(e.error?.message ?? "")) setFailed(true); });
    const cam = (): Camera => { const c = m.getCenter(); return { lng: +c.lng.toFixed(4), lat: +c.lat.toFixed(4), z: +m.getZoom().toFixed(2) }; };
    m.on("load", () => { addLayers(m, geo); setReady(true); });
    m.on("move", (e) => { if (e.originalEvent || !live.current.onCamera) live.current.onMove?.(cam()); });
    m.on("movestart", (e) => { if (e.originalEvent) live.current.onHand?.(); });
    m.on("wheel", () => live.current.onHand?.()); // one notch of a wheel starts its move without saying so
    m.on("moveend", () => { if (map.current === m && !quiet.current && live.current.onCamera) { const c = cam(); known.current = spot(c); live.current.onCamera(c); } });
    const hit = ["org-group", "org", "fac-group", "fac", "hist", "stop", "group", "leaf"];
    const under = (pt: maplibregl.PointLike, layers: string[]): MapGeoJSONFeature | undefined => m.getLayer("names") && m.queryRenderedFeatures(pt, { layers: layers.filter((l) => m.getLayoutProperty(l, "visibility") !== "none") })[0];
    m.on("mousemove", (e) => { m.getCanvas().style.cursor = under(e.point, [...(live.current.mode === "clusters" ? hit : hit.slice(0, 6)), "ground"]) ? "pointer" : ""; });
    m.on("click", async (e) => {
      const f = under(e.point, live.current.mode === "clusters" ? hit : hit.slice(0, 6));
      const now = live.current, kind = f?.layer.id ?? "", at = (f?.geometry as Point | undefined)?.coordinates as Pt | undefined;
      if (!f || !at) { const c = under(e.point, ["ground"]); now.onGroup?.(null); if (c) now.onSelect?.(String(c.properties.fips)); return; }
      now.onHand?.();
      // What was opened stays in the free part of the map: right of the card, left of the buttons. A narrow map has its card underneath.
      const card = m.getContainer().clientWidth > 640 ? 316 : 0, show = (to: Pt, z: number, left = card) => m.easeTo({ center: to, zoom: z, offset: [(left - 52) / 2, 0], duration: calm.current ? 0 : 550 });
      if (card && e.point.x < card + 14 && !kind.endsWith("group")) show(at, m.getZoom());
      if (kind === "leaf") return now.onGroup?.({ count: 1, sum: Number(f.properties.n), counties: [String(f.properties.fips)], members: [f.properties as GroupInfo["members"][number]] });
      if (kind.endsWith("group")) {
        const src = m.getSource<GeoJSONSource>(f.source)!, id = Number(f.properties.cluster_id);
        const [z, list, kids] = await Promise.all([src.getClusterExpansionZoom(id), src.getClusterLeaves(id, 5000, 0), src.getClusterChildren(id) as Promise<Feature<Point>[]>]);
        if (map.current !== m) return; // the page was left in the meantime
        const mid = [0, 1].map((i) => { const v = kids.map((k) => k.geometry.coordinates[i]!); return (Math.min(...v) + Math.max(...v)) / 2; }) as Pt;
        if (kind === "group") {
          const members = list.map((x) => x.properties as GroupInfo["members"][number]).sort((a, b) => b.n - a.n);
          now.onGroup?.({ count: members.length, sum: members.reduce((t, x) => t + x.n, 0), counties: [...new Set(members.map((x) => x.fips))], members });
          if (!calm.current) split(m, at, kids, (f) => { cancelAnimationFrame(parting.current); parting.current = requestAnimationFrame(f); });
        } else if (z > 12) now.onPick?.({ kind: kind === "org-group" ? "organizations" : "facilities", ids: list.map((x) => String(x.properties?.id)) });
        return show(mid, Math.min(z + 0.1, 14.5), kind === "group" || z > 12 ? card : 0);
      }
      now.onPick?.({ kind: kind === "org" ? "organizations" : kind === "fac" ? "facilities" : kind === "stop" ? "routes" : "history", ids: [String(f.properties.id)] });
    });
    const watch = new ResizeObserver(() => m.resize());
    watch.observe(box.current);
    return () => { map.current = null; watch.disconnect(); cancelAnimationFrame(raf.current); cancelAnimationFrame(parting.current); m.remove(); setReady(false); };
    // The map is built once. Later changes update its sources and paint.
  }, [failed, geo, gentle]);

  useEffect(() => { map.current?.getCanvas().setAttribute("aria-label", label); }, [label, ready]);

  useEffect(() => { // a camera from the address bar, such as Back, or a link that has none. The map's own reports come back here too, and are left alone
    const m = map.current, to = camera ? spot(camera) : null;
    if (!ready || !m || to === known.current) return;
    known.current = to;
    quiet.current = true; // a move that this one cuts short has nothing to report
    if (camera) m.jumpTo({ center: [camera.lng, camera.lat], zoom: camera.z }); else bounds(live.current.home ?? NY);
    quiet.current = false;
  }, [camera?.lng, camera?.lat, camera?.z, ready]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => { // county shading
    const m = map.current;
    if (!ready || !m) return;
    const ids = geo.features.map((f) => f.properties.fips), blank = ids.filter((f) => values.get(f)?.v == null || (limit?.length && !limit.includes(f)));
    m.setPaintProperty("fill", "fill-color", ["match", ["get", "fips"], ...ids.flatMap((f) => [f, colorOf(values.get(f)?.v, breaks) ?? "#f2f2f2"]), "#f2f2f2"] as never);
    m.setFilter("nodata", ["in", ["get", "fips"], ["literal", mode === "counties" ? blank : []]]);
    m.getSource<GeoJSONSource>("bubbles")?.setData(points(geo.features.filter((f) => (values.get(f.properties.fips)?.v ?? 0) > 0 && (!limit?.length || limit.includes(f.properties.fips))), (f) => centers.get(f.properties.fips)!, (f) => ({ fips: f.properties.fips, r: 38 * Math.sqrt((values.get(f.properties.fips)?.v ?? 0) / circleMax) })));
  }, [ready, values, breaks, geo, mode, limit, centers, circleMax]);

  useEffect(() => { // one base view at a time, crossfaded in place
    const m = map.current;
    if (!ready || !m) return;
    const on = (id: string, props: string[], v: number) => props.forEach((k) => m.setPaintProperty(id, k as never, v as never));
    on("fill", ["fill-opacity"], mode === "counties" ? 1 : 0);
    on("bubbles", ["circle-opacity", "circle-stroke-opacity"], mode === "circles" ? 0.62 : 0);
    on("heat", ["heatmap-opacity"], mode === "heat" ? 0.9 : 0);
    for (const l of ["group", "leaf"]) on(l, ["circle-opacity", "circle-stroke-opacity"], mode === "clusters" ? 1 : 0);
    on("group-count", ["text-opacity"], mode === "clusters" ? 1 : 0);
    m.setPaintProperty("names", "text-opacity", mode === "clusters" ? ["step", ["zoom"], 0, 8, 1] : 1);
  }, [ready, mode]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const rows = (zones ?? []).filter((z) => z.n > 0 && (!limit?.length || limit.includes(z.fips)));
    const data = points(rows, (z) => [z.lon, z.lat], (z) => ({ id: z.id, fips: z.fips, n: z.n, w: z.n / heatRef }));
    m.getSource<GeoJSONSource>("zones")?.setData(data);
    m.getSource<GeoJSONSource>("heat")?.setData(data);
  }, [ready, zones, limit, heatRef]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    for (const [id, fips] of [["selected", selected], ["compare", compare]] as const) for (const l of [`${id}-halo`, id]) m.setFilter(l, ["==", ["get", "fips"], fips ?? ""]);
  }, [ready, selected, compare]);
  const before = useRef(selected);
  useEffect(() => { // follow a new choice, unless the page keeps the camera in its address
    if (ready && selected && selected !== before.current && !bare && !live.current.onCamera) { const m = map.current, f = geo.features.find((x) => x.properties.fips === selected); if (m && f) { const b = boundsOf(f), z = m.cameraForBounds(b, { padding: 110 }); if (z) m.easeTo({ center: z.center, zoom: Math.min(z.zoom ?? 8, 9), duration: calm.current ? 0 : 600 }); } }
    before.current = selected;
  }, [ready, selected, geo, bare]);

  useEffect(() => { // overlays
    const m = map.current;
    if (!ready || !m) return;
    const set = (s: string, d: FeatureCollection) => m.getSource<GeoJSONSource>(s)?.setData(d);
    const o = overlays ?? {};
    set("org", points(o.organizations ?? [], (r) => [r.lon, r.lat], (r) => ({ id: r.site_id })));
    set("fac", points(o.facilities ?? [], (r) => [r.lon, r.lat], (r) => ({ id: r.id })));
    set("hist", points(o.history ?? [], (r) => [r.lon, r.lat], (r) => ({ id: r.exhibit_id, name: r.name })));
    set("route", { type: "FeatureCollection", features: (o.routes ?? []).map((r) => ({ type: "Feature", properties: { id: r.id }, geometry: { type: "LineString", coordinates: r.stops.map((s) => [s.lon, s.lat]) } })) });
    set("stop", points((o.routes ?? []).flatMap((r) => r.stops.map((s) => ({ ...s, id: r.id }))), (s) => [s.lon, s.lat], (s) => ({ id: s.id })));
  }, [ready, overlays]);

  const flows = overlays?.jobs;
  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    const top = Math.max(1, ...(flows ?? []).map((f) => f.jobs));
    const lines = (flows ?? []).filter((f) => f.origin !== f.dest).flatMap((f) => { const a = centers.get(f.origin), b = centers.get(f.dest); return a && b ? [{ path: arc(a, b), w: 1 + 5 * Math.sqrt(f.jobs / top) }] : []; });
    m.getSource<GeoJSONSource>("job")?.setData({ type: "FeatureCollection", features: lines.map((l): Feature<LineString> => ({ type: "Feature", properties: { w: l.w }, geometry: { type: "LineString", coordinates: l.path } })) });
    m.getSource<GeoJSONSource>("job-end")?.setData(points(lines, (l) => l.path[23]!, (l) => { const a = l.path[22]!, b = l.path[24]!; return { turn: (-Math.atan2((b[1] - a[1]) / Math.cos((a[1] * Math.PI) / 180), b[0] - a[0]) * 180) / Math.PI }; }));
    const dots = m.getSource<GeoJSONSource>("job-dot")!;
    dots.setData(empty);
    if (!lines.length || reduced || still) return;
    // Three passes from origin to destination, then the static arrows remain.
    const t0 = performance.now(), pass = 1800;
    const frame = (t: number) => {
      const k = (t - t0) / pass;
      if (k >= 3 || document.hidden) return dots.setData(empty);
      dots.setData(points(lines, (l) => l.path[Math.min(32, Math.floor((k % 1) * 33))]!, () => ({})));
      raf.current = requestAnimationFrame(frame);
    };
    raf.current = requestAnimationFrame(frame);
    return () => cancelAnimationFrame(raf.current);
  }, [ready, flows, reduced, still, centers, round]);

  useEffect(() => {
    const m = map.current;
    if (!ready || !m) return;
    // Every number stays above the county names. A name moves a little down or up to clear one, and is left out where there is no room.
    m.moveLayer("names", mode === "clusters" ? "group-count" : "route-halo");
    for (const id of order ?? []) for (const l of GROUP[id]) m.moveLayer(l);
    m.setLayoutProperty("names", "text-variable-anchor", order?.length || mode === "clusters" ? ["center", "top", "bottom"] : ["center"]);
    for (const [id, ls] of Object.entries(GROUP)) for (const l of ls) for (const k of OPACITY[m.getLayer(l)?.type ?? ""] ?? []) m.setPaintProperty(l, k as never, (opacity?.[id as OverlayId] ?? 1) as never);
  }, [ready, mode, order, opacity]);

  if (failed) {
    const lost = mode === "heat" ? "the heat map" : mode === "clusters" ? "clusters" : null;
    return <div className="map-fallback"><p className="hint">{lost ? `This device can’t draw ${lost}, so this simple map shows the county figures instead.` : "This device can’t show the accelerated map, so this is the simple map. The table lists every place."}</p><SvgMap geo={geo} values={values} breaks={breaks} selected={selected} compare={compare} limit={limit} onSelect={p.onSelect} label={label} circles={(lost ? p.instead : mode) === "circles" ? circleMax : undefined} /></div>;
  }
  return (
    <div className="map" data-ready={ready} data-mode={mode}>
      <div ref={box} className="map-box" />
      {!bare && <div className="map-tools" role="group" aria-label="Map view" onClick={() => p.onHand?.()}>
        <Btn icon="plus" hideLabel onClick={() => map.current?.zoomIn({ duration: reduced ? 0 : 250 })}>Zoom in</Btn>
        <Btn icon="minus" hideLabel onClick={() => map.current?.zoomOut({ duration: reduced ? 0 : 250 })}>Zoom out</Btn>
        <Btn icon="fit" hideLabel onClick={() => bounds(NY)}>Fit New York</Btn>
        <button type="button" className="btn line square" title="New York City close-up" onClick={() => bounds(NYC)}>NYC</button>
        <Btn icon="place" hideLabel disabled={!selected} onClick={() => selected && zoomTo(selected)}>Zoom to selection</Btn>
      </div>}
    </div>
  );
}

/** Show one circle parting into its smaller groups while the camera moves in. */
function split(m: GL, from: Pt, kids: Feature<Point>[], next: (f: FrameRequestCallback) => void) {
  const src = m.getSource<GeoJSONSource>("split")!, t0 = performance.now();
  const frame = (t: number) => {
    const k = Math.min(1, (t - t0) / 420), e = 1 - (1 - k) ** 3;
    if (k >= 1) return src.setData(empty);
    src.setData(points(kids, (c) => { const [x = 0, y = 0] = c.geometry.coordinates; return [from[0] + (x - from[0]) * e, from[1] + (y - from[1]) * e]; }, (c) => ({ r: c.properties?.point_count ? 13 : 7 })));
    next(frame);
  };
  next(frame);
}
