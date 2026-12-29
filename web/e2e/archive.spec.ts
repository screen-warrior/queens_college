import { expect, test } from "./base";

test("search finds the transcript, and the palette works by keyboard", async ({ page: p }) => {
  await p.goto("/archive");
  await p.getByLabel("Search the archive").fill("measuring glass");
  await expect(p.locator('a[href="/archive/DEMO-002"]')).toBeVisible();
  await p.getByLabel("Search the archive").fill("zzzz");
  await expect(p.locator(".none")).toBeVisible();
  await p.goto("/");
  await p.getByRole("button", { name: "Search" }).click();
  await p.getByRole("combobox", { name: /Search counties/ }).fill("Jackson Hei");
  await expect(p.locator("#hits [role=option]").first()).toBeVisible();
  await p.keyboard.press("ArrowDown"); await p.keyboard.press("ArrowUp"); await p.keyboard.press("Enter");
  await expect(p).not.toHaveURL(/\/$/);
});

test("connections lead from the handbill to Kings and back again", async ({ page: p }) => {
  await p.goto("/connections/item:DEMO-003");
  await expect(p.getByRole("heading", { name: "Market day handbill", level: 1 })).toBeVisible();
  await p.locator(".near").getByRole("link", { name: "Community events" }).click();
  await expect(p.getByRole("heading", { name: "Community events", level: 1 })).toBeVisible();
  // The drawing and the list hold the same records.
  await expect.poll(async () => (await p.locator(".orbit .node:not(.hub)").allInnerTexts()).map((x) => x.trim()).sort()).toEqual((await p.locator(".near li a").allInnerTexts()).sort());
  let link = p.locator('.near a[href^="/connections/item:DEMO-011"]');
  for (let i = 0; i < 12 && !(await link.count()); i++) { await p.getByRole("button", { name: "Next" }).click(); await expect(p.locator(".connect[aria-busy=false]")).toBeVisible(); await p.waitForTimeout(150); link = p.locator('.near a[href^="/connections/item:DEMO-011"]'); }
  await link.click();
  await expect(p.getByText("County: Kings.")).toBeVisible();
  await p.goBack();
  await expect(p.getByRole("heading", { name: "Community events", level: 1 })).toBeVisible();
  await p.goForward();
  await p.getByRole("link", { name: "View on map" }).click();
  await expect(p.getByRole("heading", { name: "Kings County", exact: true })).toBeVisible();
});

test("the Jackson Heights exhibit opens its objects and returns to Queens", async ({ page: p }) => {
  await p.goto("/exhibits/EX01");
  await expect(p.locator("img").first()).toBeVisible();
  expect(await p.locator("img").evaluateAll((all) => all.every((i) => (i as HTMLImageElement).naturalWidth > 0 || (i as HTMLImageElement).loading === "lazy"))).toBe(true);
  await p.getByRole("link", { name: /Market day handbill/ }).first().click();
  await expect(p.getByRole("heading", { name: "Market day handbill", level: 1 })).toBeVisible();
  await p.getByRole("link", { name: "Queens County on the map" }).click();
  await expect(p.getByRole("heading", { name: "Queens County", exact: true })).toBeVisible();
});
