import { readFileSync } from "node:fs";
import type { Page } from "@playwright/test";
import { expect, test } from "./base";

const map = (p: Page) => p.locator(".stage-map .map[data-ready=true]").first();
const param = (p: Page, k: string) => new URL(p.url()).searchParams.get(k);
const year = (p: Page) => param(p, "year") ?? "2024";
/** The camera reaches the address as soon as the map has settled. */
const camera = async (p: Page) => { await expect(map(p)).toBeVisible(); await expect.poll(() => param(p, "at")).not.toBeNull(); return param(p, "at"); };
/** Opens a page and waits until its map has drawn the places or areas that it asks for. */
async function drawn(p: Page, url: string, data: string) {
  const reply = p.waitForResponse((r) => r.url().includes(data));
  await p.goto(url);
  await reply;
  await expect(map(p)).toBeVisible();
  await p.waitForTimeout(1200);
}
/** What the window shows of the map, as red, green, blue and alpha bytes, and where it is. */
async function pixels(p: Page) {
  const b = (await map(p).boundingBox())!, x = Math.max(0, Math.ceil(b.x)), y = Math.max(0, Math.ceil(b.y));
  const shot = (await p.screenshot({ clip: { x, y, width: Math.floor(b.x + b.width) - x, height: Math.min(p.viewportSize()!.height, Math.floor(b.y + b.height)) - y } })).toString("base64");
  const { raw, width } = await p.evaluate(async (b) => {
    const img = await createImageBitmap(new Blob([Uint8Array.from(atob(b), (c) => c.charCodeAt(0))])), at = new OffscreenCanvas(img.width, img.height).getContext("2d")!;
    at.drawImage(img, 0, 0);
    const { data } = at.getImageData(0, 0, img.width, img.height), parts: string[] = [];
    for (let i = 0; i < data.length; i += 8192) parts.push(String.fromCharCode(...data.subarray(i, i + 8192)));
    return { raw: btoa(parts.join("")), width: img.width };
  }, shot);
  return { bytes: Buffer.from(raw, "base64"), width, x, y };
}
type Shot = Awaited<ReturnType<typeof pixels>>;
const near = (s: Shot, i: number, r: number, g: number, b: number, by = 12) => Math.abs(s.bytes[i]! - r) + Math.abs(s.bytes[i + 1]! - g) + Math.abs(s.bytes[i + 2]! - b) <= by;
/** The middle of the longest line in the clusters’ dark red, right of a given place in the window. It lies on the largest circle. */
function largest(s: Shot, from = 0) {
  let best = { x: 0, y: 0, length: 0 };
  for (let y = 0; y < s.bytes.length / 4 / s.width; y++) for (let x = Math.max(0, Math.ceil(from - s.x)), run = 0; x < s.width; x++) { run = near(s, (y * s.width + x) * 4, 134, 13, 34) ? run + 1 : 0; if (run > best.length) best = { x: s.x + x - run / 2, y: s.y + y, length: run }; }
  return best;
}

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

test("playback stops when a person takes over, and goes on when only the window changes", async ({ page: p }) => {
  await p.goto("/explore?year=2014");
  await camera(p);
  const pause = p.getByRole("button", { name: "Pause" }), view = p.getByRole("group", { name: "Map view" }).first();
  const play = async () => { await p.getByRole("button", { name: "Play", exact: true }).click(); await expect(pause).toBeVisible(); };
  const onMap = async () => { const b = (await map(p).boundingBox())!; await p.mouse.move(b.x + b.width * 0.45, b.y + b.height * 0.55); };
  const moves = (act: () => Promise<unknown>) => async () => { const at = param(p, "at"); await act(); await expect.poll(() => param(p, "at")).not.toBe(at); };
  for (const [what, act] of Object.entries<() => Promise<unknown>>({
    "a county in the list": () => p.getByRole("combobox", { name: "County", exact: true }).selectOption({ label: "Erie" }),
    "a county on the map": async () => { await onMap(); await p.mouse.down(); await p.mouse.up(); await expect.poll(() => param(p, "county")).not.toBe("36029"); },
    "a drag": moves(async () => { await p.mouse.move(400, 300); await p.mouse.down(); await onMap(); await p.mouse.up(); }),
    "the wheel": moves(async () => { await onMap(); await p.mouse.wheel(0, -120); }),
    "an arrow key": moves(async () => { await p.locator(".maplibregl-canvas").focus(); await p.keyboard.press("ArrowRight"); }),
    "a map button": moves(() => p.getByRole("button", { name: "Fit New York" }).click()),
    "another figure": () => p.getByRole("button", { name: "Count", exact: true }).click(),
    "another view": () => view.getByRole("button", { name: "Themes" }).click(),
    "another theme": () => p.getByRole("combobox", { name: "Theme", exact: true }).selectOption({ label: "No internet at home" }),
  })) { await play(); await act(); await expect(pause, what).toBeHidden({ timeout: 1500 }); }
  await view.getByRole("button", { name: "Counties" }).click();
  await p.getByRole("button", { name: "Share", exact: true }).click();
  const before = Number(year(p));
  await play();
  await p.setViewportSize({ width: 1200, height: 800 });
  await expect.poll(() => Number(year(p)), { timeout: 4000 }).toBeGreaterThan(before);
  await expect(pause).toBeVisible();
  await p.getByRole("combobox", { name: "Compare years" }).selectOption("2024");
  await expect(pause).toBeHidden();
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
  await queens.waitFor(); // the list of counties comes with the drawing
  await p.getByRole("combobox", { name: "County", exact: true }).focus();
  await p.keyboard.type("Queens");
  await expect(p.getByRole("heading", { name: "Queens County", exact: true })).toBeVisible();
  await expect.poll(() => p.locator(".evidence").innerText()).toBe(clicked);
});

test("without WebGL the drawing stays in its frame and says what it shows", async ({ page: p }) => {
  await p.goto("/explore?webgl=off");
  await expect(p.locator(".stage-map .svgmap")).toBeVisible();
  for (const [width, height] of [[1440, 900], [1280, 720], [1024, 768], [1920, 1080], [390, 844]] as const) {
    await p.setViewportSize({ width, height });
    const [frame, svg, key, time] = await p.evaluate(() => [".stage-map", ".stage-map .svgmap", ".stage-key", ".stage-time"].map((s) => { const b = document.querySelector(s)!.getBoundingClientRect(); return { top: b.top, bottom: b.bottom, width: b.width }; }));
    expect(svg!.bottom, `the drawing at ${width}`).toBeLessThanOrEqual(frame!.bottom + 1);
    expect(svg!.width, `the drawing at ${width}`).toBeLessThanOrEqual(frame!.width + 1);
    expect(key!.top + 1, `the legend at ${width}`).toBeGreaterThanOrEqual(frame!.bottom);
    expect(time!.top + 1, `the timeline at ${width}`).toBeGreaterThanOrEqual(key!.bottom);
  }
  for (const [view, words] of [["Heatmap", "This device can’t draw the heat map"], ["Clusters", "This device can’t draw clusters"]] as const) {
    await p.getByRole("group", { name: "Map view" }).first().getByRole("button", { name: view }).click();
    await expect(p.locator(".map-fallback .hint")).toContainText(words);
    await expect(p.locator(".stage-key .scope")).toContainText("Sample AAPI share of residents, 2024");
    await expect(p.locator(".stage-key .legend")).toBeVisible();
    await expect(p.locator(".stage-map .bubble, .heatkey")).toHaveCount(0);
  }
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

for (const [name, sizes] of [["Split view", [[1440, 900], [1280, 720], [390, 844]]], ["Map", [[1440, 900], [390, 844]]], ["Explore", [[1280, 720], [390, 844]]]] as const) test(`an opened group shows beside its card, or above it on a narrow map, ${name}`, async ({ page: p }) => {
  for (const [width, height] of sizes) {
    const where = `at ${width}`, card = p.getByRole("complementary", { name: "Selected group of areas" });
    await p.setViewportSize({ width, height });
    await p.goto(name === "Explore" ? "/explore?layer=clusters" : "/analyze");
    if (name !== "Explore") { await p.getByRole("button", { name, exact: true }).click(); await p.locator(".result-map").getByRole("button", { name: "Clusters" }).click(); }
    await expect(map(p)).toHaveAttribute("data-mode", "clusters");
    await map(p).scrollIntoViewIfNeeded();
    await expect.poll(async () => largest(await pixels(p)).length, { message: where }).toBeGreaterThan(20);
    const circle = largest(await pixels(p));
    await p.mouse.click(circle.x, circle.y);
    await expect(card, where).toBeVisible();
    await p.waitForTimeout(1200);
    await expect(card, where).toBeInViewport({ ratio: 0.99 });
    const m = (await map(p).boundingBox())!, c = (await card.boundingBox())!, beside = m.width > 640, right = c.x + c.width, opened = largest(await pixels(p), beside ? right : 0);
    expect(opened.length, `circles in sight, ${where}`).toBeGreaterThan(14);
    if (beside) expect(Math.abs(opened.x - (right + m.x + m.width - 52) / 2), `in the free part, ${where}`).toBeLessThan(Math.abs(opened.x - m.x - m.width / 2));
    else expect(c.y + 1, `under the map, ${where}`).toBeGreaterThanOrEqual(m.y + m.height);
  }
});

test("heat over the city has lighter and darker areas, and the state is not faint", async ({ page: p }) => {
  const heat = async (q: string) => { await drawn(p, `/explore?layer=heat&${q}`, "/api/atlas/zones"); return pixels(p); };
  const colored = (s: Shot, i: number) => s.bytes[i]! - s.bytes[i + 1]! > 14 && s.bytes[i]! > 100, share = (s: Shot, is: (i: number) => boolean, of: (i: number) => boolean) => { let n = 0, all = 0; for (let i = 0; i < s.bytes.length; i += 4) if (of(i)) { all++; if (is(i)) n++; } return n / all; };
  const [a, b] = [await heat("year=2014&at=-73.98,40.7054,9.24"), await heat("year=2024&at=-73.98,40.7054,9.24")];
  for (const s of [a, b]) expect(share(s, (i) => near(s, i, 145, 36, 55), (i) => colored(s, i)), "the darkest color").toBeLessThan(0.1);
  expect(share(a, (i) => [0, 1, 2].some((k) => Math.abs(a.bytes[i + k]! - b.bytes[i + k]!) > 12), (i) => colored(a, i) || colored(b, i)), "2014 against 2024").toBeGreaterThan(0.1);
  const state = await heat("year=2024");
  expect(share(state, (i) => colored(state, i), () => true), "colored part of the state view").toBeGreaterThan(0.05);
});

test("county names never cover the numbers on places", async ({ page: p }) => {
  await drawn(p, "/explore?overlays=organizations", "/api/layers/sites");
  const named = await pixels(p);
  // At this zoom the cluster view has the same squares and no names.
  await p.getByRole("group", { name: "Map view" }).first().getByRole("button", { name: "Clusters" }).click();
  await p.waitForTimeout(1200);
  const bare = await pixels(p);
  let black = 0, covered = 0;
  for (let i = 0; i < bare.bytes.length; i += 4) if (near(bare, i, 0, 0, 0)) { black++; if (!near(named, i, 0, 0, 0)) covered++; }
  expect(black).toBeGreaterThan(2000);
  expect(covered / black).toBeLessThan(0.002);
});

test("a place that nobody has checked yet says so, on its card and in the list", async ({ page: p }) => {
  const { sites } = await (await p.request.get("/api/layers/sites")).json() as { sites: { name: string; lon: number; lat: number; checked_on: string | null }[] };
  const one = sites.find((s) => !s.checked_on && sites.every((x) => x === s || Math.hypot(x.lon - s.lon, x.lat - s.lat) > 0.004))!;
  await drawn(p, `/explore?overlays=organizations&at=${one.lon},${one.lat},14.5`, "/api/layers/sites");
  await map(p).click();
  const card = p.getByRole("complementary", { name: "Selected place" });
  await expect(card).toContainText(one.name);
  await expect(card).toContainText("Not checked yet.");
  await p.getByRole("button", { name: "Layers (1)" }).click();
  await p.getByRole("button", { name: "List" }).click();
  const dates = await p.getByRole("dialog").locator("tbody td:last-child").allInnerTexts();
  expect(dates).toContain("Not checked yet");
  expect(dates.filter((d) => !d.trim())).toEqual([]);
});

test("each layer keeps its own language and access choice, in the panel, the list and the address", async ({ page: p }) => {
  const layer = (n: string) => p.locator(".layer.on").filter({ hasText: n }), organizations = layer("Community organizations"), facilities = layer("Schools, clinics"), language = { name: "Language", exact: true };
  const open = async (q: string) => { await p.goto(`/explore?overlays=organizations,facilities${q}`); await expect(map(p)).toBeVisible(); await p.getByRole("button", { name: "Layers (2)" }).click(); await expect(p.locator(".layer.on [role=status]").filter({ hasText: /^\d/ })).toHaveCount(2); };
  await open("");
  const every = await facilities.getByRole("status").innerText(), before = await organizations.getByRole("status").innerText();
  await organizations.getByRole("combobox", language).selectOption({ label: "Korean" });
  await expect(organizations.getByRole("status")).not.toHaveText(before);
  await expect(facilities.getByRole("status")).toHaveText(every);
  const korean = await organizations.getByRole("status").innerText();
  await facilities.getByRole("combobox", { name: "Physical access" }).selectOption({ label: "Step-free" });
  await expect(facilities.getByRole("status")).not.toHaveText(every);
  expect([param(p, "organizations_language"), param(p, "facilities_access"), param(p, "facilities_language"), param(p, "organizations_access")]).toEqual(["ko", "yes", null, null]);
  const stepFree = await facilities.getByRole("status").innerText();
  await facilities.getByRole("button", { name: "List" }).click();
  await expect(p.getByRole("dialog")).toContainText(`${stepFree.split(" ")[0]} rows`);
  await p.keyboard.press("Escape");
  await p.reload();
  await p.getByRole("button", { name: "Layers (2)" }).click();
  await expect(organizations.getByRole("status")).toHaveText(korean);
  await expect(facilities.getByRole("status")).toHaveText(stepFree);
  await open("&language=ko"); // one setting for both
  await expect(organizations.getByRole("status")).toHaveText(korean);
  await expect(facilities.getByRole("combobox", language)).toHaveValue("ko");
  await expect(facilities.getByRole("status")).not.toHaveText(every);
  await p.getByRole("button", { name: "Reset layers" }).click();
  await expect.poll(() => new URL(p.url()).search).not.toMatch(/language|access|overlays/);
});

test("a link to city counties opens on the city, and choosing a county keeps the camera", async ({ page: p }) => {
  await p.goto("/explore");
  const state = await camera(p);
  await p.getByRole("button", { name: "NYC" }).click();
  await expect.poll(() => param(p, "at")).not.toBe(state);
  const city = param(p, "at");
  for (const [q, view] of [["county=36047", city], ["county=36081&compare=36047", city], ["county=36029", state], ["county=36047&compare=36029", state], ["county=36047&at=-77,42.5,7", "-77,42.5,7"]] as const) { await p.goto(`/explore?${q}`); expect(await camera(p), q).toBe(view); }
  await p.goto("/explore");
  await camera(p);
  await p.getByRole("combobox", { name: "County", exact: true }).selectOption({ label: "Kings" });
  await expect(p.getByRole("heading", { name: "Kings County", exact: true })).toBeVisible();
  await p.waitForTimeout(900);
  expect(param(p, "at")).toBe(state);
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

test("leaving in the middle of a camera move writes nothing to the next address", async ({ page: p }) => {
  let late = false;
  await p.route(/\/assets\/.*\.js$/, async (r) => { if (late) await new Promise((done) => setTimeout(done, 1000)); await r.continue(); });
  const main = p.getByRole("navigation", { name: "Main" }), move = async () => { await camera(p); late = true; await p.getByRole("button", { name: "NYC" }).click(); }; // Explore stays up until the next page has come
  const kept = async (path: RegExp) => { await expect(p).toHaveURL(path); await p.waitForTimeout(1500); expect(["at", "layer", "county", "year"].filter((k) => param(p, k)), p.url()).toEqual([]); };
  for (const [to, path] of [["Statewide report", /\/report/], ["Archive", /\/archive/], ["Analyze", /\/analyze/]] as const) { late = false; await p.goto("/explore"); await move(); await main.getByRole("link", { name: to }).click(); await kept(path); }
  late = false;
  await p.goto("/report");
  await main.getByRole("link", { name: "Explore" }).click();
  await move();
  await p.goBack();
  await kept(/\/report/);
  late = false;
  await p.goto("/explore");
  await camera(p);
  await p.keyboard.press("Control+k");
  await p.getByRole("combobox", { name: /Search counties/ }).fill("measuring glass");
  const hit = p.locator("#hits [role=option]").first();
  await hit.waitFor();
  await p.keyboard.press("Escape");
  await move();
  await p.keyboard.press("Control+k");
  await p.getByRole("combobox", { name: /Search counties/ }).fill("measuring glass");
  await hit.click();
  await kept(/\/archive\//);
});

test("a choice made by keyboard in the panel moves the focus to its heading, and the map keeps its own", async ({ page: p }) => {
  await p.goto("/explore");
  await camera(p);
  await p.getByRole("button", { name: "Table", exact: true }).click();
  await p.locator(".dock-body").getByRole("button", { name: "Wyoming" }).focus();
  await p.keyboard.press("Enter");
  await expect(p.getByRole("heading", { name: "Wyoming County", exact: true })).toBeFocused();
  expect(await p.evaluate(() => scrollY)).toBe(0);
  await p.keyboard.press("Tab");
  await expect(p.getByRole("button", { name: "Compare with Kings County" })).toBeFocused();
  await p.keyboard.press("Enter");
  await expect(p.getByRole("heading", { name: "Wyoming County and Kings County" })).toBeFocused();
  const box = (await map(p).boundingBox())!;
  await p.mouse.click(box.x + box.width * 0.45, box.y + box.height * 0.55);
  await expect(p.getByRole("heading", { name: "Wyoming County and Kings County" })).toBeHidden();
  await p.waitForTimeout(500);
  await expect(p.locator(".maplibregl-canvas")).toBeFocused();
});

test("a theme has one legend for every year", async ({ page: p }) => {
  await p.goto("/explore?layer=theme&theme=rent&county=36081&year=2014");
  const legend = p.locator(".stage-key .legend"), figure = p.locator(".evidence .figure").first();
  await expect(p.locator(".stage-key .scope")).toContainText("Rent burden, 30% of income or more, 2014");
  await expect(figure).toContainText("households");
  const colors = await legend.innerText(), first = await figure.innerText();
  await p.getByRole("button", { name: "Next snapshot" }).click();
  await expect(p.locator(".stage-key .scope")).toContainText("2016");
  await expect.poll(() => figure.innerText()).not.toBe(first);
  expect(await legend.innerText()).toBe(colors);
});

test("a theme’s file and analysis hold the figures that Explore shows", async ({ page: p }) => {
  await p.goto("/explore?layer=theme&theme=rent&county=36081&year=2016");
  const figure = p.locator(".evidence .figure").first();
  await expect(figure).toContainText("households");
  const [, share, matched, of] = (await figure.innerText()).match(/^([\d.]+%)[^]* ([\d,]+) of ([\d,]+) households/)!;
  const [file] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "Download selected data" }).click()]), rows = readFileSync(await file.path(), "utf8");
  expect(rows).toContain("Snapshot,2016");
  expect(rows).toMatch(new RegExp(`^Queens,.*,${matched!.replaceAll(",", "")},${of!.replaceAll(",", "")},`, "m"));
  await p.getByRole("link", { name: "Build an analysis" }).click();
  await expect(p.locator(".headline")).toContainText(`${matched} of ${of} households`);
  await expect(p.locator(".headline .big")).toHaveText(share!);
});

test("Explore prints on two sheets, with the whole map, its legend and the synthetic label", async ({ page: p }) => {
  for (const [what, q] of [["two counties", "county=36081&compare=36047"], ["the table", ""], ["a theme", "layer=theme&theme=rent"], ["heat", "layer=heat"]] as const) {
    await p.goto(`/explore?${q}`);
    await expect(map(p)).toBeVisible();
    if (what === "the table") await p.getByRole("button", { name: "Table", exact: true }).click();
    await expect(p.locator(".dock-body :is(.evidence h2, table)").first()).toBeVisible();
    await p.waitForTimeout(400);
    for (const format of ["Letter", "A4"]) expect((await p.pdf({ format })).toString("latin1").match(/\/Type\s*\/Page[^s]/g)!.length, `${what} on ${format}`).toBeLessThanOrEqual(2);
    await p.emulateMedia({ media: "print" });
    const paper = p.locator(".paper"), drawing = (await paper.locator("svg").boundingBox())!;
    await expect(paper.locator(".counties path")).toHaveCount(62);
    expect(drawing.x + drawing.width, "an A4 page is 180 mm wide inside its margins").toBeLessThan(680);
    await expect(paper).toContainText(what === "a theme" ? "Rent burden, 30% of income or more, 2024" : "Sample AAPI share of residents, 2024");
    await expect(paper.locator(".legend")).toBeVisible();
    await expect(paper).toContainText("Synthetic data.");
    expect(await p.locator(".explore").locator(".btn:visible, .seg:visible, select:visible, input:visible, .stage-map:visible").count(), `controls on paper, ${what}`).toBe(0);
    await p.emulateMedia({ media: null });
  }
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
