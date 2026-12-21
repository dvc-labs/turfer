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

  // The server starts only on a database with its migrations: e2e/server.ts
  // makes one, and drops it when Playwright stops the server.
  it("starts the server on a database of its own, and stops it gently", () => {
    const server = Array.isArray(config.webServer) ? config.webServer[0] : config.webServer;

    expect(server?.command).toBe("npm run build && node e2e/server.ts");
    expect(server?.env).not.toHaveProperty("DATABASE_URL");
    expect(server?.env).not.toHaveProperty("AUTH_DATABASE_URL");
    expect(server?.gracefulShutdown).toEqual({ signal: "SIGTERM", timeout: 10_000 });
  });

  // The overview of the shared blocks is not a page of Turfer's server.
  it("serves the overview of the blocks from a server of its own", () => {
    const servers = Array.isArray(config.webServer) ? config.webServer : [];

    expect(servers.map((server) => server.command)).toEqual(["npm run build && node e2e/server.ts", "node e2e/gallery-server.ts"]);
    expect(new URL(servers[1]?.url ?? "").port).not.toBe(new URL(servers[0]?.url ?? "").port);
    expect(servers[1]?.gracefulShutdown).toEqual({ signal: "SIGTERM", timeout: 10_000 });
  });
});
