import { DndContext, DragOverlay, MeasuringStrategy, MouseSensor, TouchSensor, pointerWithin, rectIntersection, useDraggable, useDroppable, useSensor, useSensors, type DragStartEvent } from "@dnd-kit/core";
import { useMemo, useState, type ReactNode } from "react";
import { useMotion } from "../lib/motion";
import { BUCKETS, NAMES, YEARS, add, at, chip, isEmpty, isLeaf, move, removeAt, replaceAt, starter, swap, unitProblems, whyNot, type Bucket, type Dict, type Path, type Shelf, type Target } from "../lib/spec";
import type { Field, Group, Rule, Spec, Unit } from "../lib/types";
import { RuleEditor, ScopeEditor, type Draft } from "./RuleEditor";
import { Btn, Confirm, Dialog, Icon, Menu, Segmented, Select, say, type Choice, type IconName } from "./ui";

type Carried = { kind: "field"; field: Field } | { kind: "rule"; path: Path; rule: Rule; field: Field | null } | { kind: "axis"; axis: "row" | "col"; field: Field };
export interface Editing { draft: Draft; path?: Path }
interface Props { spec: Spec; dict: Dict; commit: (s: Spec, said?: string) => void; children: ReactNode }

const ORDER = ["Geography", "Demographics", "Language", "Education", "Employment", "Money", "Households", "Services"];
const ICONS: Record<Field["kind"], IconName> = { number: "hash", category: "list", flag: "check", multi: "person" };

/** One set of actions behind dragging, menus, taps and keys, so every route gives the same question. */
export function useBuilder(spec: Spec, dict: Dict, commit: Props["commit"]) {
  const [editing, setEditing] = useState<Editing | null>(null), [scoping, setScoping] = useState(false);
  const [recent, setRecent] = useState<string[]>([]);
  const place = (f: Field, to: Target, bucket: Bucket = "all") => {
    const why = whyNot(f, to, spec);
    if (why) return say(why, true);
    setRecent((r) => [f.key, ...r.filter((x) => x !== f.key)].slice(0, 5));
    if (to === "row" || to === "col") return commit({ ...spec, [to]: f.key }, `${f.label} is on ${NAMES[to]}.`);
    if (to === "metric") return commit({ ...spec, measure: "median", metric: f.key }, `Showing the median of ${f.label.toLowerCase()}.`);
    if (f.key === "county") return setScoping(true);
    setEditing({ draft: { rule: starter(f), shelf: to, bucket, isNew: true } });
  };
  const edit = (path: Path) => { const r = at(spec, path); if (r && isLeaf(r)) setEditing({ path, draft: { rule: r, shelf: path[0], bucket: path[1] as Bucket, nested: path.length > 3, isNew: false } }); };
  const apply = (d: Draft) => {
    const e = editing;
    setEditing(null);
    if (!e?.path) return commit(add(spec, d.shelf, d.rule, d.bucket), `Added to ${NAMES[d.shelf]}.`);
    const same = e.path[0] === d.shelf && (d.nested || e.path[1] === d.bucket);
    commit(same ? replaceAt(spec, e.path, d.rule) : removeAt(add(spec, d.shelf, d.rule, d.bucket), e.path), "Rule updated.");
  };
  const relocate = (path: Path, shelf: Shelf, bucket: Bucket) => { if (path[0] !== shelf || path[1] !== bucket || path.length > 3) commit(move(spec, path, shelf, bucket), `Moved to ${NAMES[shelf]}${bucket === "all" ? "" : `, ${BUCKETS[bucket].toLowerCase()}`}.`); };
  const dialogs = <>
    {editing && <RuleEditor draft={editing.draft} spec={spec} dict={dict} onApply={apply} onClose={() => setEditing(null)} onRemove={editing.path && (() => { const p = editing.path!; setEditing(null); commit(removeAt(spec, p), "Rule removed."); })} />}
    {scoping && <ScopeEditor spec={spec} dict={dict} onClose={() => setScoping(false)} onApply={(counties) => { setScoping(false); commit({ ...spec, counties }, "Area updated."); }} />}
  </>;
  return { place, edit, relocate, recent, dialogs, openScope: () => setScoping(true) };
}
export type Actions = ReturnType<typeof useBuilder>;

const addChoices = (f: Field, spec: Spec, a: Actions): (Choice | string)[] => [
  "Add to…",
  { label: NAMES.base, onPick: () => a.place(f, "base") }, { label: NAMES.match, onPick: () => a.place(f, "match") },
  ...(f.key === "county" ? [] : [{ label: "Count those who, excluding", onPick: () => a.place(f, "match", "none") }]),
  { label: NAMES.row, onPick: () => a.place(f, "row"), why: whyNot(f, "row", spec) }, { label: NAMES.col, onPick: () => a.place(f, "col"), why: whyNot(f, "col", spec) },
  { label: "Measure, as a median", onPick: () => a.place(f, "metric"), why: whyNot(f, "metric", spec) },
];

/** Hosts dragging for the field list and the shelves. `onLift` runs as a drag starts, so the shelves can come into view. */
export function DragStage({ spec, dict, commit, actions: a, onLift, children }: Props & { actions: Actions; onLift: () => void }) {
  const [held, setHeld] = useState<Carried | null>(null), [over, setOver] = useState<string | null>(null);
  const reduced = useMotion((s) => s.reduced);
  const sensors = useSensors(useSensor(MouseSensor, { activationConstraint: { distance: 6 } }), useSensor(TouchSensor, { activationConstraint: { delay: 220, tolerance: 8 } }));
  const target = over?.split(":")[0] as Target | undefined, bucket = (over?.split(":")[1] ?? "all") as Bucket;
  const why = held?.field && target ? whyNot(held.field, target, held.kind === "axis" ? { ...spec, [held.axis]: null } : spec) : null;
  const end = () => {
    const h = held, t = target;
    setHeld(null); setOver(null);
    if (!h || !t) return;
    if (why) return say(why, true);
    if (h.kind === "field") return a.place(h.field, t, bucket);
    if (h.kind === "axis") {
      if ((t === "row" || t === "col") && t !== h.axis) commit(spec[t] ? swap(spec) : { ...spec, [h.axis]: null, [t]: h.field.key }, "Moved.");
      else if (t === "base" || t === "match") a.place(h.field, t, bucket);
      return;
    }
    if (t === "base" || t === "match") a.relocate(h.path, t, bucket);
    else if (h.field) a.place(h.field, t);
  };
  return (
    <DndContext sensors={sensors} collisionDetection={(x) => { const p = pointerWithin(x); return p.length ? p : rectIntersection(x); }} measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
      onDragStart={(e: DragStartEvent) => { setHeld(e.active.data.current as Carried); onLift(); }} onDragOver={(e) => setOver(e.over ? String(e.over.id) : null)} onDragEnd={end} onDragCancel={() => { setHeld(null); setOver(null); }}
      accessibility={{ announcements: { onDragStart: () => "Picked up.", onDragOver: () => undefined, onDragEnd: () => undefined, onDragCancel: () => "Cancelled." } }}>
      <div className={`stage-dnd ${held ? "dragging" : ""}`} data-held={held?.field?.key}>{children}</div>
      <DragOverlay dropAnimation={reduced ? null : { duration: 220, easing: "cubic-bezier(.2,.8,.2,1)" }}>{held && <div className={`ghost ${why ? "no" : ""}`}><b>{held.kind === "rule" && isLeaf(held.rule) ? `${chip(held.rule, dict).name}: ${chip(held.rule, dict).value}` : held.field?.label}</b>{target && <small>{why ?? `${NAMES[target]}${bucket === "all" ? "" : `: ${BUCKETS[bucket]}`}`}</small>}</div>}</DragOverlay>
    </DndContext>
  );
}

export function FieldList({ spec, dict, actions: a }: { spec: Spec; dict: Dict; actions: Actions }) {
  const [find, setFind] = useState("");
  const fields = useMemo(() => [...dict.values()], [dict]), text = find.trim().toLowerCase();
  const hits = text ? fields.filter((f) => `${f.label} ${f.help} ${f.group}`.toLowerCase().includes(text)).sort((x, y) => Number(y.label.toLowerCase().includes(text)) - Number(x.label.toLowerCase().includes(text))) : null;
  const row = (f: Field, where: string) => <FieldRow key={where + f.key} f={f} where={where} spec={spec} a={a} />;
  const recent = a.recent.map((k) => dict.get(k)).filter((f): f is Field => !!f);
  return (
    <div className="fields">
      <label className="field"><span className="cap">Find a field</span><input type="search" value={find} onChange={(e) => setFind(e.target.value)} placeholder="Age, rent, language" /></label>
      {hits ? <><p className="hint" role="status">{hits.length ? `${hits.length} found` : "No field matches. Try a shorter word."}</p><ul>{hits.map((f) => row(f, "s"))}</ul></> : <>
        {recent.length > 0 && <details open><summary>Recent</summary><ul>{recent.map((f) => row(f, "r"))}</ul></details>}
        {ORDER.map((g, i) => <details key={g} open={i < 2}><summary>{g}</summary><ul>{fields.filter((f) => f.group === g).map((f) => row(f, "g"))}</ul></details>)}
      </>}
    </div>
  );
}
function FieldRow({ f, where, spec, a }: { f: Field; where: string; spec: Spec; a: Actions }) {
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `${where}:${f.key}`, data: { kind: "field", field: f } satisfies Carried });
  const [open, setOpen] = useState(false);
  return (
    <li className={isDragging ? "lifted" : ""} data-field={f.key}>
      <div className="field-row"><button type="button" ref={setNodeRef} {...listeners} className="grab" aria-expanded={open} onClick={() => setOpen(!open)}><Icon name={ICONS[f.kind]} size={15} /><span>{f.label}</span></button>
        <Menu label={`Add ${f.label} to…`} icon="plus" hideLabel choices={addChoices(f, spec, a)} /></div>
      {open && <div className="field-help"><p>{f.help}</p><dl><dt>Counts</dt><dd>{f.unit === "person" ? "People" : f.unit === "household" ? "Households, once each" : "Places"}</dd><dt>Covers</dt><dd>{f.coverage}</dd><dt>Left out</dt><dd>{f.ops.includes("missing") ? "Unknown answers, shown separately" : "Nobody"}</dd><dt>Source</dt><dd>Synthetic generator</dd></dl></div>}
    </li>
  );
}

function RuleChip({ rule, path, spec, dict, a, commit }: { rule: Rule; path: Path; spec: Spec; dict: Dict; a: Actions; commit: Props["commit"] }) {
  const f = isLeaf(rule) ? (dict.get(rule.field) ?? null) : null;
  const { setNodeRef, listeners, isDragging } = useDraggable({ id: `rule:${path.join(".")}`, data: { kind: "rule", path, rule, field: f } satisfies Carried });
  const inner = path.length > 3, here = `${path[0]}:${path[1]}`;
  const moves: (Choice | string)[] = [
    "Move to…",
    ...(["base", "match"] as Shelf[]).flatMap((s) => (Object.keys(BUCKETS) as Bucket[]).map((b): Choice => ({ label: `${NAMES[s]}${b === "all" ? "" : `: ${BUCKETS[b]}`}`, current: !inner && here === `${s}:${b}`, onPick: () => a.relocate(path, s, b) }))),
    ...(spec.unit === "households" && isLeaf(rule) && f?.unit === "person" && path[1] === "all" && !inner ? [{ label: "Check on a separate member", onPick: () => commit(replaceAt(spec, path, { all: [rule], any: [], none: [] }), "This rule can now be met by a different member.") }] : []),
    "Change",
    ...(isLeaf(rule) ? [{ label: "Edit…", onPick: () => a.edit(path) }] : []),
    { label: "Remove", onPick: () => commit(removeAt(spec, path), "Rule removed.") },
  ];
  if (!isLeaf(rule)) return (
    <div className="chip nest" ref={setNodeRef}><span {...listeners} className="nest-name">{spec.unit === "households" ? "Another member" : "Together"}</span><RuleList g={rule} path={path} {...{ spec, dict, a, commit }} /><Menu label="Move or remove this group" icon="dots" hideLabel choices={moves} /></div>
  );
  const c = chip(rule, dict);
  return (
    <div className={`chip ${isDragging ? "lifted" : ""}`} data-chip={rule.field}>
      <button type="button" ref={setNodeRef} {...listeners} className="chip-main" aria-label={`${c.name} ${c.value}, edit`} onClick={() => a.edit(path)}><Icon name="grip" size={13} /><span>{c.name}</span> <b>{c.value}</b></button>
      <Menu label={`Move or remove ${c.name}`} icon="dots" hideLabel choices={moves} />
    </div>
  );
}
function RuleList({ g, path, ...p }: { g: Group; path: Path; spec: Spec; dict: Dict; a: Actions; commit: Props["commit"] }) {
  return <>{(["all", "any", "none"] as Bucket[]).map((b) => g[b].length > 0 && <span key={b} className={`bucket-in ${b}`}>{b !== "all" && <em>{b === "any" ? "either" : "not"}</em>}{g[b].map((r, i) => <RuleChip key={i} rule={r} path={[...path, b, i] as Path} {...p} />)}</span>)}</>;
}

function Zone({ id, children, className = "", spec }: { id: string; children: ReactNode; className?: string; spec: Spec }) {
  const { setNodeRef, isOver, active } = useDroppable({ id });
  const held = active?.data.current as Carried | undefined, to = id.split(":")[0] as Target;
  const no = held?.field ? !!whyNot(held.field, to, held.kind === "axis" ? { ...spec, [held.axis]: null } : spec) : false;
  return <div ref={setNodeRef} data-zone={id} className={`zone ${className} ${active ? (no ? "bad" : "ok") : ""} ${isOver ? "over" : ""}`}>{children}</div>;
}
function ConditionShelf({ shelf, spec, dict, a, commit, fields }: { shelf: Shelf; spec: Spec; dict: Dict; a: Actions; commit: Props["commit"]; fields: Field[] }) {
  const g = spec[shelf], shared = { spec, dict, a, commit };
  const [picking, setPicking] = useState(false);
  return (
    <div className="shelf" role="group" aria-label={NAMES[shelf]}>
      <span className="shelf-name">{NAMES[shelf]}</span>
      <Zone id={`${shelf}:all`} className="grow" spec={spec}>
        {g.all.map((r, i) => <RuleChip key={i} rule={r} path={[shelf, "all", i]} {...shared} />)}
        {isEmpty(g) && <span className="empty">{shelf === "base" ? `Everyone. Drop a field to start with fewer ${spec.unit}.` : "Drop a field, or use Add."}</span>}
        <Btn icon="plus" kind="quiet" aria-label={`Add to ${NAMES[shelf]}`} onClick={() => setPicking(true)}>Add</Btn>
      </Zone>
      {(["any", "none"] as Bucket[]).map((b) => <Zone key={b} id={`${shelf}:${b}`} className={`side ${g[b].length ? "" : "vacant"}`} spec={spec}><em>{BUCKETS[b]}</em>{g[b].map((r, i) => <RuleChip key={i} rule={r} path={[shelf, b, i]} {...shared} />)}</Zone>)}
      {picking && <Picker title={`Add to ${NAMES[shelf]}`} fields={fields} why={() => null} onClose={() => setPicking(false)} onPick={(f) => { setPicking(false); a.place(f, shelf); }} />}
    </div>
  );
}
function Picker({ title, fields, why, onPick, onClose }: { title: string; fields: Field[]; why: (f: Field) => string | null; onPick: (f: Field) => void; onClose: () => void }) {
  const [find, setFind] = useState(""), t = find.toLowerCase();
  return (
    <Dialog title={title} onClose={onClose}>
      <label className="field"><span className="cap">Find a field</span><input type="search" value={find} onChange={(e) => setFind(e.target.value)} /></label>
      <ul className="picker">{ORDER.map((g) => { const list = fields.filter((f) => f.group === g && f.label.toLowerCase().includes(t)); return list.length > 0 && <li key={g}><h3>{g}</h3><ul>{list.map((f) => { const w = why(f); return <li key={f.key}><button type="button" aria-disabled={!!w} onClick={() => !w && onPick(f)}><Icon name={ICONS[f.kind]} size={15} /><span>{f.label}{w && <small>{w}</small>}</span></button></li>; })}</ul></li>; })}</ul>
    </Dialog>
  );
}

function Axis({ axis, spec, dict, a, commit, fields }: { axis: "row" | "col"; spec: Spec; dict: Dict; a: Actions; commit: Props["commit"]; fields: Field[] }) {
  const f = dict.get(spec[axis] ?? "") ?? null;
  const { setNodeRef, listeners } = useDraggable({ id: `axis:${axis}`, disabled: !f, data: { kind: "axis", axis, field: f } });
  const [picking, setPicking] = useState(false), other = axis === "row" ? "col" : "row";
  return (
    <div className="shelf" role="group" aria-label={NAMES[axis]}><span className="shelf-name">{NAMES[axis]}</span>
      <Zone id={axis} className="grow" spec={spec}>
        {f ? <div className="chip" data-chip={f.key}><button type="button" ref={setNodeRef} {...listeners} className="chip-main" aria-label={`Change ${NAMES[axis]}: ${f.label}`} onClick={() => setPicking(true)}><Icon name="grip" size={13} /><b>{f.key === "age" ? "Single year of age" : f.label}</b></button>
          <Menu label={`Move or remove ${f.label}`} icon="dots" hideLabel choices={["Move to…", { label: NAMES[other], onPick: () => commit(swap(spec), "Rows and columns swapped.") }, { label: `${NAMES.base}, as a condition`, onPick: () => a.place(f, "base") }, "Change", { label: "Remove", onPick: () => commit({ ...spec, [axis]: null }, `${NAMES[axis]} cleared.`) }]} /></div>
          : <Btn icon="plus" kind="quiet" aria-label={`Add to ${NAMES[axis]}`} onClick={() => setPicking(true)}>Add</Btn>}
      </Zone>
      {picking && <Picker title={`Add to ${NAMES[axis]}`} fields={fields.filter((x) => x.groupable)} why={(x) => whyNot(x, axis, spec)} onClose={() => setPicking(false)} onPick={(x) => { setPicking(false); a.place(x, axis); }} />}
    </div>
  );
}

const MEASURES = [{ code: "distribution", label: "Distribution" }, { code: "rate", label: "Within-group rate" }, { code: "count", label: "Weighted count" }, { code: "median", label: "Weighted median" }] as const;
export function Shelves({ spec, dict, actions: a, commit }: { spec: Spec; dict: Dict; actions: Actions; commit: Props["commit"] }) {
  const fields = useMemo(() => [...dict.values()], [dict]);
  const [unit, setUnit] = useState<{ reasons: string[]; fixed: Spec } | null>(null);
  const change = (u: Unit) => { if (u === spec.unit) return; const p = unitProblems(spec, u, dict); if (p.reasons.length) setUnit(p); else commit(p.fixed, `Counting ${u}.`); };
  const personal = spec.unit === "households" && [...spec.base.all, ...spec.base.any, ...spec.match.all, ...spec.match.any].some((r) => !isLeaf(r) || dict.get(r.field)?.unit === "person");
  const metrics = fields.filter((f) => f.metric && (spec.unit === "people" || f.unit === "household"));
  const shared = { spec, dict, a, commit, fields };
  return (
    <div className="shelves">
      <div className="shelf"><span className="shelf-name">Count</span><Segmented label="Count" value={spec.unit} options={[{ id: "people", label: "People" }, { id: "households", label: "Households" }]} onPick={change} />
        <Select label="Year" value={spec.year} options={YEARS.map((y) => ({ code: y, label: String(y) }))} onPick={(year) => commit({ ...spec, year }, `Snapshot ${year}.`)} />
        <div className="field"><span className="cap">Area</span><Btn onClick={a.openScope}>{!spec.counties.length ? "New York State" : spec.counties.length < 3 ? spec.counties.map((c) => dict.get("county")?.codes.find((x) => x.code === c)?.label).join(", ") : `${spec.counties.length} counties`}</Btn></div>
        {personal && <Select label="A household qualifies when" value={spec.member} options={[{ code: "any", label: "Any member fits" }, { code: "all", label: "All applicable members fit" }, { code: "reference", label: "The reference member fits" }]} onPick={(member) => commit({ ...spec, member })} />}
      </div>
      <ConditionShelf shelf="base" {...shared} /><ConditionShelf shelf="match" {...shared} />
      <div className="axes"><Axis axis="row" {...shared} /><Btn icon="swap" hideLabel kind="quiet" disabled={!spec.row && !spec.col} onClick={() => commit(swap(spec), "Rows and columns swapped.")}>Swap rows and columns</Btn><Axis axis="col" {...shared} />
        <div className="shelf" role="group" aria-label="Measure"><span className="shelf-name">Measure</span><Zone id="metric" className="grow" spec={spec}>
          <Select hide label="Measure" value={spec.measure} options={[...MEASURES]} onPick={(measure) => commit({ ...spec, measure, metric: measure === "median" ? (spec.metric ?? (spec.unit === "people" ? "earnings" : "household_income")) : null }, `Measure: ${MEASURES.find((m) => m.code === measure)?.label}.`)} />
          {spec.measure === "median" && <Select hide label="Median of" value={spec.metric ?? ""} options={metrics.map((f) => ({ code: f.key, label: f.label }))} onPick={(metric) => commit({ ...spec, metric })} />}
        </Zone></div>
      </div>
      {unit && <Confirm title="Count households instead?" action="Count households" onNo={() => setUnit(null)} onYes={() => { commit(unit.fixed, "Counting households."); setUnit(null); }}><ul>{unit.reasons.map((r) => <li key={r}>{r}</li>)}</ul><p>Rules about people stay. A household counts once when a member fits.</p></Confirm>}
    </div>
  );
}
