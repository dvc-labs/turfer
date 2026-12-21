// The overview of the shared blocks exists for the tests and for work on
// this machine. The server never shows it: it is not in the build that the
// server serves, not in the image, and no address of the server answers
// with it.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { buildApp } from "../../apps/server/src/app.ts";
import { createLogger } from "../../apps/server/src/logger.ts";
import { testConfig } from "../config-fixture.ts";

const web = new URL("../../apps/web/", import.meta.url);

describe("the overview of the shared blocks", () => {
  it("is a page of its own, next to the web app", () => {
    expect(existsSync(new URL("gallery/index.html", web))).toBe(true);
    expect(readFileSync(new URL("gallery/gallery.ts", web), "utf8")).toContain("renderPage(");
  });

  it("is not in the build that the server serves", () => {
    const build = new URL("dist/", web);
    const files = readdirSync(build, { recursive: true, encoding: "utf8" });

    expect(files.filter((name) => name.endsWith(".html"))).toEqual(["index.html"]);
    expect(files.filter((name) => /gallery/i.test(name))).toEqual([]);
    for (const name of files.filter((file) => file.endsWith(".js"))) {
      // The title of the overview, which only its own code holds.
      expect(readFileSync(new URL(name, build), "utf8"), name).not.toContain("Elke bouwsteen van Turfer");
    }
  });

  it("is not copied into the image", () => {
    expect(readFileSync(new URL("../../Dockerfile", import.meta.url), "utf8")).not.toMatch(/gallery/i);
  });

  // Outside /app an address with nothing is a 404; under /app it is the page
  // of the app, which shows its not-found screen.
  it.each([
    ["/gallery", 404],
    ["/gallery/", 404],
    ["/gallery/index.html", 404],
    ["/app/gallery", 200],
    ["/assets/gallery.js", 404],
  ])("is not what the server answers at %s", async (address, status) => {
    const app = buildApp({ logger: createLogger({ write: () => undefined }), config: testConfig() });
    const response = await app.inject({ method: "GET", url: address });
    await app.close();

    expect(response.statusCode).toBe(status);
    expect(response.body).not.toContain("gallery");
    expect(response.body).not.toContain("Elke bouwsteen van Turfer");
  });
});
