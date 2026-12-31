// The conventions of the API: every route lives under /v1, every input is
// checked with zod, and every error is one body with a code, never a sentence.
import { ApiErrorBody, rule } from "@turfer/core";
import { fastify } from "fastify";
import { afterEach, describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "../../apps/server/src/app.ts";
import { testConfig } from "../config-fixture.ts";
import { ApiError, useErrorFormat } from "../../apps/server/src/http/errors.ts";
import { addRoute, routesOf } from "../../apps/server/src/http/routes.ts";
import { createLogger } from "../../apps/server/src/logger.ts";

const Note = z.object({ id: z.uuid(), text: z.string().max(20) });
const noteId = "6f1c2a1e-5d1b-4f3e-9a51-0c8d7f1e2a3b";

let opened: { close(): Promise<unknown> }[] = [];
let lines: string[] = [];

function testApp() {
  lines = [];
  const app = fastify({ loggerInstance: createLogger({ write: (line) => void lines.push(line) }) });
  opened.push(app);
  useErrorFormat(app);
  addRoute(
    app,
    {
      method: "put",
      path: "/v1/notes/{id}",
      operationId: "putNote",
      access: "public",
      params: z.object({ id: z.uuid() }),
      query: z.object({ dry_run: z.enum(["yes", "no"]).optional() }),
      body: Note.omit({ id: true }),
      response: Note,
    },
    // The extra field stands for a column the client must never see.
    ({ params, body }) => Promise.resolve({ ...body, id: params.id, profile_id: "not-for-the-client" }),
  );
  // A rule of Turfer inside a schema, such as the first day for rides.
  addRoute(
    app,
    {
      method: "put",
      path: "/v1/days/{id}",
      operationId: "putDay",
      access: "public",
      params: z.object({ id: z.uuid() }),
      body: z.object({ day: z.iso.date().refine((day) => day >= "2026-12-01", rule("ride_before_first_day")), count: z.int() }),
      response: z.object({ day: z.string() }),
    },
    ({ body }) => Promise.resolve({ day: body.day }),
  );
  addRoute(
    app,
    { method: "get", path: "/v1/teapot", operationId: "getTeapot", access: "public", response: Note },
    () => Promise.reject(new ApiError(409, "version_conflict")),
  );
  addRoute(
    app,
    { method: "get", path: "/v1/broken", operationId: "getBroken", access: "public", response: Note },
    () => Promise.reject(new Error("Database password is wrong at line 12")),
  );
  return app;
}

afterEach(async () => {
  for (const app of opened) await app.close();
  opened = [];
});

// Every error body has the one shape, and no value in it is a sentence.
function expectErrorBody(body: string) {
  const parsed = ApiErrorBody.safeParse(JSON.parse(body));
  expect(parsed.success, body).toBe(true);
  expect(body).not.toMatch(/[A-Za-z]+ [A-Za-z]+/);
  return JSON.parse(body) as z.infer<typeof ApiErrorBody>;
}

describe("a route under /v1", () => {
  it("gets its checked input and answers with the fields of its response schema only", async () => {
    const response = await testApp().inject({
      method: "PUT",
      url: `/v1/notes/${noteId}?dry_run=no`,
      payload: { text: "Lijn 34" },
    });

    expect(response.statusCode).toBe(200);
    expect(JSON.parse(response.body)).toEqual({ id: noteId, text: "Lijn 34" });
  });

  it("is remembered with its schemas, for the OpenAPI description and the IDOR check", () => {
    expect(routesOf(testApp()).map((route) => route.operationId)).toEqual(["putNote", "putDay", "getTeapot", "getBroken"]);
  });

  it("must start with /v1", () => {
    const outside = { method: "get", path: "/notes", operationId: "x", access: "public", response: Note } as const;

    // @ts-expect-error The type only accepts paths under /v1.
    expect(() => addRoute(fastify(), outside, () => Promise.resolve({ id: noteId, text: "" }))).toThrow(/\/v1/);
  });

  // A large body asks for the session before it waits for its turn
  // (http/limits.ts): a route anyone may call could not.
  it.each([
    ["more bytes", { bytes: 1024 * 1024, values: 1_000 }],
    ["more values", { bytes: 64 * 1024, values: 5_000 }],
  ])("may not take a body with %s than an ordinary one without a session", (_case, bodyLimit) => {
    const open = { method: "post", path: "/v1/open", operationId: "postOpen", access: "public", body: Note, response: Note, bodyLimit } as const;

    expect(() => addRoute(fastify(), open, () => Promise.resolve({ id: noteId, text: "" }))).toThrow(/session/);
  });

  it.each([
    ["a malformed id", `/v1/notes/12`, { text: "ok" }, { in: "params", path: "id", issue: "invalid_format" }],
    ["an unknown option", `/v1/notes/${noteId}?dry_run=maybe`, { text: "ok" }, { in: "query", path: "dry_run", issue: "invalid_value" }],
    ["a text that is too long", `/v1/notes/${noteId}`, { text: "x".repeat(21) }, { in: "body", path: "text", issue: "too_big" }],
    ["a missing field", `/v1/notes/${noteId}`, {}, { in: "body", path: "text", issue: "invalid_type" }],
  ])("refuses %s with validation_failed and the field, as codes", async (_case, url, payload, field) => {
    const response = await testApp().inject({ method: "PUT", url, payload });

    expect(response.statusCode).toBe(400);
    expect(expectErrorBody(response.body)).toEqual({ code: "validation_failed", fields: [field] });
  });
});

describe("a rule of Turfer in a schema", () => {
  it("is refused with the rule's own code, and the field names the rule too", async () => {
    const response = await testApp().inject({ method: "PUT", url: `/v1/days/${noteId}`, payload: { day: "2026-11-30", count: 1 } });

    expect(response.statusCode).toBe(400);
    expect(expectErrorBody(response.body)).toEqual({
      code: "ride_before_first_day",
      fields: [{ in: "body", path: "day", issue: "ride_before_first_day" }],
    });
  });

  it("gives way to validation_failed when other input is wrong as well, and keeps every field", async () => {
    const response = await testApp().inject({ method: "PUT", url: `/v1/days/${noteId}`, payload: { day: "2026-11-30", count: "one" } });

    expect(response.statusCode).toBe(400);
    expect(expectErrorBody(response.body)).toEqual({
      code: "validation_failed",
      fields: [
        { in: "body", path: "day", issue: "ride_before_first_day" },
        { in: "body", path: "count", issue: "invalid_type" },
      ],
    });
  });

  it("lets a day on the line through", async () => {
    const response = await testApp().inject({ method: "PUT", url: `/v1/days/${noteId}`, payload: { day: "2026-12-01", count: 1 } });

    expect(response.statusCode).toBe(200);
  });
});

describe("errors", () => {
  it("carry the status and code a handler chose", async () => {
    const response = await testApp().inject({ method: "GET", url: "/v1/teapot" });

    expect(response.statusCode).toBe(409);
    expect(expectErrorBody(response.body)).toEqual({ code: "version_conflict" });
  });

  it("hide what went wrong inside the server, and log it", async () => {
    const response = await testApp().inject({ method: "GET", url: "/v1/broken" });

    expect(response.statusCode).toBe(500);
    expect(expectErrorBody(response.body)).toEqual({ code: "internal_error" });
    expect(lines.join("")).toContain("line 12");
  });

  it("answer malformed JSON with bad_request", async () => {
    const response = await testApp().inject({
      method: "PUT",
      url: `/v1/notes/${noteId}`,
      headers: { "content-type": "application/json" },
      payload: "{ not json",
    });

    expect(response.statusCode).toBe(400);
    expect(expectErrorBody(response.body)).toEqual({ code: "bad_request" });
  });

  it("answer a body of another type with unsupported_media_type", async () => {
    const response = await testApp().inject({
      method: "PUT",
      url: `/v1/notes/${noteId}`,
      headers: { "content-type": "application/x-www-form-urlencoded" },
      payload: "text=Lijn+34",
    });

    expect(response.statusCode).toBe(415);
    expect(expectErrorBody(response.body)).toEqual({ code: "unsupported_media_type" });
  });

  it("answer a body that is too large with payload_too_large", async () => {
    const response = await testApp().inject({
      method: "PUT",
      url: `/v1/notes/${noteId}`,
      payload: { text: "x".repeat(2 * 1024 * 1024) },
    });

    expect(response.statusCode).toBe(413);
    expect(expectErrorBody(response.body)).toEqual({ code: "payload_too_large" });
  });

  it.each(["/v1/nothing-here", "/no-such-page"])("answer an unknown address such as %s with not_found", async (url) => {
    const response = await testApp().inject({ method: "GET", url });

    expect(response.statusCode).toBe(404);
    expect(expectErrorBody(response.body)).toEqual({ code: "not_found" });
  });

  it("are the same in the real app", async () => {
    const app = buildApp({ logger: createLogger({ write: () => undefined }), config: testConfig() });
    opened.push(app);
    const response = await app.inject({ method: "GET", url: "/v1/anything" });

    expect(response.statusCode).toBe(404);
    expect(expectErrorBody(response.body)).toEqual({ code: "not_found" });
    expect(response.headers["cache-control"]).toBe("no-store");
  });
});
