// The end-to-end tests run in the three engines of today's browsers.
import { describe, expect, it } from "vitest";
import config from "../playwright.config.ts";

describe("Playwright", () => {
  it("opens the pages in Chromium, Firefox and WebKit", () => {
    expect(config.projects?.map((project) => project.name).slice(0, 3)).toEqual(["chromium", "firefox", "webkit"]);
  });

  // Phones are held upright and turned sideways; the iPhone SE is the
  // smallest screen still in use.
  it("also opens them on phones, upright and sideways", () => {
    expect(config.projects?.map((project) => project.name).slice(3)).toEqual([
      "iphone",
      "iphone-landscape",
      "iphone-se",
      "iphone-se-landscape",
      "android",
      "android-landscape",
    ]);
  });
});
