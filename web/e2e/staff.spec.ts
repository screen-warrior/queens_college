import { expect, test } from "./base";

test("an update stays private until published, then reaches the report, and reset brings the first release back", async ({ page: p }) => {
  const state = async () => { await p.goto("/report"); return p.locator("#summary").innerText(); };
  expect(await state()).toContain("2,056,978");
  await p.goto("/staff/review");
  await p.getByRole("button", { name: "Load sample update" }).click();
  await expect(p.getByText("A private preview.")).toBeVisible();
  await expect(p.getByRole("button", { name: "Publish to demo" })).toBeDisabled();
  expect(await state()).toContain("2,056,978");
  await p.goto("/staff/review");
  await p.getByLabel(/I reviewed the quarantined rows/).click();
  await p.getByRole("button", { name: "Publish to demo" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Publish to demo" }).click();
  await expect(p.getByText("Release 2 is published.")).toBeVisible();
  await p.getByRole("link", { name: "See the updated report" }).click();
  await expect(p.locator("#summary")).toContainText("2,068,978");
  await expect(p.getByText("Sample data, release 2")).toBeVisible();
  const csv = await (await p.request.get("/api/atlas/export.csv")).text();
  expect(csv.toLowerCase()).toContain("synthetic");
  await p.goto("/staff/review");
  await p.getByRole("button", { name: "Reset demo" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Reset everything" }).click();
  await expect(p.getByText("Demo reset to its starting data.")).toBeVisible();
  expect(await state()).toContain("2,056,978");
});

test("a new subject is public only between publishing and reset", async ({ page: p }) => {
  const found = async () => ((await (await p.request.get("/api/search?q=lanternfold")).json()) as { total: number }).total;
  await p.goto("/staff/archive?item=DEMO-003");
  await p.getByLabel("New subject").fill("Lanternfold");
  await p.getByRole("button", { name: "Add subject" }).click();
  await p.getByRole("button", { name: "Save draft" }).click();
  await expect(p.getByText("Draft saved.")).toBeVisible();
  expect(await found()).toBe(0);
  await p.getByRole("button", { name: "Publish to demo" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Publish to demo" }).click();
  await expect(p.getByText("Published. Search and connections are up to date.")).toBeVisible();
  expect(await found()).toBeGreaterThan(0);
  await p.goto("/connections/item:DEMO-003");
  await expect(p.locator(".near").getByRole("link", { name: "Lanternfold" })).toBeVisible();
  await p.goto("/staff/archive");
  await p.getByRole("button", { name: "Reset demo" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Reset everything" }).click();
  await expect(p.getByText("Demo reset to its starting data.")).toBeVisible();
  expect(await found()).toBe(0);
});

test("a research request keeps its status and note, and opens a working comparison", async ({ page: p }) => {
  await p.goto("/staff/requests");
  await p.getByLabel("Status").selectOption("In progress");
  await p.getByLabel("Note").fill("Shares use each county’s own residents.");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await expect(p.getByText("Request updated.")).toBeVisible();
  await p.reload();
  await expect(p.getByLabel("Status")).toHaveValue("In progress");
  await expect(p.locator(".response")).toContainText("Shares use each county’s own residents.");
  await p.getByRole("link", { name: "Open the comparison" }).click();
  await expect(p.getByRole("heading", { name: "Queens County and Kings County" })).toBeVisible();
});

test("record inspection lists members and a milestone can be completed", async ({ page: p }) => {
  await p.goto("/staff/inspect");
  await expect(p.getByRole("table")).toContainText("DEMO-P");
  await p.getByRole("button", { name: "Starting group" }).click();
  await expect(p.getByRole("status").filter({ hasText: "representing" })).toBeVisible();
  await p.goto("/staff/milestones");
  await p.getByRole("button", { name: "Mark review complete" }).first().click();
  await expect(p.getByText("1 of 3")).toBeVisible();
  await p.goto("/staff/census");
  await expect(p.getByText("all 62 match")).toBeVisible();
});
