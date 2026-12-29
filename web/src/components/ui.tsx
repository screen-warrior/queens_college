import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type ReactNode } from "react";
import { create } from "zustand";
import { download } from "../lib/api";
import { message } from "../lib/data";
import type { Bit } from "../lib/types";

const PATHS = {
  search: "M10.5 17a6.5 6.5 0 1 1 0-13 6.5 6.5 0 0 1 0 13ZM15.4 15.4 21 21", close: "M5 5l14 14M19 5 5 19", plus: "M12 5v14M5 12h14", minus: "M5 12h14", down: "m6 9 6 6 6-6", up: "m6 15 6-6 6 6",
  left: "m15 5-7 7 7 7", right: "m9 5 7 7-7 7", play: "M8 5v14l11-7Z", pause: "M8 5v14M16 5v14", replay: "M4 12a8 8 0 1 0 3-6.2M4 4v4.5h4.5", menu: "M4 7h16M4 12h16M4 17h16", undo: "M9 7 4 12l5 5M4 12h10a6 6 0 0 1 0 12", redo: "m15 7 5 5-5 5M20 12H10a6 6 0 0 0 0 12",
  swap: "M7 4 3 8l4 4M3 8h14M17 12l4 4-4 4M21 16H7", layers: "m12 3 9 5-9 5-9-5ZM3 13l9 5 9-5", download: "M12 4v11M7 11l5 5 5-5M5 20h14", link: "M9.5 14.5l5-5M8 11l-2 2a3.5 3.5 0 0 0 5 5l2-2M16 13l2-2a3.5 3.5 0 0 0-5-5l-2 2", save: "M6 4h12v16l-6-4-6 4Z", copy: "M8 8h12v12H8ZM4 16V4h12",
  print: "M7 9V3h10v6M7 17H4V9h16v8h-3M7 14h10v7H7Z", trash: "M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13", check: "m5 12 5 5 9-11", alert: "M12 4 2.5 20h19ZM12 10v5M12 17.5v.5", info: "M12 21a9 9 0 1 1 0-18 9 9 0 0 1 0 18ZM12 11v5M12 7.7v.5", fit: "M4 9V4h5M15 4h5v5M20 15v5h-5M9 20H4v-5", grip: "M9 6v.1M9 12v.1M9 18v.1M15 6v.1M15 12v.1M15 18v.1",
  place: "M12 21s7-6.5 7-11.5a7 7 0 0 0-14 0C5 14.5 12 21 12 21ZM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z", person: "M12 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4 3.5-6.5 8-6.5s8 2.5 8 6.5", home: "M4 11 12 4l8 7v9H4ZM10 20v-6h4v6", hash: "M9 4 7 20M17 4l-2 16M4 9h16M3.5 15h16", list: "M8 6h12M8 12h12M8 18h12M4 6v.1M4 12v.1M4 18v.1", flag: "M6 21V4h12l-3 4 3 4H6",
  dots: "M6 12v.1M12 12v.1M18 12v.1", out: "M14 4h6v16h-6M4 12h11M11 8l4 4-4 4",
} as const;
export type IconName = keyof typeof PATHS;
export const Icon = ({ name, size = 18 }: { name: IconName; size?: number }) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={name === "grip" || name === "dots" ? 3 : 2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={PATHS[name]} /></svg>
);

type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { icon?: IconName; kind?: "solid" | "line" | "quiet" | "red"; hideLabel?: boolean };
export function Btn({ icon, kind = "line", hideLabel, className = "", children, type = "button", ...p }: BtnProps) {
  return (
    <button type={type} className={`btn ${kind} ${hideLabel ? "square" : ""} ${className}`} title={hideLabel && typeof children === "string" ? children : undefined} {...p}>
      {icon && <Icon name={icon} />}<span className={hideLabel ? "sr" : undefined}>{children}</span>
    </button>
  );
}

/** One polite status line for the whole site. */
export const useToast = create<{ text: string; id: number; bad: boolean }>(() => ({ text: "", id: 0, bad: false }));
export const say = (text: string, bad = false) => useToast.setState((s) => ({ text, bad, id: s.id + 1 }));
export function Toast() {
  const { text, id, bad } = useToast();
  const [on, setOn] = useState(false);
  useEffect(() => {
    if (!id) return;
    setOn(true);
    const t = setTimeout(() => setOn(false), bad ? 8000 : 4500);
    return () => clearTimeout(t);
  }, [id, bad]);
  return <div className={`toast ${on ? "on" : ""}`} role="status">{on && <><Icon name={bad ? "alert" : "check"} />{text}</>}</div>;
}

export function DownloadBtn({ url, children, kind }: { url: string; children: ReactNode; kind?: BtnProps["kind"] }) {
  const [busy, setBusy] = useState(false);
  return <Btn icon="download" kind={kind} disabled={busy} onClick={() => { setBusy(true); download(url).then(() => say("Download ready. It stays on this device after you sign out."), (e) => say(message(e), true)).finally(() => setBusy(false)); }}>{children}</Btn>;
}
export async function copyText(text: string, done: string) {
  try { await navigator.clipboard.writeText(text); say(done); }
  catch { prompt("Copy this text:", text); }
}

/** A native modal dialog: the browser handles focus, Escape and the backdrop. */
export function Dialog({ title, onClose, children, wide, className = "" }: { title: string; onClose: () => void; children: ReactNode; wide?: boolean; className?: string }) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const d = ref.current;
    const back = document.activeElement;
    if (d && !d.open) d.showModal();
    return () => { d?.close(); if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true }); };
  }, []);
  return (
    <dialog ref={ref} aria-labelledby={id} className={`${wide ? "wide" : ""} ${className}`} onCancel={(e) => { e.preventDefault(); onClose(); }} onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="dialog-in">
        <header><h2 id={id}>{title}</h2><Btn icon="close" kind="quiet" hideLabel onClick={onClose}>Close</Btn></header>
        {children}
      </div>
    </dialog>
  );
}
export function Confirm({ title, children, action, onYes, onNo, busy }: { title: string; children: ReactNode; action: string; onYes: () => void; onNo: () => void; busy?: boolean }) {
  return <Dialog title={title} onClose={onNo}>{children}<div className="row end"><Btn onClick={onNo}>Cancel</Btn><Btn kind="solid" disabled={busy} onClick={onYes}>{action}</Btn></div></Dialog>;
}

export interface Choice { label: string; onPick: () => void; why?: string | null; current?: boolean }
/** A button that opens a list of actions. Unavailable actions stay readable and say why. */
export function Menu({ label, icon, kind = "quiet", hideLabel, choices, className = "" }: { label: string; icon?: IconName; kind?: BtnProps["kind"]; hideLabel?: boolean; choices: (Choice | string)[]; className?: string }) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const list = useRef<HTMLDivElement>(null);
  const items = () => [...(list.current?.querySelectorAll<HTMLElement>("[role=menuitem]") ?? [])];
  useEffect(() => {
    if (!open) return;
    items()[0]?.focus();
    const r = list.current?.getBoundingClientRect();
    if (list.current && r) {
      if (r.right > innerWidth - 8) list.current.classList.add("to-left");
      if (r.bottom > innerHeight - 8 && r.top > r.height + 60) list.current.classList.add("to-top");
    }
    const away = (e: PointerEvent) => { if (!box.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", away);
    return () => document.removeEventListener("pointerdown", away);
  }, [open]);
  const shut = () => { setOpen(false); box.current?.querySelector<HTMLElement>("button")?.focus(); };
  return (
    <div className={`menu ${className}`} ref={box} onKeyDown={(e) => {
      if (!open) return;
      const all = items(), i = all.indexOf(document.activeElement as HTMLElement);
      const to = { ArrowDown: i + 1, ArrowUp: i - 1, Home: 0, End: all.length - 1 }[e.key];
      if (to !== undefined) { e.preventDefault(); all[(to + all.length) % all.length]?.focus(); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); shut(); }
      if (e.key === "Tab") setOpen(false);
    }}>
      <Btn icon={icon} kind={kind} hideLabel={hideLabel} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)}>{label}</Btn>
      {open && (
        <div role="menu" aria-label={label} ref={list} className="menu-list">
          {choices.map((c, i) => typeof c === "string" ? <p key={i} role="presentation">{c}</p> : (
            <button key={i} role="menuitem" tabIndex={-1} aria-disabled={!!c.why} onClick={() => { if (!c.why) { shut(); c.onPick(); } }}>
              <span>{c.label}{c.current && <Icon name="check" size={15} />}</span>{c.why && <small>{c.why}</small>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

export function Segmented<T extends string>({ label, value, options, onPick, showLabel }: { label: string; value: T | null; options: { id: T; label: string; why?: string | null }[]; onPick: (v: T) => void; showLabel?: boolean }) {
  return (
    <div className="seg-wrap">{showLabel && <span className="cap" aria-hidden="true">{label}</span>}
      <div className="seg" role="group" aria-label={label}>
        {options.map((o) => <button key={o.id} type="button" aria-pressed={value === o.id} disabled={!!o.why} title={o.why ?? undefined} onClick={() => onPick(o.id)}>{o.label}</button>)}
      </div>
    </div>
  );
}
export function Select<T extends string | number>({ label, value, options, onPick, hide }: { label: string; value: T; options: { code: T; label: string }[]; onPick: (v: T) => void; hide?: boolean }) {
  return <label className="field"><span className={hide ? "sr" : "cap"}>{label}</span><select value={value} onChange={(e) => { const o = options[e.target.selectedIndex]; if (o) onPick(o.code); }}>{options.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}</select></label>;
}
export const Check = ({ label, on, set, hint }: { label: ReactNode; on: boolean; set: (v: boolean) => void; hint?: string }) => (
  <label className="check"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /><span>{label}{hint && <small>{hint}</small>}</span></label>
);

/** Loading, error and retry, written once. */
export function Await({ q, children, what = "this page" }: { q: { isPending: boolean; error: unknown; refetch: () => unknown; data?: unknown }; children: ReactNode; what?: string }) {
  if (q.data !== undefined) return children;
  if (q.error) return <div className="notice bad" role="alert"><Icon name="alert" /><div><p>{message(q.error)}</p><Btn onClick={() => void q.refetch()}>Try again</Btn></div></div>;
  return <div className="loading" role="status">Loading {what}…</div>;
}
export const Marked = ({ bits }: { bits: Bit[] }) => bits.map((b, i) => (b.hit ? <mark key={i}>{b.t}</mark> : <span key={i}>{b.t}</span>));
export const Pager = ({ page, size, total, go }: { page: number; size: number; total: number; go: (p: number) => void }) => total <= size ? null : (
  <nav className="pager" aria-label="Pages"><Btn icon="left" disabled={page <= 1} onClick={() => go(page - 1)}>Previous</Btn><span>Page {page} of {Math.ceil(total / size)}</span><Btn disabled={page * size >= total} onClick={() => go(page + 1)}>Next<Icon name="right" /></Btn></nav>
);
export const SyntheticTag = ({ children = "Fictional demonstration item" }: { children?: ReactNode }) => <span className="tag"><Icon name="info" size={14} />{children}</span>;
