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

  // A route on a profile's data needs the session cookie; a tool that reads
  // the description knows so, and sends it.
  it("asks for the session cookie on every route on a profile's data, and on no other", () => {
    expect(spec.components.securitySchemes).toEqual({
      session: { type: "apiKey", in: "cookie", name: sessionCookie },
    });
    for (const r of routes) {
      const security = (spec.paths[r.path]?.[r.method] as { security?: unknown } | undefined)?.security;
      expect([r.operationId, security]).toEqual([r.operationId, r.access === "profile" ? [{ session: [] }] : []]);
    }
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
