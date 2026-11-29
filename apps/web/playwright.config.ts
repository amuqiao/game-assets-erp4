// Layout checks (ADR-0037 §1): the few things jsdom cannot see — the sticky table header, horizontal overflow and
// column resizing — checked in a real Chromium against the Vite dev server, with the api answered by the same typed
// fixtures as the jsdom tests (route fulfilment, no running api). Run by `pnpm verify:full`.
import { defineConfig, devices } from "@playwright/test";

const PORT = 5490;

export default defineConfig({
  testDir: "test/layout",
  testMatch: "*.spec.ts",
  fullyParallel: true,
  forbidOnly: true,
  reporter: "line",
  use: { ...devices["Desktop Chrome"], baseURL: `http://127.0.0.1:${PORT}`, viewport: { width: 1280, height: 800 } },
  webServer: {
    command: `node node_modules/vite/bin/vite.js --port ${PORT} --strictPort`,
    url: `http://127.0.0.1:${PORT}`,
    reuseExistingServer: false,
    // The proxy target is never reached: every /api request is fulfilled by the test.
    env: {
      ERP4_WEB_PORT: String(PORT),
      ERP4_API_URL: "http://127.0.0.1:9",
      ERP4_VITE_CACHE_DIR: "node_modules/.vite-layout",
    },
  },
});
