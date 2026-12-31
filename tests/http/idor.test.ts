// The IDOR template itself: it passes a route that keeps owners apart, fails
// one that does not, and every route on a profile's data needs a suite.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { fastify, type FastifyRequest } from "fastify";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import { buildApp } from "../../apps/server/src/app.ts";
import { authRoutes } from "../../apps/server/src/auth/routes.ts";
import { testConfig } from "../config-fixture.ts";
import { ApiError, useErrorFormat } from "../../apps/server/src/http/errors.ts";
import { addRoute, routesOf } from "../../apps/server/src/http/routes.ts";
import { createLogger } from "../../apps/server/src/logger.ts";
import { checkIdor, idorSuite, routesToCover, uncoveredRoutes, type IdorSetup } from "./idor.ts";

const root = new URL("../../", import.meta.url);
const Note = z.object({ id: z.uuid(), text: z.string() });

// A made-up app with notes. Until sign-in exists (3.1), a test header names
// the user; only this test knows it.
function notesApp({ leaky }: { leaky: boolean }) {
  const notes = new Map<string, { owner: string; text: string }>();
  const userOf = (request: FastifyRequest) => String(request.headers["x-test-user"]);
  const find = (request: FastifyRequest, id: string) => {
    const note = notes.get(id);
    if (!note || (!leaky && note.owner !== userOf(request))) throw new ApiError(404, "not_found");
    return note;
  };

  const app = fastify();
  useErrorFormat(app);
  const params = z.object({ id: z.uuid() });
  addRoute(app, { method: "get", path: "/v1/notes/{id}", operationId: "getNote", access: "profile", params, response: Note },
    ({ params: { id }, request }) => Promise.resolve({ id, text: find(request, id).text }));
  addRoute(app, { method: "put", path: "/v1/notes/{id}", operationId: "putNote", access: "profile", params,
    body: z.object({ text: z.string() }), response: Note },
  ({ params: { id }, body, request }) => {
    find(request, id).text = body.text;
    return Promise.resolve({ id, text: body.text });
  });

  // A list answers everyone, each with their own notes. The leaky one
  // forgets whose they are.
  addRoute(app, { method: "get", path: "/v1/notes", operationId: "listNotes", access: "profile", response: z.array(Note) },
    ({ request }) =>
      Promise.resolve(
        [...notes].filter(([, note]) => leaky || note.owner === userOf(request)).map(([id, note]) => ({ id, text: note.text })),
      ));

  const id = randomUUID();
  notes.set(id, { owner: "a", text: "A's note" });
  notes.set(randomUUID(), { owner: "b", text: "B's note" });
  return { app, id };
}

function listSetup(leaky: boolean): IdorSetup {
  const { app, id } = notesApp({ leaky });
  return {
    app,
    owner: { headers: { "x-test-user": "a" } },
    other: { headers: { "x-test-user": "b" } },
    request: { method: "GET", url: "/v1/notes" },
    ownerMarks: [id],
    close: () => app.close(),
  };
}

function setup(leaky: boolean, method: "GET" | "PUT"): IdorSetup {
  const { app, id } = notesApp({ leaky });
  const url = `/v1/notes/${id}`;
  return {
    app,
    owner: { headers: { "x-test-user": "a" } },
    other: { headers: { "x-test-user": "b" } },
    request: method === "GET" ? { method, url } : { method, url, payload: { text: "Changed by B" } },
    read: { method: "GET", url },
    close: () => app.close(),
  };
}

describe("the IDOR template", () => {
  idorSuite("getNote", () => Promise.resolve(setup(false, "GET")));
  idorSuite("putNote", () => Promise.resolve(setup(false, "PUT")));

  it.each(["GET", "PUT"] as const)("fails a route that lets another user %s the owner's note", async (method) => {
    await expect(checkIdor(setup(true, method))).rejects.toThrow(/another user's request/);
  });

  // A list answers the other user too, with that user's own rows: 200, and
  // not one mark of the owner's in it. The owner still sees all of theirs.
  idorSuite("listNotes", () => Promise.resolve(listSetup(false)));

  it("fails a list that shows another user the owner's rows", async () => {
    await expect(checkIdor(listSetup(true))).rejects.toThrow(/another user's list/);
  });

  it("fails a list that leaves out the owner's own rows", async () => {
    const context = listSetup(false);
    await expect(checkIdor({ ...context, ownerMarks: [randomUUID()] })).rejects.toThrow(/owner's own list/);
  });

  it("fails a list form without a mark to look for, as it would prove nothing", async () => {
    await expect(checkIdor({ ...listSetup(true), ownerMarks: [] })).rejects.toThrow(/mark/);
  });

  it("fails a route that refuses the owner too", async () => {
    const context = setup(false, "GET");
    await expect(checkIdor({ ...context, owner: context.other })).rejects.toThrow(/owner's own request/);
  });
});

describe("IDOR coverage", () => {
  it("names a route on a profile's data without a suite, and skips public routes", () => {
    const routes = [
      { operationId: "getNote", access: "profile" },
      { operationId: "putNote", access: "profile" },
      { operationId: "listNotes", access: "profile" },
      { operationId: "getDashboard", access: "public" },
    ] as const;

    // The list form is the same idorSuite, so the check knows no other name.
    expect(uncoveredRoutes(routes, ['idorSuite("getNote", setup); idorSuite("listNotes", listSetup)'])).toEqual(["putNote"]);
  });

  // A suite that does not run proves nothing. The lint refuses .skip and
  // .todo in a test file; a comment is left out here.
  it.each([
    ["a line comment", '// idorSuite("putNote", setup);'],
    ["a comment behind code", 'const x = 1; // idorSuite("putNote", setup);'],
    ["a block comment", '/*\n  idorSuite("putNote", setup);\n*/'],
  ])("does not count a suite in %s", (_name, source) => {
    expect(uncoveredRoutes([{ operationId: "putNote", access: "profile" }], [source])).toEqual(["putNote"]);
  });

  // Such as the made-up sources in this very file.
  it.each([
    ["double quotes", 'const source = "idorSuite(\\"putNote\\", setup)";'],
    ["single quotes", "const source = 'idorSuite(\"putNote\", setup)';"],
    ["a template", 'const source = `idorSuite("putNote", setup)`;'],
  ])("does not count a suite that is only text in %s", (_name, source) => {
    expect(uncoveredRoutes([{ operationId: "putNote", access: "profile" }], [source])).toEqual(["putNote"]);
  });

  it("still counts a suite next to an address with two slashes in a string", () => {
    const source = 'const url = "http://localhost/x"; idorSuite("putNote", setup);';

    expect(uncoveredRoutes([{ operationId: "putNote", access: "profile" }], [source])).toEqual([]);
  });

  const testSources = () =>
    execFileSync("git", ["ls-files", "--cached", "--others", "--exclude-standard", "tests"], {
      cwd: root,
      encoding: "utf8",
    })
      .split("\n")
      .filter((file) => file.endsWith(".test.ts"))
      .map((file) => readFileSync(new URL(file, root), "utf8"));

  it("finds a suite for every route of the app that works on a profile's data, those of sign-in included", () => {
    const app = buildApp({ logger: createLogger({ write: () => undefined }), config: testConfig() });

    expect(routesToCover(app)).toEqual(expect.arrayContaining([...routesOf(app), ...authRoutes]));
    expect(uncoveredRoutes(routesToCover(app), testSources())).toEqual([]);
  });

  // As step 4.9 would serve the list of sessions of the library: a route of
  // sign-in on a profile's data, without a suite, fails the coverage.
  it("names a route of sign-in on a profile's data that has no suite", () => {
    const app = buildApp({ logger: createLogger({ write: () => undefined }), config: testConfig() });
    const served = [...authRoutes, { method: "GET", path: "/list-sessions", operationId: "listSessions", access: "profile" }] as const;

    expect(uncoveredRoutes(routesToCover(app, served), testSources())).toEqual(["listSessions"]);
  });

  it("knows the access of every route of sign-in that Turfer serves", () => {
    expect(authRoutes.map((route) => [route.method, route.path, route.access])).toEqual([
      ["POST", "/sign-in/social", "public"],
      ["GET", "/callback/google", "public"],
      ["POST", "/sign-out", "session"],
      ["POST", "/sign-up/email", "public"],
    ]);
  });
});
