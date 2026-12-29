import type { Locator, Page } from "@playwright/test";
import { expect, question, settled, tabTo, test } from "./base";

const shelf = (p: Page, zone: string) => p.locator(`[data-zone="${zone}"]`);
const grab = (p: Page, key: string) => p.locator(`.side-list [data-field="${key}"] .grab`).last();
async function drag(p: Page, from: Locator, to: Locator) {
  await from.scrollIntoViewIfNeeded();
  const a = (await from.boundingBox())!;
  await p.mouse.move(a.x + 20, a.y + a.height / 2);
  await p.mouse.down();
  await p.mouse.move(a.x + 40, a.y + a.height / 2 + 12, { steps: 4 });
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

test("a cross-tab by age shows only the ages in the question, and its total agrees with the headline", async ({ page: p }) => {
  await p.goto(`/analyze?q=${encodeURIComponent(JSON.stringify({ v: 1, match: { all: [{ field: "birth", op: "eq", value: "KR" }, { field: "age", op: "between", value: [20, 25] }] }, col: "age", measure: "count" }))}`);
  await settled(p);
  await expect(p.locator(".cross thead th")).toHaveText(["County of residence", "20", "21", "22", "23", "24", "25", "All"]);
  await expect(p.locator(".cross tfoot td").last()).toHaveText(await p.locator(".headline .big").innerText());
});
