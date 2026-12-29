import { QueryClient, keepPreviousData, useQuery } from "@tanstack/react-query";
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
/** Notice a publication or reset made in another tab, without extending the session. */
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
export const refreshAll = () => client.invalidateQueries();
export function useDebounced<T>(value: T, ms: number): T {
  const [v, set] = useState(value);
  useEffect(() => { const t = setTimeout(() => set(value), ms); return () => clearTimeout(t); }, [value, ms]);
  return v;
}
export function useTitle(title: string) {
  useEffect(() => { document.title = `${title} | New York AAPI Atlas & Archive`; }, [title]);
}
export const message = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong. Try again.");
