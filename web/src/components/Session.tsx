import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { api, checkSession, watchAccess } from "../lib/api";
import { client } from "../lib/data";

const channel = "BroadcastChannel" in window ? new BroadcastChannel("atlas-access") : null;
let leaving = false;

/** Drop everything on screen and in memory, then let the server decide what this address shows. */
function relock(to?: string) {
  if (leaving) return;
  leaving = true;
  document.getElementById("root")?.replaceChildren();
  client.clear();
  if (to) location.replace(to); else location.reload();
}

/** Ends the session only when the server confirms it. Other tabs are told to check again, with no details. */
export async function signOut() {
  await api("/api/session", { method: "DELETE" });
  channel?.postMessage("check");
  relock("/");
}

let recheck: () => void = () => undefined, unloaded = false;
/** A page file didn’t load. When the session has ended, the guard opens the key page. While nobody answers it says so, and then loads this address again. This returns only when the file itself is at fault. */
export async function fileFailed() {
  if ((await checkSession()).state === "open") return;
  unloaded = true;
  recheck();
  await new Promise(() => undefined);
}

export function SessionGuard({ children }: { children: ReactNode }) {
  const [state, setState] = useState<"open" | "checking" | "offline">("open");
  const lastFocus = useRef<HTMLElement | null>(null);
  const expiry = useRef<ReturnType<typeof setTimeout>>(undefined);

  const again = useRef<() => void>(() => undefined);

  const check = useCallback(async () => {
    const r = await checkSession();
    if (r.state === "gone") return relock();
    if (r.state === "open" && unloaded) return location.reload();
    setState(r.state);
    if (r.state === "open") {
      clearTimeout(expiry.current);
      expiry.current = setTimeout(() => again.current(), Math.min(r.ms + 500, 2 ** 31 - 1));
      requestAnimationFrame(() => { if (document.activeElement === document.body) lastFocus.current?.focus({ preventScroll: true }); });
    }
  }, []);
  const veil = useCallback(() => {
    if (document.activeElement instanceof HTMLElement && document.activeElement !== document.body) lastFocus.current = document.activeElement;
    setState((s) => (s === "offline" ? s : "checking"));
    void check();
  }, [check]);

  useEffect(() => {
    recheck = again.current = () => void check();
    watchAccess(() => relock(), () => void check());
    const visible = () => { if (!document.hidden) veil(); };
    const shown = (e: PageTransitionEvent) => { if (e.persisted) veil(); };
    const told = () => void check();
    document.addEventListener("visibilitychange", visible);
    addEventListener("pageshow", shown);
    addEventListener("online", told);
    channel?.addEventListener("message", told);
    void check();
    return () => {
      document.removeEventListener("visibilitychange", visible);
      removeEventListener("pageshow", shown);
      removeEventListener("online", told);
      channel?.removeEventListener("message", told);
      clearTimeout(expiry.current);
    };
  }, [check, veil]);

  useEffect(() => {
    let last = Date.now();
    const used = (e: Event) => {
      if (!e.isTrusted || Date.now() - last < 60_000) return;
      last = Date.now();
      void api("/api/activity", { method: "POST" }).then(() => check(), () => undefined);
    };
    const kinds = ["pointerdown", "keydown", "wheel", "touchmove"] as const;
    for (const k of kinds) addEventListener(k, used, { passive: true });
    return () => { for (const k of kinds) removeEventListener(k, used); };
  }, [check]);

  return (
    <>
      <div style={{ visibility: state === "open" ? "visible" : "hidden" }} inert={state !== "open"}>{children}</div>
      {state === "offline" && (
        <div className="offline" role="alert">
          <h1>The demo can’t be reached</h1>
          <p>The page is locked until your session can be checked. Your work on this page is kept.</p>
          <button className="btn solid" onClick={() => void check()}>Try again</button>
        </div>
      )}
    </>
  );
}
