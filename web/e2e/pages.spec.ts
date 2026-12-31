import AxeBuilder from "@axe-core/playwright";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, settled, test, write } from "./base";

for (const [width, height] of [[1280, 720], [1366, 768], [1440, 780]] as const)
  test(`the whole first view fits a window of ${width} by ${height}`, async ({ page: p }) => {
    await p.setViewportSize({ width, height });
    await p.goto("/");
    for (const part of [".hero h1", ".hero-map .svgmap", ".hero-read > p", ".hero-read select", ".hero-read .legend"]) await expect(p.locator(part).first(), part).toBeInViewport({ ratio: 0.99 });
  });

test("the small menu can be entered with Tab and closes on Escape, an outside tap or a choice", async ({ page: p }) => {
  await p.setViewportSize({ width: 390, height: 844 });
  await p.goto("/report");
  const menu = p.getByRole("button", { name: "Menu", exact: true }), links = p.getByRole("navigation", { name: "Main" });
  await menu.click();
  await p.keyboard.press("Tab");
  await expect(links.getByRole("link", { name: "Explore" })).toBeFocused();
  await p.keyboard.press("Escape");
  await expect(links).toBeHidden();
  await expect(menu).toBeFocused();
  await menu.click();
  await p.mouse.click(200, 780);
  await expect(links).toBeHidden();
  // The page that is already open, then another one.
  for (const name of ["Statewide report", "Archive"]) {
    await menu.click();
    await links.getByRole("link", { name }).click();
    await expect(links).toBeHidden();
  }
  await expect(p).toHaveURL(/archive/);
});

test("a link to a report section stops below the header once, and new figures don’t move the page", async ({ page: p, server }) => {
  /** The space between the header and the section's heading. */
  const lands = (id: string) => expect(async () => {
    const gap = await p.evaluate((i) => document.querySelector(`#${i} h2`)!.getBoundingClientRect().top - document.querySelector(".top")!.getBoundingClientRect().bottom, id);
    expect(gap).toBeGreaterThanOrEqual(0);
    expect(gap).toBeLessThan(40);
  }).toPass({ timeout: 8_000 });
  for (const width of [390, 1920, 1440, 1280]) {
    await p.setViewportSize({ width, height: 800 });
    await p.goto("about:blank");
    await p.goto("/report?start=2018#change");
    await lands("change");
  }
  await p.getByRole("navigation", { name: "Contents" }).getByRole("link", { name: "State trend" }).click();
  await lands("trend");
  expect(new URL(p.url()).search).toBe("?start=2018");
  await p.evaluate(() => scrollTo(0, 0));
  for (const step of ["sample", "reviewed", "publish"]) expect((await p.context().request.post(`/api/staff/import/${step}`, { data: { confirm: true }, headers: write(server.url) })).ok()).toBe(true);
  await p.evaluate(() => document.dispatchEvent(new Event("visibilitychange", { bubbles: true }))); // as when a person returns to this window
  await expect(p.locator("#summary")).toContainText("2,068,978");
  expect(await p.evaluate(() => scrollY)).toBe(0);
});

test("the black bar on Analyze sticks right below the header", async ({ page: p }) => {
  for (const width of [1440, 1000]) {
    await p.setViewportSize({ width, height: 900 });
    await p.goto("/analyze");
    await settled(p);
    await p.mouse.wheel(0, 900);
    await expect.poll(() => p.evaluate(() => Math.abs(document.querySelector(".pin")!.getBoundingClientRect().top - document.querySelector(".top")!.getBoundingClientRect().bottom))).toBeLessThan(1);
  }
});

test("the report fits a 320 pixel screen with its tables open", async ({ page: p }) => {
  await p.setViewportSize({ width: 320, height: 800 });
  await p.goto("/report");
  await p.getByText("All 62 counties as a table").click();
  await expect(p.getByRole("region", { name: "County table" })).toBeVisible();
  expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
});

test("the report says when a count started at zero", async ({ page: p, server }) => {
  const rows = readFileSync(join(import.meta.dirname, "../../fixtures/published-v1.csv"), "utf8").replace(/^(36081,Queens,2020,\d+),\d+/m, "$1,0"), send = p.context().request;
  expect((await send.post("/api/staff/import/upload", { data: rows, headers: { ...write(server.url), "Content-Type": "text/csv" } })).ok()).toBe(true);
  expect((await send.post("/api/staff/import/publish", { data: { confirm: true }, headers: write(server.url) })).ok()).toBe(true);
  await p.goto("/report");
  await expect(p.locator("#spotlight")).toContainText("so it rose by 25.0 percentage points. The count rose from zero to 600,000.");
});

test("a printed report is labelled on every sheet and takes three", async ({ page: p }) => {
  await p.goto("/report");
  await expect(p.locator("#method")).toBeVisible();
  for (const format of ["Letter", "A4"]) expect((await p.pdf({ format, preferCSSPageSize: true })).toString("latin1").match(/\/Type\s*\/Page\b/g), format).toHaveLength(3);
  // The browser repeats this margin text on every sheet. The line at the top is for one that can’t.
  const margin = await p.evaluate(() => [...document.styleSheets].flatMap((s) => [...s.cssRules]).filter((r) => r instanceof CSSMediaRule && r.conditionText === "print").map((r) => r.cssText).join(" "));
  expect(margin).toMatch(/@page[^}]*@bottom-center \{[^}]*Synthetic data\. Every observation, person and result is fictional\./);
  await p.emulateMedia({ media: "print" });
  await expect(p.getByText("Independent demo · Synthetic data")).toBeVisible();
  await expect(p.getByText("Black bars")).toBeHidden();
});

test("Methods names possible future sources and says what a PUMA is", async ({ page: p }) => {
  await p.goto("/methods");
  await expect(p.getByText("called PUMAs. A large county has several, and small counties share one.")).toBeVisible();
  const field = p.locator(".def").filter({ has: p.locator("b", { hasText: /^Birthplace$/ }) });
  await field.locator("summary").click();
  await expect(field).toContainText("Possible future sourcePOBP");
});

const PAGES = ["/", "/explore", "/explore?layer=theme&county=36081", "/analyze", "/analyze/saved", "/report", "/archive", "/archive/DEMO-002", "/exhibits", "/exhibits/EX04", "/search?q=queens", "/connections/item:DEMO-003", "/directory", "/directory/ORG-252", "/methods", "/staff/review", "/staff/census", "/staff/inspect", "/staff/archive", "/staff/requests", "/staff/milestones"];

test("an organization page says in words what isn’t known yet", async ({ page: p }) => {
  await p.goto("/directory/ORG-252");
  await expect(p.getByRole("cell", { name: "Languages not confirmed yet" })).toBeVisible();
  await p.goto("/directory/ORG-130");
  await expect(p.getByText("Not checked yet.")).toBeVisible();
});

for (const [width, height] of [[390, 844], [768, 1024], [1440, 900]] as const)
  test.describe(`${width} wide`, () => {
    test.use({ viewport: { width, height } });
    for (const path of PAGES) test(`${path} has one h1, no sideways scroll and no automatic accessibility findings`, async ({ page: p }) => {
      await p.goto(path);
      await expect(p.locator("h1").first()).toBeAttached();
      await expect(p.locator(".loading")).toHaveCount(0);
      await p.waitForTimeout(500);
      expect(await p.locator("h1").count()).toBe(1);
      expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0);
      const found = await new AxeBuilder({ page: p }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa", "best-practice"]).analyze();
      expect(found.violations.map((v) => `${v.id}: ${v.nodes.slice(0, 4).map((n) => n.target.join(" ")).join(" | ")}`)).toEqual([]);
    });
  });
