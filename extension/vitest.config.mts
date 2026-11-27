import { defineConfig } from "vitest/config";

export default defineConfig({
  // Unit tests exercise the test build, which recognises local fixture pages.
  define: {
    __ALTVIEW_TEST_BUILD__: "true",
  },
  test: {
    environment: "jsdom",
    globals: true,
    include: ["tests/**/*.test.ts"],
    coverage: {
      reporter: ["text", "html"],
    },
  },
});
