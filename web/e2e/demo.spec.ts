import { expect, settled, test } from "./base";

test("the presentation in DEMO.md works from start to finish", async ({ page: p }) => {
  test.setTimeout(90_000);
  const step = test.step;
  await step("1. one question, three readings", async () => {
    await p.goto("/");
    await p.getByRole("link", { name: "Build an analysis" }).click();
    await settled(p);
    await p.locator(".view-chart").getByRole("button", { name: /^Queens/ }).click();
    await expect(p.locator(".lens")).toContainText("The figures haven’t changed");
    await p.locator(".lens").getByRole("button", { name: "Clear", exact: true }).click();
    await p.locator(".question").getByRole("button", { name: "ages 20 through 25" }).click();
    await p.getByRole("dialog").getByText("Ages as a table").click();
    await p.getByRole("button", { name: "Only 23" }).click();
    await p.getByRole("dialog").getByRole("button", { name: "Apply" }).click();
    await expect(p.locator('[data-chip="age"]')).toContainText("23");
    await p.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(p.locator('[data-chip="age"]')).toContainText("20–25");
    await p.getByRole("button", { name: "Earnings within this group" }).click();
    await settled(p);
    await expect(p.locator(".question")).toContainText("50,000");
    await expect(p.locator(".side-how")).toContainText("Left out, unknown");
  });
  await step("2. the map", async () => {
    await p.getByRole("navigation").getByRole("link", { name: "Explore" }).click();
    await p.getByRole("combobox", { name: "County", exact: true }).selectOption({ label: "Queens" });
    await p.getByRole("combobox", { name: "Compare with" }).selectOption({ label: "Kings" });
    await expect(p.locator(".evidence")).toContainText("11.0 percentage points above Kings County");
    await p.getByRole("button", { name: "Zoom to selection" }).click();
    for (const n of ["Clusters", "Heatmap", "Counties"]) await p.getByRole("button", { name: n, exact: true }).click();
    await p.getByRole("button", { name: "Replay" }).click();
    await p.getByRole("button", { name: "Pause" }).click();
    await p.getByRole("button", { name: /^Layers/ }).click();
    await p.getByLabel("Community organizations").click();
    await expect(p.locator(".overlay-key")).toContainText("Community organizations");
  });
  await step("3. the stories", async () => {
    const compared = p.url();
    await p.getByRole("button", { name: "Search" }).click();
    await p.getByRole("combobox", { name: /Search counties/ }).fill("measuring glass");
    await p.locator("#hits [role=option]", { hasText: "Who gets the window?" }).click();
    await expect(p.getByRole("heading", { name: "Who gets the window?", level: 1 })).toBeVisible();
    await p.getByRole("link", { name: "A storefront in three languages" }).first().click();
    await p.getByRole("link", { name: /Market day handbill/ }).first().click();
    await p.getByRole("link", { name: "Connections" }).click();
    await p.locator(".near").getByRole("link", { name: "Community events" }).click();
    await p.locator(".near").getByRole("link", { name: "An invitation to new vendors" }).click();
    await expect(p.getByText("County: Kings.")).toBeVisible();
    await p.goto(compared);
    await expect(p.getByRole("heading", { name: "Queens County and Kings County" })).toBeVisible();
    await expect(p.locator(".overlay-key")).toBeVisible();
  });
  await step("4. an update reaches every page, and reset undoes it", async () => {
    await p.getByRole("link", { name: "Staff demo" }).click();
    await p.getByRole("button", { name: "Load sample update" }).click();
    await p.getByLabel(/I reviewed the quarantined rows/).click();
    await p.getByRole("button", { name: "Publish to demo" }).click();
    await p.getByRole("dialog").getByRole("button", { name: "Publish to demo" }).click();
    await p.getByRole("link", { name: "See the updated report" }).click();
    await expect(p.locator("#summary")).toContainText("2,068,978");
    await p.getByRole("link", { name: "Staff demo" }).click();
    await p.getByRole("link", { name: "Research requests" }).click();
    await expect(p.locator(".response")).toContainText("612,000");
    await p.getByRole("button", { name: "Reset demo" }).click();
    await p.getByRole("dialog").getByRole("button", { name: "Reset everything" }).click();
    await expect(p.locator(".response")).toContainText("600,000");
  });
});
