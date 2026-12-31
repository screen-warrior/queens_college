export type Op = "eq" | "in" | "between" | "lt" | "lte" | "gt" | "gte" | "known" | "missing";
export type Code = string | number;
export interface Leaf { field: string; op: Op; value?: Code | Code[] | null }
export interface Group { all: Rule[]; any: Rule[]; none: Rule[] }
export type Rule = Leaf | Group;
export type Unit = "people" | "households";
export type Measure = "distribution" | "rate" | "count" | "median";
export type View = "split" | "map" | "bars" | "trend" | "table";
export type OverlayId = "organizations" | "facilities" | "routes" | "jobs" | "history";
export interface Spec {
  v: 1; dataset: "expanded"; year: number; unit: Unit; counties: string[]; base: Group; match: Group;
  row: string | null; col: string | null; measure: Measure; metric: string | null; member: "any" | "all" | "reference";
  order: "value" | "label"; view: View; layers: OverlayId[];
}
export interface Field {
  key: string; label: string; unit: "person" | "household" | "area"; group: string; kind: "category" | "flag" | "number" | "multi";
  help: string; codes: { code: Code; label: string }[]; coverage: string; lo: number; hi: number; step: number;
  fmt: "int" | "usd" | "pct" | "year" | "decimal"; ops: Op[]; groupable: boolean; metric: boolean; sensitive: boolean;
  phrase: string; home: string; lower: boolean; stage: number; acs: string; source: string;
}
export interface Release { release_no: number; revision: number; archive_revision: number }
export interface Cell {
  g0?: Code; g1?: Code; l0?: string; l1?: string; scope: number; base: number; base_unknown: number; known: number; missing: number;
  inapplicable: number; matched: number | null; profiles: number | null; known_profiles?: number | null; denominator: number | null;
  value: number | null; sparse: boolean; suppressed?: boolean;
}
export interface Told { title: string; where: string; year: number; formula: string; denominator: string; sentence: string; unit: Unit }
export interface Answer { spec: Spec; rows: Cell[]; rowTotals: Cell[]; colTotals: Cell[]; total: Cell; text: Told; release: Release; sparseBelow: number }
export interface MapAnswer { counties: Cell[]; total: Cell; text: Told; zones: [string, number][]; release: Release }
export interface Trend { points: { year: number; total: Cell; rows: Cell[] }[]; measure: Measure; apart: boolean; note: string }
export interface Saved { id: number; name: string; spec: Spec; release: number; saved_at: string; note: string | null; preset: boolean; problem: string | null }
export interface Point { year: number; total: number; aapi: number; share: number }
export interface County { fips: string; name: string; alias: string; region: string; series: Point[] }
export interface Atlas { counties: County[]; state: Point[]; release: Release }
export interface Zone { id: string; fips: string; lon: number; lat: number; n: number }
export interface Site { site_id: string; org_id: string; name: string; label: string; fips: string; lon: number; lat: number; step_free: string; checked_on: string | null; status: string; services: string; unknown_languages: number }
export interface Facility { id: string; kind: string; name: string; fips: string; county: string; lon: number; lat: number; program: string; language: string; step_free: string; period: string }
export interface Route { id: string; name: string; mode: string; period: string; stops: { name: string; fips: string; lon: number; lat: number }[] }
export interface Flow { origin: string; origin_name: string; dest: string; dest_name: string; jobs: number }
export interface HistoryPlace { place_id: string; name: string; fips: string; lon: number; lat: number; exhibit_id: string; title: string; items: number; first: number; last: number }
export interface Bit { t: string; hit: boolean }
export interface Hit { id: string; kind: string; title: string; county: string | null; fips: string | null; titleParts: Bit[]; parts: Bit[] }
export interface Card { id: string; title: string; description: string; kind: string; format: "image" | "text"; year: number; place: string; county: string; fips: string; exhibit_id: string; exhibit_title: string; alt: string | null; excerpt: string | null; parts?: Bit[] | null; text?: string | null; position?: number }
export interface Item {
  id: string; title: string; kind: string; format: "image" | "text"; year: number; excerpt: string | null; alt: string | null; description: string; creator: string;
  place: string; county: string; fips: string; exhibit: { id: string; title: string; position: number }; subjects: { id: string; label: string }[];
  dc: Record<string, string | string[]>; previous: { id: string; title: string } | null; next: { id: string; title: string } | null; label: string;
}
export interface ExhibitCard { id: string; title: string; title_other: string | null; introduction: string; theme: string; featured: number; place: string; county: string; fips: string; region: string; cover: string; alt: string; items: number }
