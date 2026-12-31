import AxeBuilder from "@axe-core/playwright";
import { expect, test } from "./base";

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
