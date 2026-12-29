import { defineConfig } from "@playwright/test";

/** Every worker starts its own guarded service on its own copy of the small dataset, so tests can publish and reset freely.
 *  Traces and video stay off, because either could record the demo key. */
export default defineConfig({
  testDir: "e2e", fullyParallel: true, workers: 5, retries: 0, timeout: 45_000, expect: { timeout: 8_000 },
  reporter: [["list"]], outputDir: "test-results",
  use: { channel: process.env.PW_CHANNEL ?? "chrome", ignoreHTTPSErrors: true, viewport: { width: 1440, height: 900 }, actionTimeout: 10_000, trace: "off", video: "off", screenshot: "off" },
});
