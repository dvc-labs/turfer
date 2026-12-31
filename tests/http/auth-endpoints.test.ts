// The way into the library: every endpoint of Better Auth is open on purpose
// (authRoutes) or closed with a reason (auth-endpoints.ts), and the library's
// own checks of Origin and CSRF stay on, also in the tests. The routes of
// sign-in themselves are tried against a real database in
// tests/database/sign-in.test.ts.
import { betterAuth } from "better-auth";
import { Pool } from "pg";
import { afterAll, describe, expect, it } from "vitest";
import { buildApp } from "../../apps/server/src/app.ts";
import { authBasePath, authOptions } from "../../apps/server/src/auth/auth.ts";
import { authRoutes } from "../../apps/server/src/auth/routes.ts";
import { routesOf, untrackedRoutes } from "../../apps/server/src/http/routes.ts";
import { createLogger } from "../../apps/server/src/logger.ts";
import { testConfig } from "../config-fixture.ts";
import { type Endpoint, closedEndpoints, libraryEndpoints, libraryOfTheApp, samePlace, unplaced } from "./auth-endpoints.ts";

const library = libraryOfTheApp();
const endpoints = libraryEndpoints(library);
const app = buildApp({ logger: createLogger({ write: () => undefined }), config: testConfig() });

afterAll(() => app.close());

describe("the endpoints of Better Auth", () => {
  it("are all known: the library has the routes the list places", () => {
    expect(endpoints.length).toBeGreaterThan(20);
    expect(endpoints.map(({ method, key }) => `${method} ${key}`)).toEqual(expect.arrayContaining(Object.keys(closedEndpoints)));
  });

  it("each stand on authRoutes or on the closed list, with a reason", () => {
    expect(unplaced(endpoints, authRoutes, closedEndpoints)).toEqual([]);
  });

  it("stand on one list only", () => {
    const open = authRoutes.map((route) => `${route.method} ${route.operationId}`);

    expect(open.filter((name) => name in closedEndpoints)).toEqual([]);
  });

  it("open on authRoutes under the key, method and path the library gives them", () => {
    for (const route of authRoutes) {
      const endpoint = endpoints.find(({ key, method }) => key === route.operationId && method === route.method);
      expect(endpoint, route.operationId).toBeDefined();
      expect(samePlace(endpoint?.path ?? "", route.path), route.operationId).toBe(true);
    }
  });

  // As a plugin or an update would add one: the test above then fails until
  // the new endpoint is placed.
  it("fail the list for an endpoint that stands on neither", () => {
    const added: Endpoint[] = [...endpoints, { key: "sendVerificationOTP", method: "POST", path: "/email-otp/send-verification-otp" }];

    expect(unplaced(added, authRoutes, closedEndpoints)).toEqual(["POST sendVerificationOTP"]);
    expect(unplaced(endpoints, authRoutes, { ...closedEndpoints, "GET ok": " " })).toEqual(["GET ok"]);
  });

  // Two paths name the same address when they have as many parts, and each
  // pair of parts is the same word or holds a part that varies, wherever it
  // stands.
  it.each([
    ["/v1/auth/callback/:id", "/v1/auth/{kind}/google", true],
    ["/v1/auth/callback/:id", "/v1/auth/callback/google", true],
    ["/v1/auth/:a/:b", "/v1/auth/callback/google", true],
    ["/v1/auth/callback/:id", "/v1/auth/callback/google/more", false],
    ["/v1/auth/callback/:id", "/v1/auth/sign-in/google", false],
    ["/v1/auth/ok", "/v1/auth/OK", false],
  ] as const)("take %s and %s for one address: %s", (one, other, same) => {
    expect([samePlace(one, other), samePlace(other, one)]).toEqual([same, same]);
  });

  // An own route with the name or the address of an endpoint of the library
  // could be taken for it: by a list that places endpoints by their key, by
  // the IDOR coverage that finds a suite by its name, or by whoever reads the
  // route table.
  it("share neither their key nor their path with a route of Turfer's own", async () => {
    await app.ready();
    const served = new Set(authRoutes.map((route) => `${route.method} ${authBasePath}${route.path}`));
    const own = [
      ...routesOf(app).map((route) => ({ name: route.operationId, path: route.path })),
      ...untrackedRoutes(app)
        .filter((label) => !served.has(label))
        .map((label) => ({ name: label, path: label.split(" ")[1] ?? "" })),
    ];
    const keys = new Set(endpoints.map(({ key }) => key));

    expect(own.length).toBeGreaterThan(20);
    expect(own.filter(({ name }) => keys.has(name)).map(({ name }) => name)).toEqual([]);
    expect(own.filter(({ path }) => endpoints.some((endpoint) => samePlace(`${authBasePath}${endpoint.path}`, path)))).toEqual([]);
  });
});

// Finding L17 of the D2 review of step 3.8b. Better Auth switches its own
// check of the Origin of a request off in a test run: when NODE_ENV is test,
// or TEST holds anything but "false", as vitest sets both. Its CSRF check
// follows the Origin check unless it is set itself. So the tests ran without
// a lock that production has. Turfer sets both itself.
describe("the library's own checks of Origin and CSRF", () => {
  it("stay on under vitest", async () => {
    const context = await library.$context;

    expect(process.env["TEST"]).toBe("true");
    expect([context.skipOriginCheck, context.skipCSRFCheck]).toEqual([false, false]);
    // Set by Turfer itself, both: today the CSRF check follows the Origin
    // check, but only as long as the library keeps that default.
    expect(context.options.advanced).toMatchObject({ disableOriginCheck: false, disableCSRFCheck: false });
  });

  // A request straight at the library asks the database first (its check of
  // the schema): tests/database/sign-in.test.ts tries it with a session.

  // Why Turfer sets them: left to the library, both are off in a test run.
  it("are off in a test run by the library's own default, which Turfer does not use", async () => {
    const options = authOptions({
      config: testConfig(),
      pool: new Pool({ connectionString: testConfig().AUTH_DATABASE_URL }),
      logger: createLogger({ write: () => undefined }),
    });
    const advanced = Object.fromEntries(
      Object.entries(options.advanced).filter(([name]) => name !== "disableOriginCheck" && name !== "disableCSRFCheck"),
    );
    const context = await betterAuth({ ...options, advanced }).$context;

    expect(context.skipOriginCheck).toBe(true);
  });
});
