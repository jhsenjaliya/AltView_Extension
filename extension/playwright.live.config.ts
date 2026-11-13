import { defineConfig } from "@playwright/test";
import config from "./playwright.config";

export default defineConfig({
  ...config,
  testDir: "./tests/live",
  webServer: [],
  outputDir: "test-results/google-live",
  reporter: [
    ["list"],
    ["html", { outputFolder: "playwright-live-report", open: "never" }],
  ],
});
