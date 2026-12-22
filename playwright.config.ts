import { defineConfig, devices } from "@playwright/test";

const BASE_URL = process.env.APP_URL ?? "http://localhost:4104";

/** Runs against a production build: `npm run build && npm run test:e2e`. */
export default defineConfig({
  testDir: "tests/e2e",
  forbidOnly: Boolean(process.env.CI),
  retries: 0,
  workers: 2,
  reporter: process.env.CI ? [["github"], ["list"]] : "list",
  use: { ...devices["Desktop Chrome"], baseURL: BASE_URL, viewport: { width: 1440, height: 900 }, trace: "retain-on-failure" },
  webServer: { command: "npm start", url: `${BASE_URL}/api/health`, reuseExistingServer: !process.env.CI },
});
