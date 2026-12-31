import type { Page } from "@playwright/test";
import { expect, test } from "./base";

async function publish(p: Page) {
  await p.goto("/staff/review");
  await p.getByRole("button", { name: "Load sample update" }).click();
  await p.getByLabel(/I reviewed the quarantined rows/).click();
  await p.getByRole("button", { name: "Publish to demo" }).click();
  await p.getByRole("dialog").getByRole("button", { name: "Publish to demo" }).click();
  await expect(p.getByText("Release 2 is published.")).toBeVisible();
}
/** The length a bar is set to, in percent of its track. Bars slide, so the drawn width lags behind. */
const share = (p: Page, county: string) => p.locator("#change figure .bars li").filter({ hasText: county }).locator(".bar-fill").evaluate((e) => parseFloat((e as HTMLElement).style.width));

test("a report open in a second window follows a publication, and no bar shrinks because of it", async ({ page: staff }) => {
  const reader = await staff.context().newPage();
  await reader.goto("/report");
  await reader.getByRole("button", { name: "Share", exact: true }).click();
  await expect(reader.locator("#change figure .bars")).toContainText("25.0%");
  const before = { queens: await share(reader, "Queens"), kings: await share(reader, "Kings") };
  await publish(staff);
  // Nobody touches the reader's window.
  await expect(reader.locator("#change figure .bars")).toContainText("25.5%");
  await expect(reader.locator("#summary")).toContainText("2,068,978");
  expect(await share(reader, "Queens")).toBeGreaterThan(before.queens);
  expect(await share(reader, "Kings")).toBeCloseTo(before.kings, 5);
  await staff.getByRole("button", { name: "Reset demo" }).click();
  await staff.getByRole("dialog").getByRole("button", { name: "Reset everything" }).click();
  await expect(reader.locator("#change figure .bars")).toContainText("25.0%");
});

test("a pressed choice stays readable under the pointer", async ({ page: p }) => {
  await p.goto("/report");
  const on = p.locator('.seg button[aria-pressed="true"]').first();
  await on.hover();
  expect(await on.evaluate((e) => [getComputedStyle(e).color, getComputedStyle(e).backgroundColor])).toEqual(["rgb(255, 255, 255)", "rgb(0, 0, 0)"]);
});
