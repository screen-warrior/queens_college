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

test("the pop-up shows every matched word and counts one result as one", async ({ page: p }) => {
  for (const width of [1440, 390, 320]) {
    await p.setViewportSize({ width, height: 844 });
    await p.goto("/");
    await expect(p.locator("h1")).toBeVisible();
    await p.keyboard.press("Control+k");
    await p.getByRole("combobox", { name: /Search counties/ }).fill("measuring glass");
    await expect(p.locator(".palette-foot")).toHaveText("See 1 result");
    await expect(p.locator("#hits p mark")).toHaveText(["measuring", "glass"]);
    expect(await p.locator("#hits p").evaluate((e) => { const box = e.getBoundingClientRect(); return [...e.querySelectorAll("mark")].filter((m) => { const b = m.getBoundingClientRect(); return b.right > box.right + 1 || b.bottom > box.bottom + 3; }).length; })).toBe(0);
    await p.getByRole("combobox", { name: /Search counties/ }).fill("community events");
    await expect(p.locator(".palette-foot")).toHaveText(/^See all \d\d+ results$/);
    // The subject’s text is only its name again, so it has no second line.
    await expect(p.locator("#hits li").first()).toHaveText(/^Community eventsSubject$/);
    // The service ends each text at a whole word that fits, so the browser never has to cut one.
    await p.getByRole("combobox", { name: /Search counties/ }).fill("evening");
    await expect(p.locator("#hits p mark").first()).toHaveText("evening");
    expect(await p.locator("#hits p").evaluateAll((all) => all.filter((e) => e.scrollHeight > e.clientHeight + 1).length)).toBe(0);
  }
});

test("texts on cards end at a whole word, and no line is cut off", async ({ page: p }) => {
  await p.setViewportSize({ width: 1280, height: 720 });
  await p.goto("/archive?kind=Transcript");
  const texts = p.locator(".card blockquote");
  await expect(texts.first()).toBeVisible();
  expect((await texts.allInnerTexts()).filter((t) => !/[.?!”…]$/.test(t))).toEqual([]);
  expect(await texts.evaluateAll((all) => all.filter((e) => e.scrollHeight > e.clientHeight + 1).length)).toBe(0);
});

test("a citation closes its title once", async ({ page: p }) => {
  // The copied text stays in the page, so a test never changes the computer’s own clipboard.
  await p.addInitScript(() => { Object.defineProperty(navigator, "clipboard", { value: { writeText: async (t: string) => { document.body.dataset.copied = t; } } }); });
  for (const [id, title] of [["DEMO-002", "“Who gets the window?” 2003."], ["DEMO-003", "“Market day handbill.” 2007."]]) {
    await p.goto(`/archive/${id}`);
    await p.getByRole("button", { name: "Copy citation" }).click();
    await expect(p.locator("body")).toHaveAttribute("data-copied", `Fictional neighborhood workshop 1. ${title} Synthetic demo collection, ${id}. Fictional demonstration item.`);
  }
});

test("a drawing and its record print on one sheet, and a long text gets the sheets it needs", async ({ page: p }) => {
  const sheets = async () => { const n = []; for (const format of ["Letter", "A4"]) n.push(((await p.pdf({ format })).toString("latin1").match(/\/Type\s*\/Page\b/g) ?? []).length); return n; };
  for (const id of ["DEMO-001", "DEMO-013"]) {
    await p.goto(`/archive/${id}`);
    await expect.poll(() => p.locator(".item .picture").evaluate((i) => (i as HTMLImageElement).naturalWidth)).toBeGreaterThan(0);
    expect(await sheets()).toEqual([1, 1]);
  }
  // No transcript in the demo is this long, so the reply is lengthened on its way to the page.
  await p.route("**/api/archive/DEMO-002", async (r) => { const reply = await r.fetch(), item = await reply.json() as { excerpt: string }; await r.fulfill({ response: reply, json: { ...item, excerpt: Array(6).fill(`${item.excerpt} ${item.excerpt}`).join("\n") } }); });
  await p.goto("/archive/DEMO-002");
  await expect(p.locator(".transcript p")).toHaveCount(7);
  expect(await sheets()).toEqual([2, 2]);
});

test("connections lead from the handbill to Kings and back again", async ({ page: p }) => {
  await p.goto("/connections/item:DEMO-003");
  await expect(p.getByRole("heading", { name: "Market day handbill", level: 1 })).toBeVisible();
  await p.locator(".near").getByRole("link", { name: "Community events" }).click();
  await expect(p.getByRole("heading", { name: "Community events", level: 1 })).toBeVisible();
  // This subject reaches many counties, so no two of them stand for it on the map. Its text is only its name again.
  await expect(p.getByText(/^Counties: Albany, Bronx, /)).toBeVisible();
  await expect(p.getByRole("link", { name: "View on map" })).toHaveCount(0);
  await expect(p.locator(".connect > header").getByText("Community events")).toHaveCount(1);
  expect(new Set(await p.locator(".near small").allInnerTexts())).toEqual(new Set(["uses this subject"]));
  // The drawing and the list hold the same records.
  await expect.poll(async () => (await p.locator(".orbit .node:not(.hub)").allInnerTexts()).map((x) => x.trim()).sort()).toEqual((await p.locator(".near li a").allInnerTexts()).sort());
  let link = p.locator('.near a[href^="/connections/item:DEMO-011"]');
  for (let i = 0; i < 12 && !(await link.count()); i++) { await p.getByRole("button", { name: "Next" }).click(); await expect(p.locator(".connect[aria-busy=false]")).toBeVisible(); await p.waitForTimeout(150); link = p.locator('.near a[href^="/connections/item:DEMO-011"]'); }
  await link.click();
  await expect(p.getByText("County: Kings.")).toBeVisible();
  // The path keeps its names when the page is opened again from its address.
  await p.reload();
  await expect(p.locator(".crumbs > *")).toHaveText(["Search", "Market day handbill", "Community events", "An invitation to new vendors"]);
  await p.goBack();
  await expect(p.getByRole("heading", { name: "Community events", level: 1 })).toBeVisible();
  await p.goForward();
  await p.getByRole("link", { name: "View on map" }).click();
  await expect(p.getByRole("heading", { name: "Kings County", exact: true })).toBeVisible();
});

test("every linked record stays inside the drawing on a phone, with its whole name", async ({ page: p }) => {
  for (const width of [390, 320]) for (const id of ["subject:community-events", "exhibit:EX05"]) {
    await p.setViewportSize({ width, height: 800 });
    await p.goto(`/connections/${id}`);
    await expect(p.locator(".orbit .node")).toHaveCount(9);
    expect(await p.locator(".orbit").evaluate((frame) => {
      const f = frame.getBoundingClientRect(), all = [...frame.querySelectorAll(".node")].map((n) => n.getBoundingClientRect());
      return {
        outside: all.filter((b) => b.left < f.left || b.right > f.right || b.top < f.top || b.bottom > f.bottom).length,
        overlaps: all.filter((a, i) => all.slice(i + 1).some((b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom)).length,
        cut: [...frame.querySelectorAll(".node span")].filter((s) => s.scrollHeight > s.clientHeight + 1).length,
      };
    })).toEqual({ outside: 0, overlaps: 0, cut: 0 });
  }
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
