import type { Locator, Page } from "@playwright/test";
import { readFileSync } from "node:fs";
import { expect, question, settled, tabTo, test, write } from "./base";

const KR = { field: "birth", op: "eq", value: "KR" }, YOUNG = { field: "age", op: "between", value: [20, 25] }, PAY = { field: "earnings", op: "gte", value: 50000 };
const link = (spec: object) => `/analyze?q=${encodeURIComponent(JSON.stringify({ v: 1, ...spec }))}`;
const shelf = (p: Page, zone: string) => p.locator(`[data-zone="${zone}"]`);
const grab = (p: Page, key: string) => p.locator(`.side-list [data-field="${key}"] .grab`).last();
async function drag(p: Page, from: Locator, to: Locator) {
  await from.scrollIntoViewIfNeeded();
  const a = (await from.boundingBox())!;
  await p.mouse.move(a.x + 20, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(a.x + 40, a.y + a.height / 2 + 12, { steps: 4 });
  await to.waitFor(); // a folded builder opens as the drag starts
  const b = (await to.boundingBox())!;
  await p.mouse.move(b.x + Math.min(60, b.width / 2), b.y + b.height / 2, { steps: 12 });
  await p.mouse.move(b.x + Math.min(64, b.width / 2 + 4), b.y + b.height / 2, { steps: 2 });
  await p.mouse.up();
}
async function outcome(p: Page) {
  await settled(p);
  const csv = await p.request.get(`/api/analyze/export.csv?q=${encodeURIComponent(question(p)!)}`);
  return { q: question(p), big: await p.locator(".headline").innerText(), how: await p.locator(".side-how .facts").innerText(), table: await p.locator(".view-table table").innerText(), csv: (await csv.text()).replace(/\d{4}-\d\d-\d\dT[\d:.]+Z?/g, "") };
}

test("the same question built by dragging and by keyboard alone gives one query and one answer", async ({ page: p }) => {
  test.setTimeout(90_000);
  // By dragging.
  await p.goto("/analyze");
  await p.getByRole("button", { name: "Start empty" }).click();
  await settled(p);
  await drag(p, grab(p, "birth"), shelf(p, "match:all"));
  let box = p.getByRole("dialog", { name: "Birthplace" });
  await box.getByLabel("South Korea").check();
  await box.getByRole("button", { name: "Add", exact: true }).click();
  await drag(p, grab(p, "age"), shelf(p, "match:all"));
  box = p.getByRole("dialog", { name: "Age" });
  await box.getByLabel("From", { exact: true }).fill("20");
  await box.getByLabel("Through", { exact: true }).fill("25");
  await box.getByRole("button", { name: "Add", exact: true }).click();
  await drag(p, grab(p, "county"), shelf(p, "row"));
  await expect(shelf(p, "row")).toContainText("County of residence");
  await p.locator('[data-zone="metric"] select').first().selectOption({ label: "Distribution" });
  const dragged = await outcome(p);

  // By keyboard, from empty again. Enter opens, Space ticks, Tab moves.
  await p.goto("/analyze");
  const press = async (t: Locator, key = "Enter", back = false) => { await tabTo(p, t, back); await p.keyboard.press(key); };
  await press(p.getByRole("button", { name: "Start empty" }));
  await expect(p.getByText("Drop a field, or use Add.")).toBeVisible();
  await press(p.getByRole("button", { name: "Add to Count those who" }));
  let d = p.getByRole("dialog", { name: "Add to Count those who" });
  await press(d.getByRole("button", { name: "Birthplace" }));
  d = p.getByRole("dialog", { name: "Birthplace" });
  await press(d.getByLabel("South Korea"), "Space");
  await p.keyboard.press("Enter");
  await expect(shelf(p, "match:all")).toContainText("South Korea");
  await press(p.getByRole("button", { name: "Add to Count those who" }));
  d = p.getByRole("dialog", { name: "Add to Count those who" });
  await press(d.getByRole("button", { name: "Age", exact: true }));
  d = p.getByRole("dialog", { name: "Age" });
  for (const [label, n] of [["From", "20"], ["Through", "25"]] as const) { await tabTo(p, d.getByLabel(label, { exact: true })); await p.keyboard.press("Control+A"); await p.keyboard.type(n); }
  await p.keyboard.press("Enter");
  await expect(shelf(p, "match:all")).toContainText("20–25");
  await press(p.getByRole("button", { name: "Add to Rows" }));
  await press(p.getByRole("dialog", { name: "Add to Rows" }).getByRole("button", { name: "County of residence" }));
  await expect(shelf(p, "row")).toContainText("County of residence");
  await tabTo(p, p.locator('[data-zone="metric"] select').first());
  await p.keyboard.type("Dist");
  await expect(p.locator('[data-zone="metric"] select').first()).toHaveValue("distribution");
  expect(await outcome(p)).toEqual(dragged);

  // Save it, find it in the list, open it and reload it.
  await press(p.getByRole("button", { name: "Save", exact: true }), "Enter", true);
  await p.getByLabel("Name", { exact: true }).fill("Walkthrough");
  await p.keyboard.press("Enter");
  await expect(p.getByText("Saved.", { exact: true })).toBeVisible();
  await p.getByRole("link", { name: "Saved analyses" }).first().click();
  await p.getByRole("link", { name: "Walkthrough" }).click();
  expect(await outcome(p)).toEqual(dragged);
  await p.reload();
  expect(await outcome(p)).toEqual(dragged);
});

test("undo, redo, swap, moving a rule and a refused drop", async ({ page: p }) => {
  await p.goto("/analyze");
  await settled(p);
  const start = question(p);
  await drag(p, grab(p, "age"), shelf(p, "col"));
  await expect(shelf(p, "col")).toContainText("Single year of age");
  await settled(p);
  const two = question(p);
  expect(two).not.toBe(start);
  await expect(p.getByRole("heading", { name: "Cross-tab" })).toBeVisible();
  await p.getByRole("button", { name: "Swap rows and columns" }).click();
  await expect(shelf(p, "col")).toContainText("County of residence");
  await p.getByRole("button", { name: "Undo", exact: true }).click();
  await expect.poll(() => question(p)).toBe(two);
  await p.keyboard.press("Control+z");
  await expect.poll(() => question(p)).toBe(start);
  await p.getByRole("button", { name: "Redo", exact: true }).click();
  await expect.poll(() => question(p)).toBe(two);
  await p.getByRole("button", { name: "Undo", exact: true }).click();

  // A rule moves to the starting group by drag.
  await drag(p, p.locator('[data-chip="birth"] .chip-main'), shelf(p, "base:all"));
  await expect(shelf(p, "base:all")).toContainText("South Korea");
  await expect(shelf(p, "match:all")).not.toContainText("South Korea");

  // Annual earnings can’t group results. The drop says why and changes nothing.
  await p.getByLabel("Find a field").fill("annual earnings");
  const before = question(p);
  await drag(p, grab(p, "earnings"), shelf(p, "row"));
  await expect(p.locator(".toast.on")).toContainText("can’t group results");
  expect(question(p)).toBe(before);
});

test.describe("short windows", () => {
  test.use({ viewport: { width: 1280, height: 720 } });
  test("the answer is in view, and the folded builder opens when it is needed", async ({ page: p }) => {
    const big = p.locator(".headline .big"), builder = p.locator(".builder"), first = p.getByText("Where do people");
    for (const [width, height] of [[1366, 768], [1536, 730], [1280, 720]] as const) {
      await p.setViewportSize({ width, height });
      await p.goto("/analyze");
      await settled(p);
      await expect(builder).not.toHaveAttribute("open");
      await expect(big).toBeInViewport({ ratio: 1 });
      await p.getByRole("button", { name: "Earnings within this group" }).click();
      await expect(p.locator(".result-title")).toContainText("earning at least $50,000");
      await settled(p);
      await expect(big).toBeInViewport({ ratio: 1 });
    }
    // Folded, the question stays in words and can still be undone.
    await expect(first).toBeHidden();
    await p.getByRole("button", { name: "Undo", exact: true }).click();
    await expect(first).toBeVisible();
    await p.getByRole("button", { name: "Redo", exact: true }).click();
    await expect(first).toBeHidden();
    await p.keyboard.press("Control+z");
    await expect(first).toBeVisible();
    await expect(builder).not.toHaveAttribute("open");
    // A dragged field opens the shelves and lands on one.
    await drag(p, grab(p, "age"), shelf(p, "col"));
    await expect(shelf(p, "col")).toContainText("Single year of age");
    // The choice holds from page to page and ends with a reload.
    const away = async () => { await p.getByRole("link", { name: "Saved analyses" }).first().click(); await expect(p.getByRole("heading", { name: "Saved analyses" })).toBeVisible(); await p.goBack(); await settled(p); };
    await away();
    await expect(builder).toHaveAttribute("open");
    await tabTo(p, builder.locator("> summary"));
    await p.keyboard.press("Enter");
    await expect(shelf(p, "col")).toBeHidden();
    await away();
    await expect(builder).not.toHaveAttribute("open");
    await builder.locator("> summary").click();
    await expect(shelf(p, "col")).toBeVisible();
    await p.reload();
    await settled(p);
    await expect(builder).not.toHaveAttribute("open");
  });
});

test("a chart mark highlights first and filters only when asked", async ({ page: p }) => {
  await p.goto("/analyze");
  await settled(p);
  const big = await p.locator(".headline .big").innerText(), q = question(p);
  await p.locator(".view-chart").getByRole("button", { name: /^Queens/ }).click();
  await expect(p.locator(".lens")).toContainText("The figures haven’t changed");
  expect(question(p)).toBe(q);
  await expect(p.locator(".headline .big")).toHaveText(big);
  await p.getByRole("button", { name: "Limit analysis to Queens" }).click();
  await expect(p.locator(".headline .big")).not.toHaveText(big);
  await p.getByRole("button", { name: "Clear filter" }).click();
  await expect(p.locator(".headline .big")).toHaveText(big);
  await expect.poll(() => question(p)).toBe(q);
});

test("a service layer never changes a resident count", async ({ page: p }) => {
  await p.goto("/analyze");
  const before = await outcome(p);
  await p.locator(".result-map").getByRole("button", { name: "Layers" }).click();
  await p.getByLabel(/organizations/i).first().click();
  await expect.poll(() => question(p)).not.toBe(before.q);
  const after = await outcome(p);
  expect([after.big, after.how, after.table]).toEqual([before.big, before.how, before.table]);
});

test("all saved examples open and answer", async ({ page: p }) => {
  await p.goto("/analyze/saved");
  await expect(p.locator(".saved h2 a")).toHaveCount(6);
  const names = await p.locator(".saved h2 a").allInnerTexts();
  expect(names).toHaveLength(6);
  for (const n of names) { await p.goto("/analyze/saved"); await p.getByRole("link", { name: n, exact: true }).click(); await settled(p); await expect(p.locator(".results .notice.bad")).toHaveCount(0); }
});

test.describe("touch", () => {
  test.use({ viewport: { width: 390, height: 844 }, hasTouch: true });
  test("fields can be added and moved by tapping", async ({ page: p }) => {
    await p.goto("/analyze");
    await p.getByRole("button", { name: "Start empty" }).tap();
    await p.getByRole("button", { name: "Browse fields" }).tap();
    await p.getByRole("button", { name: "Add Birthplace to…" }).last().tap();
    await p.getByRole("menuitem", { name: "Count those who", exact: true }).tap();
    await p.getByRole("dialog", { name: "Birthplace" }).getByLabel("South Korea").tap();
    await p.getByRole("dialog", { name: "Birthplace" }).getByRole("button", { name: "Add", exact: true }).tap();
    await expect(shelf(p, "match:all")).toContainText("South Korea");
    await p.getByRole("button", { name: "Move or remove Birthplace" }).tap();
    await p.getByRole("menuitem", { name: "Start with", exact: true }).tap();
    await expect(shelf(p, "base:all")).toContainText("South Korea");
  });
});

test("leaving out high earners among children gives no percentage and says why", async ({ page: p }) => {
  await p.goto(link({ base: { all: [{ field: "age", op: "lt", value: 16 }] }, match: { none: [PAY] }, measure: "rate" }));
  await settled(p);
  const away = await p.locator(".side-how .facts div", { hasText: "doesn’t apply" }).locator("dd").innerText();
  expect(Number(away.replaceAll(",", ""))).toBeGreaterThan(0);
  await expect(p.locator(".headline .big")).toHaveText("No eligible records");
  await expect(p.locator(".headline")).toContainText(`The question doesn’t apply to ${away}.`);
  await expect(p.locator(".question")).toContainText("under age 16 are not earning at least $50,000 a year");
});

test("asking in everyday words stops at “not” and says so when a word was left over", async ({ page: p }) => {
  await p.goto("/analyze");
  await settled(p);
  const start = question(p), box = p.getByRole("dialog", { name: "Ask in your own words" }), build = box.getByRole("button", { name: "Build this question" });
  await p.getByRole("button", { name: "Ask in your own words" }).click();
  const read = async (text: string) => { await box.getByLabel("Your question").fill(text); await box.getByRole("button", { name: "Read my question" }).click(); await build.waitFor(); };
  await read("How many people not born in South Korea live in Queens?");
  await expect(box).toContainText("This box can’t leave people out yet, so it stopped at “not”. Use Exclude under “Build the question” instead.");
  await expect(box).not.toContainText("Everything was understood");
  await expect(build).toBeDisabled();
  await read("left-handed people born in Nepal");
  await expect(box).toContainText("Not used: “left”, “handed”.");
  await expect(box).not.toContainText("Everything was understood");
  await expect(build).toBeEnabled();
  await read("People born in Nepal in Queens");
  await expect(box).toContainText("Everything was understood.");
  expect(question(p)).toBe(start);
  await build.click();
  await expect(p.locator(".question")).toContainText("born in Nepal");
});

test("the two-way table ranks thin counties last and marks them", async ({ page: p }) => {
  const spec = { base: { all: [KR, YOUNG] }, match: { all: [PAY] }, measure: "rate", col: "age" };
  await p.goto(link(spec));
  await settled(p);
  const answer = await p.request.post("/api/analyze", { data: { v: 1, ...spec }, headers: write(new URL(p.url()).origin) });
  const totals = new Map(((await answer.json()) as { rowTotals: { l0: string; value: number | null; sparse: boolean }[] }).rowTotals.map((r) => [r.l0, r]));
  await p.getByRole("button", { name: `Show all ${totals.size} rows` }).click();
  const rows = (await p.locator(".cross tbody th").allInnerTexts()).map((n) => totals.get(n)!), size = (r: { value: number | null }) => r.value ?? -1;
  const thin = rows.filter((r) => r.sparse), solid = rows.filter((r) => !r.sparse);
  expect(rows).toHaveLength(totals.size);
  expect(rows).toEqual([...solid, ...thin]);
  for (const part of [solid, thin]) expect(part.map(size)).toEqual(part.map(size).sort((x, y) => y - x));
  expect(size(thin[0]!)).toBeGreaterThan(size(solid.at(-1)!)); // so the order above isn’t by chance
  expect(await p.locator(".cross tbody td:last-child b").evaluateAll((l) => l.map((x) => getComputedStyle(x).fontStyle === "italic"))).toEqual(rows.map((r) => r.sparse));
});

test("the saved picture takes the chart’s order before it is cut to 30 groups", async ({ page: p }) => {
  const saved = async () => {
    await p.getByRole("button", { name: "Share and print" }).click();
    const [file] = await Promise.all([p.waitForEvent("download"), p.getByRole("menuitem", { name: "Save chart as SVG" }).click()]);
    return [...readFileSync(await file.path(), "utf8").matchAll(/<text[^>]*>([^<]*)<\/text>/g)].map((m) => m[1]!);
  };
  await p.goto(link({ base: { all: [KR, YOUNG] }, match: { all: [PAY] }, measure: "rate", col: "age" }));
  await settled(p);
  const chart = p.locator(".view-chart .bars").first();
  await chart.getByText(/thin samples?, left out of the ranking/).click();
  const solid = await chart.locator("> ul li").allInnerTexts(), thin = await chart.locator("details li").allInnerTexts(), words = (t: string) => t.replace(/\s+/g, " ").trim();
  const bars = [...solid.map(words), ...thin.map((t) => `${words(t)}, thin sample`)];
  expect(bars.length).toBeGreaterThan(30);
  const texts = await saved();
  expect(texts.join(" ")).toContain(`Top 30 of ${bars.length} groups.`);
  const at = texts.indexOf(await chart.locator(".bar-name").first().innerText()); // the title and the scope come before it
  expect(Array.from({ length: 30 }, (_, i) => `${texts[at + 2 * i]} ${texts[at + 2 * i + 1]}`)).toEqual(bars.slice(0, 30));
  // Ages keep their own order, so a long list keeps its first ones and says so.
  await p.goto(link({ row: "age", measure: "count" }));
  await settled(p);
  const ages = await saved();
  expect(ages.join(" ")).toMatch(/First 30 of \d+ groups\./);
  expect(ages.filter((t) => /^\d\d?$/.test(t))).toEqual(Array.from({ length: 30 }, (_, i) => String(i)));
});

test("a cross-tab by age shows only the ages in the question, and its total agrees with the headline", async ({ page: p }) => {
  await p.goto(`/analyze?q=${encodeURIComponent(JSON.stringify({ v: 1, match: { all: [{ field: "birth", op: "eq", value: "KR" }, { field: "age", op: "between", value: [20, 25] }] }, col: "age", measure: "count" }))}`);
  await settled(p);
  await expect(p.locator(".cross thead th")).toHaveText(["County of residence", "20", "21", "22", "23", "24", "25", "All"]);
  await expect(p.locator(".cross tfoot td").last()).toHaveText(await p.locator(".headline .big").innerText());
});

test("what a question leaves out is said beside the figure, in the saved list and with the records", async ({ page: p }) => {
  const spec = { unit: "people", row: "county", measure: "count", match: { none: [PAY] } }, said = "Count all except Annual earnings: $50,000 or more";
  await p.goto(link(spec));
  await settled(p);
  // Children were never asked about earnings, so they are neither counted nor hidden.
  await expect(p.locator(".headline")).toContainText(/[\d,]+ unknown are left out\. The question doesn’t apply to [\d,]+\./);
  const saved = await p.request.post("/api/analyses", { data: { name: "Below 50,000", spec: { v: 1, ...spec } }, headers: write(new URL(p.url()).origin) });
  expect(saved.ok()).toBe(true);
  await p.goto("/analyze/saved");
  await expect(p.locator(".saved li", { hasText: "Below 50,000" })).toContainText(`2024, people, weighted count. ${said}.`);
  await p.goto(`/staff/inspect?q=${encodeURIComponent(JSON.stringify({ v: 1, ...spec }))}`);
  await expect(p.getByText(`2024. ${said}.`)).toBeVisible();
});

test("a question about households reads as a sentence, and each part still opens its own rule", async ({ page: p }) => {
  await p.goto("/analyze");
  await p.getByRole("button", { name: "Examples" }).click();
  await p.getByRole("menuitem", { name: "Older renter households without fixed broadband" }).click();
  await settled(p);
  await expect(p.locator(".question")).toContainText("What share of households in renter homes with any member ages 65 and over have “Fixed broadband” marked no in New York State during");
  await expect(p.locator(".result-title")).toHaveText("Share of households in renter homes, with any member ages 65 and over with “Fixed broadband” marked no by county of residence");
  await p.locator(".question").getByRole("button", { name: "ages 65 and over" }).click();
  await expect(p.getByRole("dialog")).toContainText("Age");
});
