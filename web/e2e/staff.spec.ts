import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { Page } from "@playwright/test";
import { expect, test, write, type Server } from "./base";

/** The first release as a file. Each test changes the rows it needs. */
const LIVE = readFileSync(join(import.meta.dirname, "../../fixtures/published-v1.csv"), "utf8").trim().split("\n");
const KINGS = LIVE.map((r) => r.replace("Kings,2024,2500000,350000", "Kings,2024,2500000,360000"));
const ERIE = LIVE.map((r) => r.replace("Erie,2024,960000,48000", "Erie,2024,970000,48000"));
/** Chooses a file and waits until its preview is the one on the page. */
async function load(p: Page, name: string, rows: string[]) {
  await p.getByLabel("Choose a CSV").setInputFiles({ name, mimeType: "text/csv", buffer: Buffer.from(rows.join("\n")) });
  await expect(p.getByRole("heading", { name, exact: true })).toBeVisible();
}
/** On the usual page any refused request fails the test, so a test about a refusal signs in by itself. */
async function staff(p: Page, server: Server) {
  const ask = p.context().request, headers = write(server.url);
  await ask.post("/api/session", { headers: { ...headers, "X-API-Key": server.key } });
  await ask.post("/api/staff/reset", { headers, data: { confirm: true } });
  await p.goto("/staff/review");
}

test("an update stays private until published, then reaches the report, and reset brings the first release back", async ({ page: p }) => {
  const state = async () => { await p.goto("/report"); return p.locator("#summary").innerText(); };
  expect(await state()).toContain("2,056,978");
  await p.goto("/staff/review");
  await p.getByRole("button", { name: "Load sample update" }).click();
  await expect(p.getByText("A private preview.")).toBeVisible();
  await expect(p.getByRole("button", { name: "Publish to demo" })).toBeDisabled();
  expect(await state()).toContain("2,056,978");
  await p.goto("/staff/review");
  const tick = p.getByLabel(/I reviewed the quarantined rows/), publish = p.getByRole("button", { name: "Publish to demo" });
  await tick.click();
  await expect(publish).toBeEnabled();
  await tick.click();
  await expect(publish).toBeDisabled();
  await tick.click();
  await publish.click();
  await p.getByRole("dialog").getByRole("button", { name: "Publish to demo" }).click();
  await expect(p.getByText("Release 2 is published.")).toBeVisible();
  // The comparison stays, and the next step takes the place of the pressed button, also for the keyboard.
  const kept = p.getByRole("heading", { name: "What changed: release 1 to release 2" }), next = p.getByRole("link", { name: "See the updated report" });
  await expect(kept).toBeVisible();
  await expect(p.getByRole("region", { name: "Statewide effect" })).toContainText("+12,000");
  await expect(publish).toHaveCount(0);
  await expect(next).toHaveClass(/solid/);
  await expect(next).toBeFocused();
  await next.click();
  await expect(p.locator("#summary")).toContainText("2,068,978");
  await expect(p.getByText("Sample data, release 2")).toBeVisible();
  const csv = await (await p.request.get("/api/atlas/export.csv")).text();
  expect(csv.toLowerCase()).toContain("synthetic");
  await p.goto("/staff/review");
  await expect(kept).toBeVisible();
  await p.getByRole("button", { name: "Reset demo" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Reset everything" }).click();
  await expect(p.getByText("Demo reset to its starting data.")).toBeVisible();
  expect(await state()).toContain("2,056,978");
});

test("a window can’t publish a file it never showed, and then shows that file", async ({ anon: p, server }) => {
  await staff(p, server);
  await load(p, "kings.csv", KINGS);
  const other = await p.context().newPage();
  await other.goto("/staff/review");
  await load(other, "erie.csv", ERIE);
  await p.getByRole("button", { name: "Publish to demo" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Publish to demo" }).click();
  await expect(p.getByText("This preview is out of date.")).toBeVisible();
  await expect(p.getByRole("dialog")).toHaveCount(0);
  await expect(p.getByRole("heading", { name: "erie.csv" })).toBeVisible();
  await expect(p.getByText("Release 1 is live.")).toBeVisible();
});

test("a refused file keeps its reason beside the button until another file loads", async ({ anon: p, server }) => {
  await p.clock.install();
  await staff(p, server);
  await load(p, "kings.csv", KINGS);
  await p.getByLabel("Choose a CSV").setInputFiles({ name: "census.csv", mimeType: "text/csv", buffer: Buffer.from("fips,people") });
  const note = p.getByRole("alert").filter({ hasText: "census.csv" });
  await expect(note).toContainText("The columns must be county_fips,");
  await expect(note).toContainText("The preview below is still from kings.csv.");
  await p.clock.fastForward(30_000); // A passing message would be gone by now.
  await expect(note).toBeVisible();
  await load(p, "erie.csv", ERIE);
  await expect(note).toHaveCount(0);
});

test("a long list says how much of it shows, and no kind of update scrolls sideways on a phone", async ({ page: p }) => {
  const every = [...LIVE.map((r) => r.replace(/,2024,(\d+),(\d+),/, (_, total: string, aapi: string) => `,2024,${total},${Number(aapi) + 1},`)), ...LIVE.slice(1).map((r) => r.replace("true", "false"))];
  const name = `${"everycounty".repeat(6)}.csv`, fits = async (...widths: number[]) => { for (const width of widths) { await p.setViewportSize({ width, height: 844 }); expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(0); } };
  await p.goto("/staff/review");
  await load(p, name, every);
  const refused = p.getByRole("region", { name: "Quarantined rows, left out" }).locator("tbody tr"), changed = p.getByRole("region", { name: "Changed rows, before and after" }).locator("tbody tr");
  await expect(p.getByText("First 50 of 186")).toBeVisible();
  await expect(refused).toHaveCount(50);
  await p.getByRole("button", { name: "Show all 186" }).click();
  await expect(refused).toHaveCount(186);
  await expect(p.getByText("These are the first 6 of 62 changes.")).toBeVisible();
  await p.getByText("Changed rows, before and after (62)").click();
  await p.getByRole("button", { name: "Show all 62" }).click();
  await expect(changed).toHaveCount(62);
  await fits(390, 320);
  await p.getByLabel(/I reviewed the quarantined rows/).click();
  await p.getByRole("button", { name: "Publish to demo" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Publish to demo" }).click();
  await expect(p.getByRole("heading", { name: "What changed: release 1 to release 2" })).toBeVisible();
  await fits(390, 320);
  await load(p, "no-kings.csv", LIVE.filter((r) => !r.includes(",Kings,")));
  await expect(p.getByText("The comparison appears here once 3 missing rows are fixed.")).toBeVisible();
  await fits(390, 320);
  await p.goto("/report");
  await expect(p.getByRole("cell", { name })).toBeVisible();
  await fits(390);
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
