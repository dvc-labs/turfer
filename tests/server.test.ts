import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import type { FastifyInstance } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "../apps/server/src/app.ts";
import { createLogger } from "../apps/server/src/logger.ts";

const fontFolder = new URL("../apps/web/src/assets/fonts/", import.meta.url);

let app: FastifyInstance | undefined;
let lines: string[] = [];

function start() {
  lines = [];
  app = buildApp({ logger: createLogger({ write: (line) => void lines.push(line) }) });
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

async function stylesheet() {
  const page = await get("/");
  const link = assetLinks(page.body).find((asset) => asset.endsWith(".css"));
  if (link === undefined) {
    throw new Error("The page links no stylesheet");
  }
  return { link, response: await app!.inject({ method: "GET", url: link }) };
}

describe("security headers", () => {
  it.each(["/", "/healthz", "/no-such-page"])("are on every response, such as %s", async (url) => {
    const { headers } = await get(url);

    expect(headers["content-security-policy"]).toBeDefined();
    expect(headers["strict-transport-security"]).toBe("max-age=31536000");
    expect(headers["x-content-type-options"]).toBe("nosniff");
    expect(headers["referrer-policy"]).toBe("no-referrer");
    expect(headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(headers["x-robots-tag"]).toBe("noindex");
  });

  it("allow only this site, and no inline code", async () => {
    const policy = String((await get("/")).headers["content-security-policy"]);
    const directives = new Map(
      policy.split(";").map((part) => {
        const [name = "", ...values] = part.trim().split(/\s+/);
        return [name, values.join(" ")] as const;
      }),
    );

    expect(directives.get("default-src")).toBe("'none'");
    expect(directives.get("font-src")).toBe("'self'");
    expect(directives.get("style-src")).toBe("'self'");
    expect(directives.get("frame-ancestors")).toBe("'none'");
    expect(directives.get("base-uri")).toBe("'none'");
    expect(directives.get("form-action")).toBe("'none'");
    expect(policy).not.toContain("unsafe");
    expect(policy).not.toMatch(/https?:|\*/);
  });

  it("do not tell which server software answers", async () => {
    const { headers } = await get("/");

    expect(headers["x-powered-by"]).toBeUndefined();
    expect(headers["server"]).toBeUndefined();
  });
});

describe("the coming-soon page", () => {
  it("is Dutch HTML that search engines leave alone", async () => {
    const { statusCode, headers, body } = await get("/");

    expect(statusCode).toBe(200);
    expect(headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(body).toMatch(/^<!doctype html>/i);
    expect(body).toContain('<html lang="nl">');
    expect(body).toContain('<meta name="robots" content="noindex">');
  });

  it("carries the footnote about De Lijn", async () => {
    expect((await get("/")).body).toContain("Niet van of verbonden aan De Lijn");
  });

  it("may be cached briefly, as a public page", async () => {
    expect((await get("/")).headers["cache-control"]).toBe("public, max-age=300");
  });

  it("has no script and no inline style", async () => {
    const { body } = await get("/");

    expect(body).not.toMatch(/<script|<style|\sstyle=/i);
  });

  it("links only to files of this site", async () => {
    const { body } = await get("/");

    expect(body).not.toMatch(/(src|href)="(?!\/)/);
  });

  it("preloads one font only: the title, above the fold", async () => {
    const { body } = await get("/");
    const preloads = [...body.matchAll(/<link rel="preload"[^>]*>/g)].map(([tag]) => tag);

    expect(preloads).toHaveLength(1);
    expect(preloads[0]).toMatch(/href="\/assets\/barlow-condensed-700\.[0-9a-f]{12}\.woff2"/);
    expect(preloads[0]).toContain('as="font"');
    expect(preloads[0]).toContain('type="font/woff2"');
    // Fonts are always fetched in CORS mode, so the preload has to be too.
    expect(preloads[0]).toContain("crossorigin");
  });
});

describe("the stylesheet", () => {
  it("is served with a hash in its name and kept for a year", async () => {
    const { link, response } = await stylesheet();
    const hash = createHash("sha256").update(response.body).digest("hex").slice(0, 12);

    expect(link).toBe(`/assets/coming-soon.${hash}.css`);
    expect(response.statusCode).toBe(200);
    expect(response.headers["content-type"]).toBe("text/css; charset=utf-8");
    expect(response.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
  });

  it("declares every font with font-display: swap", async () => {
    const { response } = await stylesheet();
    const faces = response.body.match(/@font-face\s*{[^}]*}/g) ?? [];

    expect(faces).toHaveLength(7);
    for (const face of faces) {
      expect(face).toContain("font-display: swap");
      expect(face).toMatch(/src: url\("\/assets\/barlow[\w-]*\.[0-9a-f]{12}\.woff2"\) format\("woff2"\)/);
    }
  });

  it("uses Barlow Condensed for titles and Barlow for text", async () => {
    const { body } = (await stylesheet()).response;

    expect(body).toMatch(/font-family: "Barlow Condensed"/);
    expect(body).toMatch(/font-family: "Barlow"/);
  });

  it("keeps its colours in variables", async () => {
    const { body } = (await stylesheet()).response;
    const outsideRoot = body.replace(/:root\s*{[^}]*}/, "");

    expect(body).toMatch(/:root\s*{[^}]*--[\w-]+: #/);
    expect(outsideRoot).not.toMatch(/#[0-9a-f]{3,8}\b/i);
  });
});

describe("the fonts", () => {
  it("are served from this site, as they are in the repository, for a year", async () => {
    const { response } = await stylesheet();
    const links = assetLinks(response.body).filter((link) => link.endsWith(".woff2"));

    expect(links).toHaveLength(7);
    for (const link of links) {
      const [, name = "", hash = ""] = /^\/assets\/([\w-]+)\.([0-9a-f]{12})\.woff2$/.exec(link) ?? [];
      const file = readFileSync(new URL(`${name}.woff2`, fontFolder));
      const font = await app!.inject({ method: "GET", url: link });

      expect(hash).toBe(createHash("sha256").update(file).digest("hex").slice(0, 12));
      expect(font.statusCode).toBe(200);
      expect(font.headers["content-type"]).toBe("font/woff2");
      expect(font.headers["cache-control"]).toBe("public, max-age=31536000, immutable");
      expect(font.rawPayload.equals(file)).toBe(true);
    }
  });

  it.each([
    "/assets/barlow-400.000000000000.woff2",
    "/assets/barlow-400.woff2",
    "/assets/OFL.txt",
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
