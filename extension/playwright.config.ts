import { defineConfig } from "@playwright/test";

export default defineConfig({
  testDir: "./tests",
  testMatch: "**/*.spec.ts",
  testIgnore: [
    "**/unit/**",
    "**/integration/**",
    "**/contract/**",
    "**/live/**",
    ...(process.env.MYSPACE_ACCEPTANCE === "1" ? [] : ["**/acceptance/**"]),
  ],
  timeout: 30_000,
  expect: {
    timeout: 8_000,
  },
  // Each test launches its own browser with a fresh profile, so spec files can run side by side.
  fullyParallel: false,
  workers: 4,
  retries: 0,
  outputDir: "test-results/playwright",
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-report", open: "never" }],
  ],
  use: {
    headless: true,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: {
    command: "node tests/fixtures/server.mjs",
    url: "http://127.0.0.1:4173/health",
    reuseExistingServer: true,
    timeout: 10_000,
  },
});
