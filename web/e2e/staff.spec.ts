import type { Page } from "@playwright/test";
import { expect, test, write } from "./base";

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

async function reset(p: Page) {
  await p.getByRole("button", { name: "Reset demo" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Reset everything" }).click();
  await expect(p.getByText("Demo reset to its starting data.")).toBeVisible();
}
async function saveDraft(p: Page, text: string) {
  await p.getByLabel("Description").fill(text);
  await p.getByRole("button", { name: "Save draft" }).click();
  await expect(p.getByText("Draft saved.")).toBeVisible();
}
async function publishDraft(p: Page) {
  await p.getByRole("button", { name: "Publish to demo" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Publish to demo" }).click();
  await expect(p.getByText("Published. Search and connections are up to date.")).toBeVisible();
}

test("the archive editor shows what was saved, even when the object answers last", async ({ page: p }) => {
  const words = "A handbill about paper lanterns.";
  await p.route("**/api/archive/DEMO-003", async (r) => { await new Promise((done) => setTimeout(done, 500)); await r.continue(); });
  await p.goto("/staff/archive?item=DEMO-003");
  await saveDraft(p, `  ${words}  `);
  await expect(p.getByLabel("Description")).toHaveValue(words);
  // Note every text the editor and its preview show from here on, if only for a moment.
  const seen = await p.evaluateHandle(() => { const all = new Set<string>(), look = () => { all.add(document.querySelector("textarea")!.value).add(document.querySelector(".preview > p")!.textContent!); requestAnimationFrame(look); }; look(); return all; });
  await publishDraft(p);
  await p.unrouteAll({ behavior: "wait" });
  await expect(p.getByLabel("Description")).toHaveValue(words);
  await expect(p.locator(".preview > p").first()).toHaveText(words);
  expect(await seen.evaluate((all) => [...all])).toEqual([words]);
});

test("after a reset the open request, milestones and archive editor show the starting values", async ({ page: p }) => {
  const status = p.getByLabel("Status"), note = p.getByLabel("Private note"), save = p.getByRole("button", { name: "Save", exact: true });
  await p.goto("/staff/requests");
  const first = await note.inputValue();
  await status.selectOption("Answered");
  await note.fill("Figures sent.");
  await save.click();
  await expect(p.getByText("Request updated.")).toBeVisible();
  await note.fill("Typed, not saved.");
  await reset(p);
  await expect(status).toHaveValue("Open");
  await expect(note).toHaveValue(first);
  await expect(save).toBeDisabled();
  await p.getByRole("link", { name: "Milestones" }).click();
  await p.getByRole("button", { name: "Mark review complete" }).first().click();
  await expect(p.getByText("1 of 3")).toBeVisible();
  await reset(p);
  await expect(p.getByText("0 of 3")).toBeVisible();
  await p.getByRole("link", { name: "Archive editor" }).click();
  const box = p.getByLabel("Description"), text = await box.inputValue();
  await saveDraft(p, "A published edit.");
  await publishDraft(p);
  await saveDraft(p, "A saved draft.");
  await box.fill("Typed, not saved.");
  await reset(p);
  await expect(p.getByText("No draft.")).toBeVisible();
  await expect(box).toHaveValue(text);
  await expect(p.locator(".preview > p").first()).toHaveText(text);
});

test("a note that isn’t saved yet survives a change made in another window", async ({ page: p }) => {
  await p.goto("/staff/requests");
  await p.getByLabel("Status").selectOption("Answered");
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await expect(p.getByText("Request updated.")).toBeVisible();
  await expect(p.getByLabel("Status")).toHaveValue("Answered");
  await p.getByLabel("Private note").fill("Still typing.");
  const other = await p.context().newPage();
  await other.goto("/staff/milestones");
  await reset(other);
  // Nobody touches the first window. The status follows the saved value and the typed text stays.
  await expect(p.getByLabel("Status")).toHaveValue("Open");
  await expect(p.getByLabel("Private note")).toHaveValue("Still typing.");
  await expect(p.getByRole("button", { name: "Save", exact: true })).toBeEnabled();
});

for (const width of [390, 320])
  test(`the staff pages fit a screen ${width} pixels wide`, async ({ page: p }) => {
    const over = () => p.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
    await p.setViewportSize({ width, height: 844 });
    for (const tab of ["census", "inspect", "requests", "milestones", "archive"]) {
      await p.goto(`/staff/${tab}`);
      await expect(p.locator("section h2").first()).toBeVisible();
      await expect(p.locator(".loading")).toHaveCount(0);
      expect(await over(), tab).toBe(0);
      if (tab === "census") await expect(p.locator("main ul").last()).toHaveCSS("padding-left", "19.2px"); // bullets stay inside the margin
    }
    // The longest subject the form takes, without a space.
    await p.getByLabel("New subject").fill("Lanternfold".repeat(6).slice(0, 60));
    await p.getByRole("button", { name: "Add subject" }).click();
    await p.getByLabel("Description").fill("W".repeat(120));
    await expect(p.locator(".preview .pill").last()).toContainText("Lanternfold");
    expect(await over()).toBe(0);
  });

test("a file that is too large gets a plain reason", async ({ anon: p, server }) => {
  await p.context().request.post("/api/session", { headers: { ...write(server.url), "X-API-Key": server.key } });
  // The service refuses the first after reading it, and stops the second before it is read.
  for (const size of [1_020_000, 5_000_000]) {
    await p.goto("/staff/review");
    await p.locator("input[type=file]").setInputFiles({ name: "counties.csv", mimeType: "text/csv", buffer: Buffer.alloc(size, "x") });
    await expect(p.getByText("The file is larger than 1 MB.").first()).toBeVisible();
  }
});

test("a research request keeps its status and note, and opens a working comparison", async ({ page: p }) => {
  const note = p.getByLabel("Private note"), response = p.locator(".response article"), words = "Shares use each county’s own residents.";
  await p.goto("/staff/requests");
  await p.getByLabel("Status").selectOption("In progress");
  await note.fill(words);
  await expect(note).toHaveAccessibleDescription("The partner doesn’t see this note.");
  await expect(response).toContainText("Caution.");
  await expect(response).not.toContainText(words);
  await p.getByRole("button", { name: "Save", exact: true }).click();
  await expect(p.getByText("Request updated.")).toBeVisible();
  await p.reload();
  await expect(p.getByLabel("Status")).toHaveValue("In progress");
  await expect(note).toHaveValue(words);
  await expect(response).toContainText("Caution.");
  await expect(response).not.toContainText(words);
  await p.emulateMedia({ media: "print" });
  await expect(response).toBeVisible();
  await expect(note).toBeHidden();
  await p.emulateMedia({ media: "screen" });
  await p.getByRole("link", { name: "Open the comparison" }).click();
  await expect(p.getByRole("heading", { name: "Queens County and Kings County" })).toBeVisible();
});

test("record inspection lists members and a milestone can be completed", async ({ page: p }) => {
  await p.goto("/staff/inspect");
  await expect(p.getByRole("table")).toContainText("DEMO-P");
  await p.getByRole("button", { name: "Starting group" }).click();
  await expect(p.getByRole("status").filter({ hasText: "representing" })).toBeVisible();
  const homes = { v: 1, unit: "households", match: { all: [{ field: "age", op: "gte", value: 65 }, { field: "home_language", op: "eq", value: "ko" }] } };
  await p.goto(`/staff/inspect?q=${encodeURIComponent(JSON.stringify(homes))}`);
  await expect(p.getByRole("row", { name: /DEMO-H/ }).first()).toContainText(/Members? \d.* meets?: ages 65 and over, speaking Korean at home/);
  await p.getByRole("button", { name: "Roster" }).first().click();
  await expect(p.getByText("Member 1, reference person")).toBeVisible();
  await p.goto("/staff/milestones");
  await p.getByRole("button", { name: "Mark review complete" }).first().click();
  await expect(p.getByText("1 of 3")).toBeVisible();
  await p.goto("/staff/census");
  await expect(p.getByText("all 62 match")).toBeVisible();
});
