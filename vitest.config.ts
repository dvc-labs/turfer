import { configDefaults, defineConfig } from "vitest/config";

// The image tests need Docker and build images, so they are a project of
// their own. They also need the Postgres of the database tests.
const imageTests = ["tests/image.test.ts", "tests/backup.test.ts"];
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
          exclude: [...configDefaults.exclude, ...imageTests, databaseTests],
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
        // Both files make databases with the real roles, as the database
        // tests do, so they run one by one too.
        test: {
          name: "image",
          include: imageTests,
          fileParallelism: false,
          testTimeout: 60_000,
          hookTimeout: 600_000,
        },
      },
    ],
  },
});
