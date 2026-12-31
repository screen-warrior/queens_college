/** Every request goes through here: same origin, no caching, no secrets, and a relock on any 401. */

export class ApiError extends Error {
  constructor(message: string, readonly status: number) { super(message); }
}

type Listener = () => void;
let onLocked: Listener = () => location.reload();
let onOutage: Listener = () => undefined;
export function watchAccess(locked: Listener, outage: Listener) { onLocked = locked; onOutage = outage; }

interface Options { method?: string; body?: unknown; raw?: File; signal?: AbortSignal; passive?: boolean }

async function send(url: string, o: Options = {}): Promise<Response> {
  const headers: Record<string, string> = {};
  const method = o.method ?? (o.body !== undefined || o.raw ? "POST" : "GET");
  if (method !== "GET") headers["X-Demo-Request"] = "1";
  if (o.passive) headers["X-Passive"] = "1";
  if (o.body !== undefined) headers["Content-Type"] = "application/json";
  if (o.raw) {
    headers["Content-Type"] = "text/csv";
    // Half of a character pair is allowed in a Windows file name, but can’t be encoded.
    headers["X-File-Name"] = encodeURIComponent(o.raw.name.replace(/\p{Cs}/gu, ""));
  }
  let r: Response;
  try {
    r = await fetch(url, { method, headers, signal: o.signal, body: o.raw ?? (o.body === undefined ? undefined : JSON.stringify(o.body)), credentials: "same-origin", cache: "no-store", redirect: "error" });
  } catch (e) {
    if (e instanceof DOMException && e.name === "AbortError") throw e;
    onOutage();
    throw new ApiError("The demo could not be reached. Check that it is running, then try again.", 0);
  }
  if (r.status === 401) {
    onLocked();
    throw new ApiError("Your session has ended. Sign in again.", 401);
  }
  if (!r.ok) {
    const text = await r.json().then((j: { error?: string }) => j.error, () => undefined);
    throw new ApiError(text ?? "Something went wrong. Try again.", r.status);
  }
  return r;
}

export async function api<T>(url: string, o?: Options): Promise<T> {
  return (await send(url, o)).json() as Promise<T>;
}

export function saveBlob(blob: Blob, name: string) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(blob);
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(a.href), 10_000);
}

/** Downloads use fetch, so an expired session relocks the page instead of saving an error as a file. */
export async function download(url: string) {
  const r = await send(url);
  const name = /filename="([^"]+)"/.exec(r.headers.get("Content-Disposition") ?? "")?.[1] ?? "download";
  saveBlob(await r.blob(), name);
}

/** Check the session without extending it. "gone" means the server said no; "offline" means nobody answered. */
export async function checkSession(): Promise<{ state: "open"; ms: number } | { state: "gone" | "offline" }> {
  try {
    const r = await fetch("/api/session", { credentials: "same-origin", cache: "no-store", redirect: "error", headers: { "X-Passive": "1" } });
    if (r.ok) return { state: "open", ms: ((await r.json()) as { remainingMs: number }).remainingMs };
    return { state: r.status === 401 ? "gone" : "offline" };
  } catch {
    return { state: "offline" };
  }
}
