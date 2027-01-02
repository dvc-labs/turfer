import { configDefaults, defineConfig } from "vitest/config";

// The image tests need Docker and build images, so they are a project of
// their own. They also need the Postgres of the database tests.
const imageTests = ["tests/image.test.ts", "tests/backup.test.ts"];
// The memory of the app under its heaviest work, in the image: minutes long,
// so it runs every week in CI and not on every pull request.
const memoryTests = ["tests/memory.test.ts"];
// The database tests need a Postgres of their own: see postgres-test in
// compose.dev.yml. Roles belong to the whole Postgres, so the files run one
// by one.
const databaseTests = "tests/database/**/*.test.ts";

export default defineConfig({
  test: {
    // The server serves the web app as Vite builds it: built once, before
    // every project, for the server tests and the start of the real server.
    globalSetup: ["tests/build-web.ts"],
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/**/*.test.ts", "{apps,packages}/*/src/**/*.test.ts"],
          exclude: [...configDefaults.exclude, ...imageTests, ...memoryTests, databaseTests],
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
      {
        test: {
          name: "memory",
          include: memoryTests,
          fileParallelism: false,
          testTimeout: 600_000,
          hookTimeout: 600_000,
        },
      },
    ],
  },
});
