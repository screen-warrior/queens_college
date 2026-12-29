import type { Page } from "@playwright/test";
import { expect, test } from "./base";

const map = (p: Page) => p.locator(".stage-map .map[data-ready=true]").first();
const year = (p: Page) => new URL(p.url()).searchParams.get("year") ?? "2024";

test("a comparison link restores after reload, and the timeline steps, plays and pauses", async ({ page: p }) => {
  await p.goto("/explore?county=36081&compare=36047&year=2024");
  await expect(map(p)).toBeVisible();
  await expect(p.locator(".evidence")).toContainText("11.0 percentage points above Kings County");
  await p.reload();
  await expect(p.getByRole("heading", { name: "Queens County and Kings County" })).toBeVisible();
  await p.getByRole("button", { name: "Previous snapshot" }).click();
  await expect.poll(() => year(p)).toBe("2022");
  await p.getByRole("button", { name: "2020", exact: true }).first().click();
  await expect.poll(() => year(p)).toBe("2020");
  await p.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(() => year(p), { timeout: 4000 }).toBe("2022");
  await p.getByRole("button", { name: "Pause" }).click();
  await p.waitForTimeout(2400);
  expect(year(p)).toBe("2022");
});

test("the year divider moves by pointer and keyboard", async ({ page: p }) => {
  await p.goto("/explore?county=36081&then=2014");
  await expect(p.locator(".swipe .map[data-ready=true]")).toHaveCount(2);
  const range = p.getByLabel("Divider");
  await range.focus();
  await p.keyboard.press("ArrowRight");
  await expect(range).toHaveValue("51");
  const bar = (await p.locator(".swipe-bar").boundingBox())!;
  await p.mouse.move(bar.x + 22, bar.y + 200); await p.mouse.down(); await p.mouse.move(bar.x - 180, bar.y + 200, { steps: 5 }); await p.mouse.up();
  expect(Number(await range.inputValue())).toBeLessThan(40);
  await expect(p.getByRole("table", { name: "Share in 2014 and 2024" })).toContainText("Queens County");
});

test("without WebGL the drawn map answers clicks and keys the same way", async ({ page: p }) => {
  await p.goto("/explore?webgl=off");
  const queens = p.locator(".svgmap .live").filter({ has: p.locator("title", { hasText: "Queens" }) }).or(p.locator('.svgmap .live[aria-label*="Queens"]')).first();
  await queens.click();
  await expect(p.getByRole("heading", { name: "Queens County", exact: true })).toBeVisible();
  const clicked = await p.locator(".evidence").innerText();
  await p.goto("/explore?webgl=off");
  await p.getByRole("combobox", { name: "County", exact: true }).focus();
  await p.keyboard.type("Queens");
  await expect(p.getByRole("heading", { name: "Queens County", exact: true })).toBeVisible();
  await expect.poll(() => p.locator(".evidence").innerText()).toBe(clicked);
});

test("a cluster lists members that add up to its total, then splits on zoom", async ({ page: p }) => {
  await p.goto("/explore?layer=clusters");
  await expect(map(p)).toHaveAttribute("data-mode", "clusters");
  await p.waitForTimeout(1500);
  const box = (await map(p).boundingBox())!, card = p.getByRole("complementary", { name: "Selected group of areas" });
  // The New York City group sits near the state’s southern tip.
  for (const [dx, dy] of [[0, 0], [-12, -12], [12, 0], [0, 14], [-20, 6], [20, -14]] as const) { await p.mouse.click(box.x + box.width * 0.66 + dx, box.y + box.height * 0.892 + dy); if (await card.waitFor({ timeout: 1500 }).then(() => true, () => false)) break; }
  const count = Number((await card.getByRole("heading").innerText()).replace(/\D/g, "")), sum = Number((await card.locator("p b").first().innerText()).replace(/\D/g, ""));
  await card.getByText("List the areas").click();
  while (await card.getByRole("button", { name: "Show more" }).isVisible()) await card.getByRole("button", { name: "Show more" }).click();
  const members = (await card.locator(".mini b").allInnerTexts()).map((x) => Number(x.replace(/\D/g, "")));
  expect(members).toHaveLength(count);
  expect(members.reduce((a, b) => a + b, 0)).toBe(sum);
  await expect.poll(() => Number(new URL(p.url()).searchParams.get("at")?.split(",")[2] ?? 0)).toBeGreaterThan(6);
});

test("layer switching leaves one highlight and keeps the camera", async ({ page: p }) => {
  await p.goto("/explore?county=36081");
  await expect(map(p)).toBeVisible();
  await p.getByRole("button", { name: "NYC" }).click();
  await expect.poll(() => new URL(p.url()).searchParams.get("at")).not.toBeNull();
  await p.waitForTimeout(900);
  const at = new URL(p.url()).searchParams.get("at");
  const view = p.getByRole("group", { name: "Map view" }).first();
  for (const n of ["Heatmap", "Clusters", "Themes", "Counties", "Heatmap", "Counties"]) await view.getByRole("button", { name: n }).click();
  await expect(map(p)).toHaveAttribute("data-mode", "counties");
  expect(new URL(p.url()).searchParams.get("at")).toBe(at);
  await expect(p.getByRole("heading", { name: "Queens County", exact: true })).toBeVisible();
});

test.describe("reduced motion", () => {
  test.use({ reducedMotion: "reduce" });
  test("there is no autoplay, and stepping still works", async ({ page: p }) => {
    await p.goto("/explore?year=2020");
    await expect(map(p)).toBeVisible();
    await expect(p.getByRole("button", { name: /^(Play|Replay)$/ })).toHaveCount(0);
    await p.getByRole("button", { name: "Next snapshot" }).click();
    await expect.poll(() => year(p)).toBe("2022");
    expect(await p.evaluate(() => document.getAnimations().length)).toBe(0);
  });
});
