import { configDefaults, defineConfig } from "vitest/config";

// The image test needs Docker and builds an image, so it is a project of its own.
const imageTest = "tests/image.test.ts";
// The database tests need a Postgres of their own: see postgres-test in
// compose.dev.yml. Roles belong to the whole Postgres, so the files run one
// by one.
const databaseTests = "tests/database/**/*.test.ts";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          // The server tests serve the web app as Vite builds it.
          globalSetup: ["tests/build-web.ts"],
          include: ["tests/**/*.test.ts", "{apps,packages}/*/src/**/*.test.ts"],
          exclude: [...configDefaults.exclude, imageTest, databaseTests],
          // The lint tests load the whole ESLint setup.
          testTimeout: 30_000,
        },
      },
      {
        test: {
          name: "database",
          include: [databaseTests],
          fileParallelism: false,
          testTimeout: 60_000,
          hookTimeout: 60_000,
        },
      },
      {
        test: { name: "image", include: [imageTest], testTimeout: 60_000, hookTimeout: 600_000 },
      },
    ],
  },
});
