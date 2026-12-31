import { useQuery } from "@tanstack/react-query";
import { useEffect, useRef, useState } from "react";
import { Link, NavLink, Outlet, ScrollRestoration, useLocation, useNavigate } from "react-router";
import { create } from "zustand";
import { get, message, useDebounced, useRelease } from "../lib/data";
import { plural } from "../lib/format";
import { useMotion } from "../lib/motion";
import type { Hit } from "../lib/types";
import { signOut } from "./Session";
import { Btn, Check, Icon, Marked, Toast, say, type IconName } from "./ui";

export const Mark = ({ size = 34 }: { size?: number }) => <svg className="mark" width={size} height={size} viewBox="0 0 36 36" fill="none" stroke="#E71939" strokeWidth="2.4" strokeLinejoin="round" aria-hidden="true"><path d="M2 6Q11 4 18 10Q25 4 34 6V29Q25 27 18 32Q11 27 2 29ZM18 10V32M6 12Q10 11 14 14M6 18Q10 17 14 20M22 14Q26 11 30 12M22 20Q26 17 30 18" /></svg>;
const LINKS = [["/explore", "Explore"], ["/analyze", "Analyze"], ["/report", "Statewide report"], ["/archive", "Archive"], ["/exhibits", "Exhibits"]] as const;
export const usePalette = create<{ open: boolean }>(() => ({ open: false }));

export const KINDS: Record<string, { name: string; icon: IconName }> = {
  county: { name: "County", icon: "place" }, place: { name: "Neighborhood", icon: "place" }, subject: { name: "Subject", icon: "hash" }, exhibit: { name: "Exhibit", icon: "layers" }, item: { name: "Archive item", icon: "list" },
  organization: { name: "Organization", icon: "home" }, service: { name: "Service", icon: "person" }, dataset: { name: "Dataset", icon: "info" }, report: { name: "Report", icon: "list" },
};
/** Where a record opens. Every kind has a real destination. */
export function openLink(id: string, fips?: string | null): string {
  const [kind = "", key = ""] = id.split(/:(.*)/);
  return { county: `/explore?county=${key}`, item: `/archive/${key}`, exhibit: `/exhibits/${key}`, organization: `/directory/${key}`, subject: `/archive?subject=${key}`, place: `/archive?place=${key}`, service: `/directory?service=${key}`, dataset: "/methods", report: "/report" }[kind] ?? (fips ? `/explore?county=${fips}` : `/connections/${id}`);
}

export function Shell() {
  const { pathname, hash } = useLocation();
  const [menu, setMenu] = useState(false);
  const open = usePalette((s) => s.open), main = useRef<HTMLElement>(null), was = useRef(pathname);
  const { chosen, system, reduced, choose } = useMotion();
  useRelease();
  useEffect(() => { setMenu(false); if (was.current === pathname) return; was.current = pathname; if (!hash) main.current?.focus({ preventScroll: true }); }, [pathname, hash]);
  // The small-screen menu closes on Escape, and when a tap or the keyboard moves on to something else.
  useEffect(() => {
    if (!menu) return;
    const away = (e: Event) => { if (!(e.target as Element).closest("#nav, .burger")) setMenu(false); };
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") { setMenu(false); document.querySelector<HTMLElement>(".burger")?.focus(); } };
    document.addEventListener("pointerdown", away); document.addEventListener("focusin", away); document.addEventListener("keydown", key);
    return () => { document.removeEventListener("pointerdown", away); document.removeEventListener("focusin", away); document.removeEventListener("keydown", key); };
  }, [menu]);
  useEffect(() => {
    const key = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); usePalette.setState({ open: true }); } };
    addEventListener("keydown", key);
    return () => removeEventListener("keydown", key);
  }, []);
  const leave = <Btn icon="out" kind="quiet" onClick={() => signOut().catch((e) => say(`Sign-out wasn’t confirmed. ${message(e)}`, true))}>Sign out</Btn>;
  return (
    <>
      <a className="skip" href="#main">Skip to content</a>
      <header className="top">
        <div className="top-in">
          <Link to="/" className="brand"><Mark /><span>New York AAPI<br />Atlas &amp; Archive</span></Link>
          <Btn icon={menu ? "close" : "menu"} kind="quiet" hideLabel className="burger" aria-expanded={menu} aria-controls="nav" onClick={() => setMenu(!menu)}>Menu</Btn>
          <nav aria-label="Main" className={menu ? "open" : ""} id="nav" onClick={(e) => { if (menu && (e.target as Element).closest("a")) { setMenu(false); main.current?.focus({ preventScroll: true }); } }}>
            {LINKS.map(([to, name]) => <NavLink key={to} to={to}>{name}</NavLink>)}
            <NavLink to="/staff" className="staff-link">Staff demo</NavLink>
            <div className="only-small">{leave}</div>
          </nav>
          <Btn icon="search" kind="solid" className="find" onClick={() => usePalette.setState({ open: true })}>Search</Btn>
          <div className="only-wide">{leave}</div>
        </div>
        <p className="disclose">Independent demo · Synthetic data</p>
      </header>
      <main id="main" ref={main} tabIndex={-1}><Outlet /></main>
      <footer className="foot">
        <div><Mark size={26} /><p><b>New York AAPI Atlas &amp; Archive</b><br />Every figure, person, organization and archive object here is fictional. Place names and boundaries are real.</p></div>
        <nav aria-label="More"><Link to="/methods">Methods and data dictionary</Link><Link to="/directory">Community directory</Link><Link to="/analyze/saved">Saved analyses</Link></nav>
        <div><Check label="Reduce motion" hint={system ? "Your system already asks for this." : undefined} on={chosen || (system && reduced)} set={choose} /><p className="hint">Independent demo. Not an official Queens College or CUNY site. Files you download stay on your device after you sign out.</p></div>
      </footer>
      {open && <Palette />}
      <Toast />
      <ScrollRestoration getKey={(l) => (l.pathname === "/archive" || l.pathname === "/search" ? l.pathname + l.search : l.key)} />
    </>
  );
}

function Palette() {
  const [text, setText] = useState(""), [at, setAt] = useState(0);
  const q = useDebounced(text.trim(), 140), nav = useNavigate(), ref = useRef<HTMLDialogElement>(null);
  // Two lines hold about 110 letters, or fewer on a phone. The service ends the text at a whole word before that.
  const room = Math.min(110, Math.round(innerWidth / 3.5) - 38);
  const r = useQuery({ ...get<{ total: number; results: Hit[] }>(`/api/search?size=8&width=${room}&q=${encodeURIComponent(q)}`), enabled: q.length > 0, placeholderData: (p) => p });
  const hits = q && text.trim() ? (r.data?.results ?? []) : [];
  const shut = () => usePalette.setState({ open: false });
  useEffect(() => {
    const d = ref.current, back = document.activeElement;
    if (d && !d.open) d.showModal();
    return () => { d?.close(); if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true }); };
  }, []);
  useEffect(() => setAt(0), [q]);
  const go = (to: string) => { shut(); void nav(to); };
  const all = `/search?q=${encodeURIComponent(text.trim())}`;
  return (
    <dialog ref={ref} className="palette" aria-label="Search the atlas" onCancel={(e) => { e.preventDefault(); shut(); }} onPointerDown={(e) => { if (e.target === e.currentTarget) shut(); }}>
      <div className="dialog-in">
        <form role="search" onSubmit={(e) => { e.preventDefault(); const h = hits[at]; if (h && r.data && !r.isPlaceholderData) go(openLink(h.id, h.fips)); else if (text.trim()) go(all); }}>
          <Icon name="search" size={22} />
          <input autoFocus role="combobox" aria-label="Search counties, places, archive items and services" aria-expanded={hits.length > 0} aria-controls="hits" aria-activedescendant={hits.length ? `hit-${at}` : undefined} autoComplete="off" spellCheck={false} maxLength={120} value={text} placeholder="Try measuring glass" onChange={(e) => setText(e.target.value)}
            onKeyDown={(e) => { const by = { ArrowDown: 1, ArrowUp: -1 }[e.key]; if (by && hits.length) { e.preventDefault(); setAt((at + by + hits.length) % hits.length); } }} />
          <Btn icon="close" kind="quiet" hideLabel onClick={shut}>Close search</Btn>
        </form>
        <ul role="listbox" id="hits" aria-label="Results">{hits.map((h, i) => (
          <li key={h.id} id={`hit-${i}`} role="option" aria-selected={i === at} onPointerEnter={() => setAt(i)} onClick={() => go(openLink(h.id, h.fips))}>
            <Icon name={KINDS[h.kind]?.icon ?? "list"} /><div><b><Marked bits={h.titleParts} /></b>{h.parts.length > 0 && <p><Marked bits={h.parts} /></p>}</div><small>{KINDS[h.kind]?.name}{h.county && h.kind !== "county" ? ` · ${h.county}` : ""}</small>
          </li>))}</ul>
        <p className="palette-foot" role="status">{r.error ? message(r.error) : !q ? "Search counties, neighborhoods, subjects, exhibits, items, organizations and services." : r.data ? (r.data.total ? <Link to={all} onClick={shut}>See {r.data.total === 1 ? "" : "all "}{plural(r.data.total, "result")}</Link> : `Nothing matches “${q}”. Try fewer letters or another word.`) : "Searching…"}</p>
      </div>
    </dialog>
  );
}
