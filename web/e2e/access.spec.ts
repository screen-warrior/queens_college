import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { expect, test, write } from "./base";

test("a deep link stays locked until the right key, then opens the same page in every tab", async ({ anon, server, browser }) => {
  const asked: string[] = [];
  anon.on("request", (r) => asked.push(new URL(r.url()).pathname));
  expect((await anon.goto("/explore?county=36081&compare=36047"))?.status()).toBe(401);
  await expect(anon.getByRole("heading", { name: "Open the research demo" })).toBeVisible();
  expect(asked.filter((x) => x.startsWith("/assets") || x.startsWith("/api/atlas"))).toEqual([]);
  const box = anon.getByLabel("Demo API key");
  await expect(box).toHaveValue("");
  await box.fill(server.key.toUpperCase());
  await anon.getByRole("button", { name: "Open the atlas" }).click();
  await expect(anon.getByRole("alert")).toContainText("Access denied");
  await expect(box).toHaveValue("");
  await box.fill(server.key);
  await anon.getByRole("button", { name: "Open the atlas" }).click();
  await expect(anon.getByRole("heading", { name: "Queens County and Kings County" })).toBeVisible();
  expect(anon.url()).toContain("county=36081&compare=36047");
  expect(anon.url()).not.toContain(server.key);

  const second = await anon.context().newPage();
  await second.goto("/report");
  await expect(second.getByRole("heading", { name: "AAPI communities across New York" })).toBeVisible();
  const other = await browser.newContext({ baseURL: server.url, ignoreHTTPSErrors: true }), stranger = await other.newPage();
  expect((await stranger.goto("/report"))?.status()).toBe(401);
  await other.close();

  // Nothing readable by scripts holds the key or the session.
  const kept = await anon.evaluate(async () => JSON.stringify([{ ...localStorage }, { ...sessionStorage }, document.cookie, await indexedDB.databases(), await caches.keys(), (await navigator.serviceWorker.getRegistrations()).length]));
  expect(kept).not.toContain(server.key);
  const cookie = (await anon.context().cookies())[0]!;
  expect(cookie).toMatchObject({ httpOnly: true, secure: true, sameSite: "Strict" });
  expect(kept).not.toContain(cookie.value);

  // Signing out in one tab locks the other, and Back shows nothing.
  await anon.goto("/archive");
  await anon.getByRole("button", { name: "Sign out" }).click();
  await expect(anon.getByRole("heading", { name: "Open the research demo" })).toBeVisible();
  await expect(second.getByRole("heading", { name: "Open the research demo" })).toBeVisible();
  await anon.goBack();
  await expect(anon.getByRole("heading", { name: "Open the research demo" })).toBeVisible();
  await expect(anon.getByText("Localized history archive")).toHaveCount(0);
});

test("spaces around a pasted key don’t matter, and one inside it still does", async ({ anon, server }) => {
  await anon.goto("/methods");
  const box = anon.getByLabel("Demo API key"), enter = anon.getByRole("button", { name: "Open the atlas" });
  await box.fill(`${server.key.slice(0, 6)} ${server.key.slice(6)}`);
  await enter.click();
  await expect(anon.getByRole("alert")).toContainText("Access denied");
  await expect(box).toHaveValue("");
  await box.fill(`  ${server.key} `);
  await enter.click();
  await expect(anon.getByRole("heading", { name: "Methods and data dictionary" })).toBeVisible();
});

test("a page file that can’t load leads to the key page, the waiting page or a labelled error page", async ({ anon: p, server }) => {
  const report = p.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Statewide report" });
  const home = async () => { await p.context().request.post("/api/session", { headers: { ...write(server.url), "X-API-Key": server.key } }); await p.goto("/"); await expect(p.locator(".hero-read .legend")).toBeVisible(); };
  await home();
  await p.context().request.delete("/api/session", { headers: write(server.url) });
  await report.click();
  await expect(p.getByRole("heading", { name: "Open the research demo" })).toBeVisible();

  await home();
  await p.context().setOffline(true);
  await report.click();
  await expect(p.getByRole("heading", { name: "The demo can’t be reached" })).toBeVisible();
  await p.context().setOffline(false);
  await expect(p.getByRole("heading", { name: "AAPI communities across New York" })).toBeVisible();

  await home();
  await p.route(/assets\/Archive-.*\.js/, (r) => r.fulfill({ status: 404 }));
  await p.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Archive" }).click();
  await expect(p.getByRole("heading", { name: "This page stopped working" })).toBeVisible();
  await expect(p.getByText("Independent demo · Synthetic data")).toBeVisible();
});

test("the first page opens at its top after signing out further down, and when its address is typed again", async ({ anon: p, server }) => {
  const main = p.getByRole("navigation", { name: "Main" }), top = async () => { await expect(p.locator(".hero-read .legend")).toBeVisible(); return p.evaluate(() => Math.round(scrollY)); };
  const signIn = async () => { await p.getByLabel("Demo API key").fill(server.key); await p.getByRole("button", { name: "Open the atlas" }).click(); };
  await p.goto("/");
  await signIn();
  await main.getByRole("link", { name: "Statewide report" }).click();
  await p.getByRole("navigation", { name: "Contents" }).getByRole("link", { name: "County comparison" }).click();
  await expect.poll(() => p.evaluate(() => scrollY)).toBeGreaterThan(300);
  await main.getByRole("link", { name: "Staff demo" }).click();
  await p.getByRole("button", { name: "Sign out" }).click();
  await signIn();
  expect(await top()).toBe(0);

  await p.mouse.wheel(0, 700);
  await expect.poll(() => p.evaluate(() => scrollY)).toBeGreaterThan(300);
  await main.getByRole("link", { name: "Explore" }).click();
  await expect(p).toHaveURL(/explore/);
  await p.goto("/");
  expect(await top()).toBe(0);
});

test("the page hides itself when the server can’t confirm the session", async ({ anon, server }) => {
  await anon.context().request.post("/api/session", { headers: { ...write(server.url), "X-API-Key": server.key } });
  await anon.goto("/archive");
  await expect(anon.getByRole("heading", { name: "Localized history archive" })).toBeVisible();
  await anon.context().setOffline(true);
  await anon.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
  await expect(anon.getByRole("heading", { name: "The demo can’t be reached" })).toBeVisible();
  await expect(anon.getByRole("heading", { name: "Localized history archive" })).toBeHidden();
  await anon.context().setOffline(false);
  await expect(anon.getByRole("heading", { name: "Localized history archive" })).toBeVisible();
});

test("the built files hold no key, source map or outside address", () => {
  const folder = join(import.meta.dirname, "../dist"), files = readdirSync(folder, { recursive: true }).map(String);
  expect(files.filter((f) => f.endsWith(".map"))).toEqual([]);
  for (const f of files.filter((x) => /\.(m?js|css|html)$/.test(x))) {
    const text = readFileSync(join(folder, f), "utf8");
    expect(text.includes("AAARI_DEMO_KEY"), f).toBe(false);
    // Set the real key in the environment to check for it too. Only true or false is ever printed.
    if (process.env.AAARI_DEMO_KEY) expect(text.includes(process.env.AAARI_DEMO_KEY), f).toBe(false);
    if (!f.endsWith("js")) expect(text, f).not.toMatch(/https?:\/\/(?!www\.w3\.org)/);
  }
});
