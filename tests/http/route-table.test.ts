// No route slips past the rules: every address the server answers was added
// with addRoute, or stands on the short list below, and every route added
// with addRoute is in the OpenAPI description. A route added straight on
// Fastify would have no input check, no place in the description and no IDOR
// test, and nothing else would notice.
import { fastify } from "fastify";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { missingFromDescription, routes } from "../../apps/server/src/api/openapi.ts";
import { buildApp } from "../../apps/server/src/app.ts";
import { testConfig } from "../config-fixture.ts";
import { addRoute, routesOf, trackRoutes, untrackedRoutes, type RouteSpec } from "../../apps/server/src/http/routes.ts";
import { createLogger } from "../../apps/server/src/logger.ts";

// What the server answers outside the API: the page, its files and the health
// check, the page again at /app and at every address under it, where the web
// app picks the screen (step 3.4c), and the routes of Better Auth that
// Turfer serves: three since step 3.1, and registration with e-mail and
// password since step 4.1 (Beslissingen 2026-12-31). A new line here is a
// choice to make in review, never a way around addRoute for something that
// reads or writes data.
const outsideApi = [
  "GET /",
  "GET /app",
  "GET /app/*",
  "GET /assets/:name",
  "GET /healthz",
  "GET /v1/auth/callback/google",
  "POST /v1/auth/sign-in/social",
  "POST /v1/auth/sign-out",
  "POST /v1/auth/sign-up/email",
];

const note = {
  method: "get",
  path: "/v1/notes/{id}",
  operationId: "getNote",
  access: "profile",
  params: z.object({ id: z.uuid() }),
  response: z.object({ id: z.uuid() }),
} satisfies RouteSpec;

describe("the route table", () => {
  it("holds only routes added with addRoute, next to the page, its files, the health check and sign-in", async () => {
    const app = buildApp({ logger: createLogger({ write: () => undefined }), config: testConfig() });
    await app.ready();

    expect(untrackedRoutes(app).sort()).toEqual(outsideApi);
    await app.close();
  });

  it("names a route that was added straight on Fastify, also inside a plugin", async () => {
    const app = fastify();
    trackRoutes(app);
    addRoute(app, note, ({ params }) => Promise.resolve({ id: params.id }));
    app.get("/v1/shortcut", () => ({}));
    await app.register((plugin) => {
      plugin.post("/v1/auth/sign-in", () => ({}));
      return Promise.resolve();
    });
    await app.ready();

    expect(untrackedRoutes(app).sort()).toEqual(["GET /v1/shortcut", "POST /v1/auth/sign-in"]);
    await app.close();
  });

  it("knows a route that addRoute added inside a plugin, however deep", async () => {
    const app = fastify();
    trackRoutes(app);
    await app.register(async (plugin) => {
      addRoute(plugin, note, ({ params }) => Promise.resolve({ id: params.id }));
      await plugin.register((inner) => {
        addRoute(inner, { ...note, path: "/v1/deep/{id}", operationId: "getDeep" }, ({ params }) =>
          Promise.resolve({ id: params.id }),
        );
        return Promise.resolve();
      });
    });
    await app.ready();

    expect(untrackedRoutes(app)).toEqual([]);
    expect(routesOf(app).map((spec) => spec.operationId)).toEqual(["getNote", "getDeep"]);
    await app.close();
  });

  // Fastify lets two routes share a method and an address when a constraint
  // such as the host tells them apart. The second one has no input check.
  it("names a route added straight on Fastify at the address of an addRoute route", async () => {
    const app = fastify();
    trackRoutes(app);
    addRoute(app, note, ({ params }) => Promise.resolve({ id: params.id }));
    app.get("/v1/notes/:id", { constraints: { host: "other.test" } }, () => ({}));
    await app.ready();

    expect(untrackedRoutes(app)).toEqual(['GET /v1/notes/:id {"host":"other.test"}']);
    await app.close();
  });

  it("does not count the HEAD route Fastify adds for a GET, and does count one added by hand", async () => {
    const app = fastify();
    trackRoutes(app);
    addRoute(app, note, ({ params }) => Promise.resolve({ id: params.id }));
    app.head("/v1/only-head", () => ({}));
    await app.ready();

    expect(untrackedRoutes(app)).toEqual(["HEAD /v1/only-head"]);
    await app.close();
  });

  // Fastify adds a HEAD route for every GET by itself. One written by hand at
  // the same address is another handler, without the checks of addRoute.
  it("names a HEAD route added by hand at the address of a GET route", async () => {
    const app = fastify();
    trackRoutes(app);
    app.head("/v1/notes/:id", () => ({}));
    addRoute(app, note, ({ params }) => Promise.resolve({ id: params.id }));
    app.get("/page", () => ({}));
    await app.ready();

    expect(untrackedRoutes(app)).toEqual(["HEAD /v1/notes/:id", "GET /page"]);
    await app.close();
  });

  it("refuses to answer for an app whose routes it did not follow", () => {
    expect(() => untrackedRoutes(fastify())).toThrow(/trackRoutes/);
  });
});

describe("the OpenAPI description", () => {
  it("has every route of the app", () => {
    const app = buildApp({ logger: createLogger({ write: () => undefined }), config: testConfig() });

    expect(missingFromDescription(routesOf(app))).toEqual([]);
  });

  it("is served whole: the app has every route it describes", () => {
    const app = buildApp({ logger: createLogger({ write: () => undefined }), config: testConfig() });
    const served = routesOf(app).map((route) => `${route.method} ${route.path} ${route.operationId}`);

    expect(routes.map((route) => `${route.method} ${route.path} ${route.operationId}`).filter((route) => !served.includes(route))).toEqual([]);
  });

  it("names a route it lacks, or knows under another method, address or name", () => {
    const known = { method: "get", path: "/v1/me", operationId: "getMe" } as const;

    expect(missingFromDescription([known])).toEqual([]);
    expect(
      missingFromDescription([
        { ...known, method: "put" },
        { ...known, path: "/v1/myself" },
        { ...known, operationId: "readMe" },
      ]),
    ).toEqual(["PUT /v1/me (getMe)", "GET /v1/myself (getMe)", "GET /v1/me (readMe)"]);
  });
});
