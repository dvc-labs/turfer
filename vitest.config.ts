import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["tests/**/*.test.ts", "{apps,packages}/*/src/**/*.test.ts"],
    // The lint tests load the whole ESLint setup.
    testTimeout: 30_000,
  },
});
