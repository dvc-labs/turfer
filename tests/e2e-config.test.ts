// The end-to-end tests run in the three engines of today's browsers.
import { describe, expect, it } from "vitest";
import config from "../playwright.config.ts";

describe("Playwright", () => {
  it("opens the pages in Chromium, Firefox and WebKit", () => {
    expect(config.projects?.map((project) => project.name)).toEqual(["chromium", "firefox", "webkit"]);
  });
});
