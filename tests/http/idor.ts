// The template for the IDOR test: every route that works on a profile's data
// gets one, with two users. User B tries to reach what user A made, and must
// learn nothing: 404 not_found, as for something that does not exist, and A's
// data unchanged. A's own request must still work, so a route that refuses
// everyone does not pass.
//
// A route that answers everyone with their own data, such as a list of rides
// or the settings, takes the list form: give ownerMarks, texts that only A's
// data holds, such as the ids of A's rides. B's answer is then a 200 that
// holds none of them, and A's data holds all of them. Such a route is never
// marked public, and never answers 404 where 200 belongs.
//
// Use it in a test file as
//   idorSuite("putRide", async () => ({ app, owner, other, request, read, close }));
// The first argument is the operationId of the route: the coverage test looks
// for it, and fails for a route that has no suite.
import type { FastifyInstance, InjectOptions } from "fastify";
import { expect, it } from "vitest";
import { authRoutes } from "../../apps/server/src/auth/routes.ts";
import { type RouteSpec, routesOf } from "../../apps/server/src/http/routes.ts";

// How a request is made as one user: the headers of a signed-in browser, such
// as its session cookie. tests/database/google.ts signs two users in.
export interface Actor {
  headers: Record<string, string>;
}

export interface IdorSetup {
  app: Pick<FastifyInstance, "inject">;
  owner: Actor;
  other: Actor;
  // The request on the owner's data, such as reading, changing or wiping it.
  request: InjectOptions;
  // A request with which the owner reads the data back, to see that it did not
  // change. Leave it out for a request that only reads.
  read?: InjectOptions;
  // The list form: texts only the owner's data holds. They must be in the
  // owner's read, or without one in the owner's own answer, and never in the
  // other user's answer.
  ownerMarks?: string[];
  close?: () => Promise<void>;
}

const as = (actor: Actor, options: InjectOptions): InjectOptions => ({
  ...options,
  headers: { ...options.headers, ...actor.headers },
});

export async function checkIdor({ app, owner, other, request, read, ownerMarks }: IdorSetup): Promise<void> {
  if (ownerMarks) {
    expect(ownerMarks.length, "a mark of the owner's data to look for").toBeGreaterThan(0);
  }
  const before = read ? (await app.inject(as(owner, read))).body : undefined;

  const theirs = await app.inject(as(other, request));
  if (ownerMarks) {
    expect(theirs.statusCode, "another user's list").toBe(200);
    for (const mark of ownerMarks) expect(theirs.body, "another user's list").not.toContain(mark);
  } else {
    expect(theirs.statusCode, "another user's request").toBe(404);
    expect(JSON.parse(theirs.body), "another user's request").toEqual({ code: "not_found" });
  }

  if (read) {
    expect((await app.inject(as(owner, read))).body, "the owner's data after the other user's request").toBe(before);
  }

  const own = await app.inject(as(owner, request));
  expect(own.statusCode, "the owner's own request").toBeLessThan(400);
  if (ownerMarks) {
    const owners = before ?? own.body;
    for (const mark of ownerMarks) expect(owners, "the owner's own list").toContain(mark);
  }
}

export function idorSuite(operationId: string, setup: () => Promise<IdorSetup>): void {
  it(`${operationId}: another user reaches nothing of the owner's`, async () => {
    const context = await setup();
    try {
      await checkIdor(context);
    } finally {
      await context.close?.();
    }
  });
}

// A suite in a comment does not run, and neither does one that is only text
// in a string, such as a made-up source in a test. Other strings are kept, so
// that two slashes in an address do not start a comment.
const commentOrString = /\/\*[\s\S]*?\*\/|\/\/[^\n]*|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|`(?:[^`\\]|\\.)*`/g;
const onlyCode = (source: string) =>
  source.replace(commentOrString, (found) => (found.startsWith("/") || found.includes("idorSuite") ? "" : found));

type Covered = Pick<RouteSpec, "operationId" | "access">;

// The routes the coverage reads: those added with addRoute, and the routes of
// Better Auth that Turfer serves, each with its access. A route of the
// library on a profile's data, such as a list of sessions, needs a suite as
// much as a route of Turfer's own.
export const routesToCover = (app: object, served: readonly Covered[] = authRoutes): Covered[] => [...routesOf(app), ...served];

// The routes that work on a profile's data and have no idorSuite that runs in
// the test sources. The lint refuses .skip and .todo in a test file.
export function uncoveredRoutes(
  routes: readonly Pick<RouteSpec, "operationId" | "access">[],
  testSources: readonly string[],
): string[] {
  const covered = new Set(
    testSources.flatMap((source) =>
      [...onlyCode(source).matchAll(/idorSuite\(\s*"([\w-]+)"/g)].map((match) => match[1]),
    ),
  );
  return routes
    .filter((route) => route.access === "profile" && !covered.has(route.operationId))
    .map((route) => route.operationId);
}
