import { QueryClient, focusManager, keepPreviousData, useQuery } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import { ApiError, api } from "./api";
import type { Atlas, Field, Release } from "./types";

export const client = new QueryClient({
  defaultOptions: { queries: { staleTime: Infinity, gcTime: 300_000, refetchOnWindowFocus: false, retry: (n, e) => n < 1 && !(e instanceof ApiError && e.status > 0 && e.status < 500) } },
});
export const get = <T,>(url: string) => ({ queryKey: [url], queryFn: ({ signal }: { signal: AbortSignal }) => api<T>(url, { signal }) });
/** Ask with a body. The key holds the whole question, so a stale reply can never fill the wrong view. */
export const ask = <T,>(url: string, body: unknown) => ({ queryKey: [url, body], queryFn: ({ signal }: { signal: AbortSignal }) => api<T>(url, { body, signal }) });

export const useAtlas = () => useQuery({ ...get<Atlas>("/api/atlas"), placeholderData: keepPreviousData });
export function useDictionary() {
  const q = useQuery(get<{ fields: Field[]; years: number[] }>("/api/dictionary"));
  const dict = useMemo(() => new Map((q.data?.fields ?? []).map((f) => [f.key, f])), [q.data]);
  return { ...q, dict };
}
// Two windows side by side both stay visible, so a click into one of them counts as a return, like a tab switch.
focusManager.setEventListener((back) => {
  const seen = () => back();
  addEventListener("visibilitychange", seen);
  addEventListener("focus", seen);
  return () => { removeEventListener("visibilitychange", seen); removeEventListener("focus", seen); };
});
// A change made here is mentioned to the other open windows, with no details. Each asks the service what is current.
const others = "BroadcastChannel" in window ? new BroadcastChannel("atlas-data") : null;
others?.addEventListener("message", () => void client.refetchQueries({ queryKey: ["release"] }));

/** Notice a publication or reset made in another tab or window, without extending the session. */
export function useRelease() {
  const q = useQuery({ queryKey: ["release"], queryFn: () => api<Release>("/api/health", { passive: true }), refetchOnWindowFocus: "always", staleTime: 0 });
  const stamp = q.data ? `${q.data.revision}.${q.data.archive_revision}` : null;
  const [seen, setSeen] = useState(stamp);
  useEffect(() => {
    if (!stamp || stamp === seen) return;
    if (seen) void client.invalidateQueries({ predicate: (x) => x.queryKey[0] !== "release" });
    setSeen(stamp);
  }, [stamp, seen]);
  return q.data;
}
export const refreshAll = () => { others?.postMessage("changed"); return client.invalidateQueries(); };
export function useDebounced<T>(value: T, ms: number): T {
  const [v, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
export function useTitle(title: string) {
  useEffect(() => { document.title = `${title} | New York AAPI Atlas & Archive`; }, [title]);
}
export const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");
