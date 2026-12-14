import { configDefaults, defineConfig } from "vitest/config";

// The image test needs Docker and builds an image, so it is a project of its own.
const imageTest = "tests/image.test.ts";

export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: "unit",
          include: ["tests/**/*.test.ts", "{apps,packages}/*/src/**/*.test.ts"],
          exclude: [...configDefaults.exclude, imageTest],
          // The lint tests load the whole ESLint setup.
          testTimeout: 30_000,
        },
      },
      {
        test: { name: "image", include: [imageTest], testTimeout: 60_000, hookTimeout: 600_000 },
      },
    ],
  },
});
