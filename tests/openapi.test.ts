// The OpenAPI skeleton for /v1 exists in memory only. The description
// belongs in turfer-ops, never in this public repository.
import { execFileSync } from "node:child_process";
import { describe, expect, it } from "vitest";
import { errorCodes } from "@turfer/core";
import { buildOpenApi, routes } from "../apps/server/src/api/openapi.ts";
import { sessionCookie } from "../apps/server/src/auth/auth.ts";

interface Operation {
  responses: Record<string, { content?: unknown }>;
  requestBody?: { content: { "application/json": { schema: { properties: Record<string, unknown> } } } };
}

describe("OpenAPI skeleton", () => {
  const spec = buildOpenApi();
  const operation = (path: string, method: string) => spec.paths[path]?.[method] as Operation | undefined;

  it("is OpenAPI 3.1 with every route under /v1", () => {
    expect(spec.openapi).toBe("3.1.0");
    expect(routes.length).toBeGreaterThanOrEqual(4);
    for (const path of Object.keys(spec.paths)) expect(path).toMatch(/^\/v1\//);
    for (const r of routes) expect(operation(r.path, r.method)).toBeDefined();
  });

  // A route that needs a session says so; a tool that reads the description
  // knows to send the cookie.
  it("asks for the session cookie on every route but a public one", () => {
    expect(spec.components.securitySchemes).toEqual({
      session: { type: "apiKey", in: "cookie", name: sessionCookie },
    });
    for (const r of routes) {
      const security = (spec.paths[r.path]?.[r.method] as { security?: unknown } | undefined)?.security;
      expect([r.operationId, security]).toEqual([r.operationId, r.access === "public" ? [] : [{ session: [] }]]);
    }
  });

  // Every route without a session is a door that anyone can knock on, and
  // makes the server work for someone it does not know. Only the question
  // whether this browser is signed in has to be open. A new public route is
  // a choice, with a limit on requests: this list keeps it from slipping in.
  it("has no public route but the one that says whether this browser is signed in", () => {
    expect(routes.filter((r) => r.access === "public").map((r) => r.operationId)).toEqual(["getSignedIn"]);
  });

  // Rewards and tariffs are shared data: the same for every Turfer, but only
  // a signed-in Turfer needs them.
  it("asks a session for the rewards and the tariffs", () => {
    const access = Object.fromEntries(routes.map((r) => [r.operationId, r.access]));
    expect([access["listRewards"], access["getTariffs"]]).toEqual(["session", "session"]);
  });

  it("names the cookie that sign-in really sets", () => {
    expect(sessionCookie).toBe("__Host-turfer.session_token");
  });

  it("names no server, host or address", () => {
    expect(spec).not.toHaveProperty("servers");
    expect(JSON.stringify(spec)).not.toMatch(/:\/\//);
  });

  it("answers an error with a code from a fixed list, never a sentence", () => {
    for (const r of routes) {
      // Every status the error handler can answer with, 403 for a foreign Origin.
      for (const status of ["400", "401", "403", "404", "409", "413", "415", "500"]) {
        expect(JSON.stringify(operation(r.path, r.method)?.responses[status]?.content)).toContain(
          JSON.stringify(errorCodes),
        );
      }
    }
  });

  // server_busy: a large body whose account has one on its way already, or
  // that finds the queue for the turn full (http/limits.ts).
  it("names 503 for the routes that take a large body, and only for those", () => {
    const busy = routes.filter((r) => operation(r.path, r.method)?.responses["503"] !== undefined).map((r) => r.operationId);

    expect(busy).toEqual(["previewImport", "postImport"]);
    expect(errorCodes).toContain("server_busy");
  });

  it("asks a ride's day as a date and its times as on the clock, plus the version a write builds on", () => {
    const props = operation("/v1/rides/{id}", "put")?.requestBody?.content["application/json"].schema.properties;
    // Hours 00 to 23 and minutes, nothing else: 24:00 or 7u42 never reaches the database.
    expect(JSON.stringify(props?.["planned_departure"])).toContain(JSON.stringify("^(?:[01]\\d|2[0-3]):[0-5]\\d$"));
    expect(JSON.stringify(props?.["service_date"])).toContain('"format":"date"');
    expect(props).toHaveProperty("base_version");
  });

  it("is not a file anywhere in the repository", () => {
    const tracked = execFileSync("git", ["ls-files"], { encoding: "utf8" }).split("\n");
    expect(tracked.filter((f) => /openapi|swagger/i.test(f) && /\.(json|ya?ml)$/i.test(f))).toEqual([]);
  });
});
