import { test as base, expect, type BrowserContextOptions, type Page } from "@playwright/test";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { createServer, type AddressInfo } from "node:net";
import { join, resolve } from "node:path";

const ROOT = resolve(import.meta.dirname, "../..");
const PYTHON = process.env.PYTHON ?? "python";
export interface Server { url: string; key: string; state: Exclude<BrowserContextOptions["storageState"], string | undefined> }

const freePort = () => new Promise<number>((done) => { const s = createServer(); s.listen(0, "127.0.0.1", () => { const { port } = s.address() as AddressInfo; s.close(() => done(port)); }); });

/** A throwaway key per worker. The real demo key is never read by a test. */
export const test = base.extend<{ anon: Page; page: Page }, { server: Server }>({
  server: [async ({ playwright }, use) => {
    const folder = mkdtempSync(join(tmpdir(), "atlas-e2e-")), key = `e2e-${randomBytes(9).toString("hex")}`, port = await freePort(), url = `https://127.0.0.1:${port}`;
    const ready = process.env.ATLAS_TEST_DATA;
    if (ready) for (const f of ["atlas.sqlite", "seed.sqlite"]) copyFileSync(join(ready, f), join(folder, f));
    if (existsSync(join(ready ?? "", "manifest.json"))) copyFileSync(join(ready!, "manifest.json"), join(folder, "manifest.json"));
    const env = { ...process.env, ATLAS_DATA: folder, ATLAS_PORT: String(port), ATLAS_ORIGIN: "", AAARI_DEMO_KEY: key };
    if (!ready) spawnSync(PYTHON, ["-m", "atlas", "setup", "--size", "small", "--data-only"], { cwd: ROOT, env });
    const child = spawn(PYTHON, ["-m", "atlas", "serve"], { cwd: ROOT, env, stdio: "ignore" });
    const api = await playwright.request.newContext({ baseURL: url, ignoreHTTPSErrors: true, extraHTTPHeaders: { Origin: url, "X-Demo-Request": "1" } });
    await expect.poll(() => api.get("/").then((r) => r.status(), () => 0), { timeout: 30_000 }).toBe(401);
    expect((await api.post("/api/session", { headers: { "X-API-Key": key } })).ok()).toBe(true);
    await use({ url, key, state: await api.storageState() });
    await api.dispose();
    const gone = new Promise((r) => child.once("exit", r));
    child.kill();
    await gone;
    rmSync(folder, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }, { scope: "worker", timeout: 60_000 }],
  baseURL: async ({ server }, use) => { await use(server.url); },
  /** Not signed in. */
  anon: async ({ browser, server }, use) => { const c = await browser.newContext({ baseURL: server.url, ignoreHTTPSErrors: true }); await use(await c.newPage()); await c.close(); },
  /** Signed in on fresh data. Any console error, failed request or outside address fails the test. */
  page: async ({ browser, server, viewport, hasTouch, reducedMotion }, use) => {
    const c = await browser.newContext({ baseURL: server.url, ignoreHTTPSErrors: true, storageState: server.state, viewport, hasTouch, reducedMotion, permissions: ["clipboard-read", "clipboard-write"] }), bad: string[] = [];
    const reset = await c.request.post("/api/staff/reset", { data: { confirm: true }, headers: { Origin: server.url, "X-Demo-Request": "1" } });
    expect(reset.ok()).toBe(true);
    c.on("console", (m) => { if (m.type() === "error") bad.push(m.text()); });
    c.on("weberror", (e) => bad.push(e.error().message));
    c.on("request", (r) => { if (!r.url().startsWith(server.url) && !/^(blob|data):/.test(r.url())) bad.push(`outside request: ${r.url()}`); });
    c.on("response", (r) => { if (r.status() >= 400) bad.push(`${r.status()} ${new URL(r.url()).pathname}`); });
    const p = await c.newPage();
    await use(p);
    await c.close();
    expect(bad).toEqual([]);
  },
});
export { expect };
export const write = (url: string) => ({ Origin: url, "X-Demo-Request": "1" });
/** Publishes the sample update, or these rows, without the page. It names the preview, as an up-to-date window does. */
export async function publish(p: Page, url: string, rows?: string) {
  const post = async (step: string, data: unknown, type = "application/json") => {
    const r = await p.context().request.post(`/api/staff/import/${step}`, { data, headers: { ...write(url), "Content-Type": type } });
    expect(r.ok(), step).toBe(true);
    return ((await r.json()) as { batch: { preview: string } }).batch;
  };
  const { preview } = await (rows === undefined ? post("sample", {}) : post("upload", rows, "text/csv"));
  if (rows === undefined) await post("reviewed", { preview, reviewed: true });
  await post("publish", { preview, confirm: true });
}
export const question = (p: Page) => new URL(p.url()).searchParams.get("q");
export const settled = async (p: Page) => { await expect(p.locator(".results[aria-busy=false]")).toBeVisible(); await expect(p.locator(".headline .big")).toBeVisible(); };
/** Presses Tab until the control has focus, so a test fails when the keyboard can’t reach it. */
export async function tabTo(p: Page, target: ReturnType<Page["locator"]>, back = false) {
  await target.waitFor();
  for (let i = 0; i < 260; i++) {
    if (await target.evaluate((e) => e === document.activeElement)) return;
    await p.keyboard.press(back ? "Shift+Tab" : "Tab");
  }
  throw new Error("The keyboard can’t reach this control");
}
