import { create } from "zustand";

/** Motion is reduced when the system asks for it or the reader turns it on here. Only this choice is stored. */
const KEY = "atlas-reduce-motion";
const query = matchMedia("(prefers-reduced-motion: reduce)");
const read = () => { try { return localStorage.getItem(KEY) === "1"; } catch { return false; } };

interface Motion { system: boolean; chosen: boolean; reduced: boolean; choose: (on: boolean) => void }
export const useMotion = create<Motion>((set) => ({
  system: query.matches, chosen: read(), reduced: query.matches || read(),
  choose: (on) => {
    try { localStorage.setItem(KEY, on ? "1" : "0"); } catch { /* the setting lasts for this visit only */ }
    set((s) => ({ chosen: on, reduced: s.system || on }));
  },
}));
query.addEventListener("change", (e) => useMotion.setState((s) => ({ system: e.matches, reduced: e.matches || s.chosen })));
const mark = () => document.documentElement.toggleAttribute("data-still", useMotion.getState().reduced);
useMotion.subscribe(mark);
mark();
