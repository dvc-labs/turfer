import { createHash } from "node:crypto";
import { type AddressInfo, connect } from "node:net";
import { readFileSync } from "node:fs";
import { buildHeader, buildMeta, buildName, themes } from "@turfer/core";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp, type App } from "../apps/server/src/app.ts";
import { testConfig } from "./config-fixture.ts";
import { createLogger } from "../apps/server/src/logger.ts";
import { registrationBounds } from "../apps/server/src/auth/sign-up.ts";

const fontFolder = new URL("../apps/web/src/assets/fonts/", import.meta.url);

let app: App | undefined;
let lines: string[] = [];

function start(options: Pick<Parameters<typeof buildApp>[0], "readRegistration"> = {}) {
  lines = [];
  app = buildApp({ logger: createLogger({ write: (line) => void lines.push(line) }), config: testConfig(), ...options });
  return app;
}

afterEach(async () => {
  await app?.close();
  app = undefined;
});

const get = (url: string, headers: Record<string, string> = {}) =>
  start().inject({ method: "GET", url, headers });

// Every link to a file under /assets/ in a text.
const assetLinks = (text: string) => [...text.matchAll(/\/assets\/[\w.-]+/g)].map(([link]) => link);

// The page that the web app built, and its inline script.
async function page() {
  const response = await get("/");
  const inline = [...response.body.matchAll(/<script>([\s\S]*?)<\/script[^>]*>/gi)].map(([, code = ""]) => code);
  return { response, body: response.body, inline };
}

function directivesOf(policy: string) {
  return new Map(
    policy.split(";").map((part) => {
      const [name = "", ...values] = part.trim().split(/\s+/);
      return [name, values] as const;
    }),
  );
}

// The page names its build, and every answer names the same one, so that a
// tab that loaded another build knows it runs older code (apps/web/src/
// build.ts). Each build gets a new name.
describe("the name of the build", () => {
  it.each(["/", "/app/rides", "/healthz", "/v1/session", "/no-such-page"])("is on every answer, such as %s, the one the page carries", async (url) => {
    const page = (await get("/")).body;
    const named = new RegExp(`<meta name="${buildMeta}" content="([^"]+)"`).exec(page)?.[1];

    expect(named).toMatch(buildName);
    expect((await get(url)).headers[buildHeader]).toBe(named);
  });

  it("is on a refusal too, such as a write from another site", async () => {
    const answer = await start().inject({ method: "POST", url: "/v1/auth/sign-out", headers: { origin: "https://elsewhere.example" } });

    expect(answer.statusCode).toBe(403);
    expect(answer.headers[buildHeader]).toMatch(buildName);
  });
});

describe("security headers", () => {
  it.each(["/", "/healthz", "/no-such-page"])("are on every response, such as %s", async (url) => {
    const { headers } = await get(url);

    expect(headers["content-security-policy"]).toBeDefined();
    // Every name under the domain serves HTTPS; no preload, which browsers
    // are slow to forget.
    expect(headers["strict-transport-security"]).toBe("max-age=31536000; includeSubDomains");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(headers["x-robots-tag"]).toBe("noindex");
  });

  it("allow only this site, and only the one inline script by its hash", async () => {
    const { response, inline } = await page();
    const policy = String(response.headers["content-security-policy"]);
    const directives = directivesOf(policy);
    const hash = createHash("sha256").update(inline[0] ?? "").digest("base64");

    expect(directives.get("default-src")).toEqual(["'none'"]);
    expect(directives.get("script-src")).toEqual(["'self'", `'sha256-${hash}'`]);
    expect(directives.get("font-src")).toEqual(["'self'"]);
    expect(directives.get("style-src")).toEqual(["'self'"]);
    expect(directives.get("frame-ancestors")).toEqual(["'none'"]);
    expect(directives.get("base-uri")).toEqual(["'none'"]);
    expect(directives.get("form-action")).toEqual(["'none'"]);
    // The web app asks its own API, and nothing else.
    expect(directives.get("connect-src")).toEqual(["'self'"]);
    expect(policy).not.toContain("unsafe");
    expect(policy).not.toMatch(/https?:|\*/);
  });

  it("do not tell which server software answers", async () => {
    const { headers } = await get("/");

    expect(headers["x-powered-by"]).toBeUndefined();
    expect(headers["server"]).toBeUndefined();
  });
});

describe("the page of the app", () => {
  it("is the same page at /app, never cached, because it depends on who is signed in", async () => {
    const response = await get("/app");

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(response.body).toBe((await page()).body);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  // The web app picks the screen from the address, so that a reload or a link
  // shows the same screen. An address it does not know gets its own
  // not-found screen there.
  it.each(["/app/rides", "/app/rides/new", "/app/stats", "/app/does-not-exist", "/app/Rides", "/app/a/b/c", "/app/rides?month=2026-12"])(
    "is the same page at %s, never cached",
    async (url) => {
      const appPage = (await get("/app")).body;
      const response = await get(url);

      expect(response.statusCode).toBe(200);
      expect(response.headers["content-type"]).toBe("text/html; charset=utf-8");
      expect(response.body).toBe(appPage);
      expect(response.headers["cache-control"]).toBe("no-store");
    },
  );

  it("answers HEAD as GET at an address under /app", async () => {
    const response = await start().inject({ method: "HEAD", url: "/app/rides" });

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("text/html; charset=utf-8");
  });

  // An address has no slash at its end: one address per screen.
  it.each([
    ["/app/", "/app"],
    ["/app/?error=account_not_allowed", "/app?error=account_not_allowed"],
    ["/app/rides/", "/app/rides"],
    ["/app/rides/new/?month=2026-12&day=1", "/app/rides/new?month=2026-12&day=1"],
    ["/app//", "/app"],
    ["/app/rides///", "/app/rides"],
  ])("sends %s on to %s for good", async (url, location) => {
    const response = await get(url);

    expect(response.statusCode).toBe(301);
    expect(response.headers.location).toBe(location);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  // The address it sends on to always starts with /app, so never at another
  // site, also not as //host, which a browser reads as another site.
  it.each(["/app//example.com/", "/app/%2F%2Fexample.com/", "/app/\\example.com/"])(
    "keeps %s on this site",
    async (url) => {
      const response = await get(url);
      const location = String(response.headers.location);

      expect(response.statusCode).toBe(301);
      expect(location).toMatch(/^\/app(\/|\?|$)/);
      expect(new URL(location, "https://turfer.test").origin).toBe("https://turfer.test");
    },
  );

  // A browser takes the dots out of an address before it asks, and so does
  // the test client; on the socket they reach the server as they are.
  it("keeps an address with dots in it on this site", async () => {
    const server = start();
    await server.listen({ port: 0, host: "127.0.0.1" });
    const { port } = server.server.address() as AddressInfo;

    const answer = await new Promise<string>((resolve, reject) => {
      const socket = connect(port, "127.0.0.1", () =>
        socket.write("GET /app/..//example.com/ HTTP/1.1\r\nHost: turfer.test\r\nConnection: close\r\n\r\n"),
      );
      let received = "";
      socket.on("data", (chunk) => (received += chunk.toString()));
      socket.on("close", () => resolve(received));
      socket.on("error", reject);
    });
    const [head = ""] = answer.split("\r\n\r\n");
    const location = /^location: (.*)$/im.exec(head)?.[1] ?? "";

    expect(head).toMatch(/^HTTP\/1\.1 301 /);
    expect(location).toBe("/app/..//example.com");
    expect(new URL(location, "https://turfer.test").origin).toBe("https://turfer.test");
  });

  it("answers nothing but GET and HEAD under /app", async () => {
    const origin = new URL(testConfig().APP_URL).origin;
    const response = await start().inject({ method: "POST", url: "/app/rides", headers: { origin } });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({ code: "not_found" });
  });
});

// Any other address of the site that has nothing: the same page, which shows
// its not-found screen, with 404 so that no search engine or link checker
// takes it for a page.
describe("an address that has nothing", () => {
  it.each(["/nope", "/App", "/apple", "/index.html", "/healthz/", "/gallery", "/nope/?x=1"])("is the page with 404 at %s", async (url) => {
    const appPage = (await get("/app")).body;
    const response = await get(url);

    expect(response.statusCode).toBe(404);
    expect(response.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(response.body).toBe(appPage);
    expect(response.headers["cache-control"]).toBe("no-store");
    expect(response.headers["content-security-policy"]).toContain("default-src");
  });

  it("is the page with 404 for HEAD too", async () => {
    const response = await start().inject({ method: "HEAD", url: "/nope" });

    expect(response.statusCode).toBe(404);
    expect(response.headers["content-type"]).toBe("text/html; charset=utf-8");
  });

  // The API, the files of the page and every other method answer as the API
  // does: with a code, never a page.
  it.each([
    ["GET", "/v1"],
    ["GET", "/v1/anything"],
    ["GET", "/V1/anything"],
    ["GET", "/v1/auth/callback/unknown"],
    ["GET", "/assets/missing.js"],
    ["POST", "/nope"],
    ["PUT", "/app"],
    ["DELETE", "/"],
  ])("is a code for %s %s", async (method, url) => {
    // With the site's own origin, so that a write gets past that check.
    const origin = new URL(testConfig().APP_URL).origin;
    const response = await start().inject({ method: method as "GET", url, headers: { origin } });

    expect(response.statusCode).toBe(404);
    expect(response.headers["content-type"]).toMatch(/^application\/json/);
    expect(response.json()).toEqual({ code: "not_found" });
  });
});

describe("the coming-soon page", () => {
  it("is Dutch HTML that search engines leave alone", async () => {
    const { response, body } = await page();

    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(body).toMatch(/^<!doctype html>/i);
    expect(body).toContain('<html lang="nl">');
    expect(body).toContain('<meta name="robots" content="noindex">');
  });

  // The page names its script and its stylesheet by their hash, and the
  // server knows the files of its own version only. A copy kept after a
  // rollout would ask for files that are gone, and show an empty page. So a
  // browser asks at every visit whether its copy still holds.
  it("is asked for again at every visit, so nobody keeps the page of an older version", async () => {
    expect((await get("/")).headers["cache-control"]).toBe("no-cache");
  });

  it("has one inline script, which only sets the theme, and no inline style", async () => {
    const { body, inline } = await page();

    expect(inline).toHaveLength(1);
    expect(inline[0]).toContain("dataset.theme");
    expect(body).not.toMatch(/<style|\sstyle=/i);
    for (const [tag] of body.matchAll(/<script\b[^>]*\bsrc=[^>]*>/g)) {
      expect(tag).toMatch(/type="module"/);
    }
  });

  it("links only to files of this site", async () => {
    const { body } = await page();

    expect(body).not.toMatch(/(src|href)="(?!\/)/);
  });

  it("preloads one font only: the title, above the fold", async () => {
    const { body } = await page();
    const preloads = [...body.matchAll(/<link rel="preload"[^>]*>/g)].map(([tag]) => tag);

    expect(preloads).toHaveLength(1);
    expect(preloads[0]).toMatch(/href="\/assets\/barlow-condensed-700-[\w-]{8}\.woff2"/);
    expect(preloads[0]).toContain('as="font"');
    expect(preloads[0]).toContain('type="font/woff2"');
    // Fonts are always fetched in CORS mode, so the preload has to be too.
    expect(preloads[0]).toContain("crossorigin");
  });
});

describe("the stylesheet", () => {
  async function stylesheet() {
    const link = assetLinks((await page()).body).find((asset) => asset.endsWith(".css"));
    if (link === undefined) {
      throw new Error("The page links no stylesheet");
    }
    return { link, response: await app!.inject({ method: "GET", url: link }) };
  }

  it("is served with a hash in its name and kept for a year", async () => {
    const { link, response } = await stylesheet();

    expect(link).toMatch(/^\/assets\/[\w-]+-[\w-]{8}\.css$/);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("text/css; charset=utf-8");
    expect(response.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
  });

  it("declares every font with font-display: swap", async () => {
    const { body } = (await stylesheet()).response;
    const faces = body.match(/@font-face\s*{[^}]*}/g) ?? [];

    expect(faces).toHaveLength(7);
    for (const face of faces) {
      expect(face).toMatch(/font-display:\s*swap/);
      expect(face).toMatch(/src:\s*url\("?\/assets\/barlow[\w-]*-[\w-]{8}\.woff2"?\)\s*format\("woff2"\)/);
    }
  });

  it("uses Barlow Condensed for titles and Barlow for text", async () => {
    const { body } = (await stylesheet()).response;

    expect(body).toMatch(/font-family:\s*"?Barlow Condensed"?/);
    expect(body).toMatch(/font-family:\s*"?Barlow"?[,;}]/);
  });

  it("keeps its colours in the variables of the themes", async () => {
    const { body } = (await stylesheet()).response;
    // Every rule but the themes and the rules that hold only variables, such
    // as ::backdrop. Split by hand: the minified file has no nested rules
    // except inside @media, whose last block is the rule itself.
    const outsideThemes = body
      .split("}")
      .filter((rule) => {
        const open = rule.lastIndexOf("{");
        const selector = rule.slice(0, open).split("{").at(-1)?.trim() ?? "";
        const declarations = rule.slice(open + 1).split(";").map((part) => part.trim()).filter(Boolean);
        return !selector.startsWith(":root") && !declarations.every((part) => part.startsWith("--"));
      })
      .join("}");

    for (const theme of themes) {
      expect(body, theme).toMatch(new RegExp(`\\[data-theme="?${theme}"?\\][^{]*\\{[^}]*--[\\w-]+:\\s*#`));
    }
    expect(outsideThemes).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});

describe("the fonts", () => {
  it("are served from this site, as they are in the repository, for a year", async () => {
    const css = assetLinks((await page()).body).find((asset) => asset.endsWith(".css")) ?? "";
    const links = assetLinks((await app!.inject({ method: "GET", url: css })).body).filter((link) =>
      link.endsWith(".woff2"),
    );

    expect(links).toHaveLength(7);
    for (const link of links) {
      const [, name = ""] = /^\/assets\/([a-z0-9-]+?)-[\w-]{8}\.woff2$/.exec(link) ?? [];
      const file = readFileSync(new URL(`${name}.woff2`, fontFolder));
      const font = await app!.inject({ method: "GET", url: link });

      expect(font.statusCode).toBe(200);
      expect(font.headers["content-type"]).toBe("font/woff2");
      expect(font.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
      expect(font.rawPayload.equals(file)).toBe(true);
    }
  });

  it.each([
    "/assets/barlow-400-00000000.woff2",
    "/assets/barlow-400.woff2",
    "/assets/OFL.txt",
    "/assets/..%2findex.html",
    "/assets/..%2f..%2fserver%2fsrc%2fconfig.ts",
  ])("are not served under another name, such as %s", async (url) => {
    const { statusCode, headers } = await get(url);

    expect(statusCode).toBe(404);
    expect(headers["cache-control"]).toBe("no-store");
  });
});

describe("/healthz", () => {
  it("answers that the server is up, and is never cached", async () => {
    const { statusCode, headers, body } = await get("/healthz");

    expect(statusCode).toBe(200);
    expect(JSON.parse(body)).toEqual({ status: "ok" });
    expect(headers["cache-control"]).toBe("no-store");
  });

  // The health check asks every 10 seconds: two lines each were 17,280 a
  // day, and pushed what really happened out of a log of 3 × 10 MB within
  // days. Docker and Turfer Monitor show whether the server is up.
  it("writes nothing in the log, while any other request still does", async () => {
    const server = start();
    await server.inject({ method: "GET", url: "/healthz" });
    expect(lines).toEqual([]);

    await server.inject({ method: "GET", url: "/v1/session" });
    expect(lines.map((line) => (JSON.parse(line) as { msg?: string }).msg)).toEqual(expect.arrayContaining(["incoming request", "request completed"]));
  });

  // A registration writes one line of its own (sign-up.ts), and a full
  // budget one line a minute. Fastify's two lines for every request came on
  // top: 100 registrations that a full budget refused wrote 201 lines (L1 of
  // the second external review of turfer#114). The route of registration
  // writes from warn up, so the lines of its own stay, and any other route
  // keeps its two.
  it("writes for registrations only their own lines: one each, and one for a full budget", async () => {
    let open = () => undefined as void;
    const held = new Promise<"closed">((resolve) => (open = () => resolve("closed")));
    const server = start({ readRegistration: () => held });
    const register = () =>
      server.inject({
        method: "POST",
        url: "/v1/auth/sign-up/email",
        headers: { origin: testConfig().APP_URL, "content-type": "application/json" },
        payload: { email: "a.turfer@example.test", password: "an invented password", locale: "nl", accepted_terms: true, at_least_13: true },
      });

    // Two read the setting, which waits, and eight wait for their place.
    const placed = Array.from({ length: registrationBounds.atOnce + registrationBounds.waiting }, register);
    await new Promise((resolve) => setTimeout(resolve, 50));
    const refused = await Promise.all(Array.from({ length: 100 }, register));
    expect(refused.map((response) => response.statusCode)).toEqual(Array.from({ length: 100 }, () => 503));
    open();
    expect((await Promise.all(placed)).map((response) => response.statusCode)).toEqual(Array.from({ length: placed.length }, () => 200));

    const written = lines.map((line) => JSON.parse(line) as { event?: string; outcome?: string; msg?: string });
    expect(written).toHaveLength(placed.length + 1);
    expect(written.every((line) => line.event === "registration")).toBe(true);
    expect(written.filter((line) => line.outcome === "server_busy")).toHaveLength(1);
    expect(written.filter((line) => line.outcome === "refused_closed")).toHaveLength(placed.length);

    lines.length = 0;
    await server.inject({ method: "GET", url: "/v1/session" });
    expect(lines.map((line) => (JSON.parse(line) as { msg?: string }).msg)).toEqual(expect.arrayContaining(["incoming request", "request completed"]));
  });
});

describe("anything else", () => {
  it("is never cached", async () => {
    const { statusCode, headers } = await get("/v1/anything");

    expect(statusCode).toBe(404);
    expect(headers["cache-control"]).toBe("no-store");
  });
});

describe("request logs", () => {
  // Made-up values, assembled at runtime where they would look like a key.
  const hidden = ["not", "for", "logs"].join("-");

  it("mask cookies, authorization headers and e-mail addresses in the address", async () => {
    await get("/no-such-page?address=jan.peeters%40example.com&token=" + hidden, {
      cookie: `__Host-session=${hidden}`,
      authorization: `Bearer ${hidden}`,
    });
    const output = lines.join("");

    expect(output).not.toBe("");
    expect(output).not.toContain(hidden);
    expect(output).not.toContain("jan.peeters");
  });
});

// Fastify answers some requests before any route or hook sees them. Those
// answers too carry a code only, the security headers and no-store.
describe("a request the server cannot read", () => {
  it.each([
    ["an address that is not valid", "/%zz"],
    ["an address that is not valid under a route", "/assets/%zz"],
    ["a name that is far too long", `/assets/${"a".repeat(300)}`],
  ])("answers %s with a code, the headers and no-store", async (_name, url) => {
    const response = await get(url);

    expect(response.statusCode).toBeGreaterThanOrEqual(400);
    expect(response.statusCode).toBeLessThan(500);
    expect(response.json()).toEqual({ code: "bad_request" });
    expect(response.body).not.toContain("FST_");
    expect(response.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(response.headers["x-content-type-options"]).toBe("nosniff");
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  // Node refuses these before Fastify has a request at all.
  it.each([
    ["a broken header", "GET / HTTP/1.1\r\nHost: x\r\nBroken Header\r\n\r\n", 400],
    ["headers that are far too large", `GET /${"a".repeat(20_000)} HTTP/1.1\r\nHost: x\r\n\r\n`, 431],
  ])("answers %s on the socket with a code, nosniff and no-store", async (_name, text, status) => {
    const server = start();
    await server.listen({ port: 0, host: "127.0.0.1" });
    const { port } = server.server.address() as AddressInfo;

    const answer = await new Promise<string>((resolve, reject) => {
      const socket = connect(port, "127.0.0.1", () => socket.write(text));
      let received = "";
      socket.on("data", (chunk) => (received += chunk.toString()));
      socket.on("close", () => resolve(received));
      socket.on("error", reject);
    });
    const [head = "", body = ""] = answer.split("\r\n\r\n");

    expect(head).toMatch(new RegExp(`^HTTP/1\\.1 ${String(status)} `));
    expect(JSON.parse(body)).toEqual({ code: "bad_request" });
    expect(head.toLowerCase()).toContain("x-content-type-options: nosniff");
    expect(head.toLowerCase()).toContain("cache-control: no-store");
  });
});
