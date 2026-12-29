import react from "@vitejs/plugin-react";
import { defineConfig } from "vitest/config";

// There is no development server on purpose: the only listener is the guarded Python service.
export default defineConfig({
  plugins: [react()],
  build: { sourcemap: false, assetsInlineLimit: 0, chunkSizeWarningLimit: 1200, modulePreload: { polyfill: false } },
  test: { include: ["src/**/*.test.ts"] },
});
