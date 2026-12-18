// Every route of the API is added here: under /v1, with zod schemas for its
// input and its answer. Input that breaks a rule never reaches the handler,
// and the answer carries only the fields of its schema, so a column the
// client must not see cannot slip out. The OpenAPI description is built from
// the same specs, and the IDOR coverage test reads them.
import type { FieldIssue } from "@turfer/core";
import type { FastifyBaseLogger, FastifyInstance, FastifyRequest, RawServerDefault } from "fastify";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { ApiError } from "./errors.ts";

// A Fastify app, whichever logger it was made with.
export type AnyApp<L extends FastifyBaseLogger = FastifyBaseLogger> = FastifyInstance<
  RawServerDefault,
  IncomingMessage,
  ServerResponse,
  L
>;

export interface RouteSpec {
  method: "get" | "post" | "put" | "patch" | "delete";
  // In OpenAPI style: /v1/rides/{id}.
  path: `/v1/${string}`;
  operationId: string;
  // "profile": works on the data of the signed-in profile, so it needs an IDOR
  // test with two users. "public": the same for everyone.
  access: "profile" | "public";
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  response: z.ZodType;
}

type Output<T> = T extends z.ZodType ? z.output<T> : undefined;

export interface RouteInput<S extends RouteSpec> {
  params: Output<S["params"]>;
  query: Output<S["query"]>;
  body: Output<S["body"]>;
  request: FastifyRequest;
}

export type Handler<S extends RouteSpec> = (input: RouteInput<S>) => Promise<z.input<S["response"]>>;

const registry = new WeakMap<object, RouteSpec[]>();

// Every route Fastify itself knows, as "GET /v1/rides/:id": also one that was
// added without addRoute, in a plugin or by a library.
const table = new WeakMap<object, string[]>();

const fastifyUrl = (path: string) => path.replace(/\{(\w+)\}/g, ":$1");

// Call this before the first route is added. Fastify then reports every
// route, and untrackedRoutes can tell which ones went past addRoute.
export function trackRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>): void {
  const seen: string[] = [];
  table.set(app, seen);
  app.addHook("onRoute", (route) => {
    for (const method of [route.method].flat()) {
      seen.push(`${method.toUpperCase()} ${route.url}`);
    }
  });
}

// The routes that were not added with addRoute. Such a route has no input
// check, no place in the OpenAPI description and no IDOR test, so a test
// allows only the few that are meant to be outside the API.
export function untrackedRoutes(app: object): string[] {
  const seen = table.get(app);
  if (!seen) {
    throw new Error("Call trackRoutes on the app before adding routes");
  }
  const added = new Set(routesOf(app).map((spec) => `${spec.method.toUpperCase()} ${fastifyUrl(spec.path)}`));
  return seen.filter((route) => {
    // Fastify answers HEAD for every GET by itself.
    const sameAsGet = route.startsWith("HEAD ") && seen.includes(route.replace("HEAD ", "GET "));
    return !sameAsGet && !added.has(route);
  });
}

export function routesOf(app: object): readonly RouteSpec[] {
  return registry.get(app) ?? [];
}

function check(where: FieldIssue["in"], schema: z.ZodType | undefined, value: unknown, issues: FieldIssue[]) {
  if (!schema) return undefined;
  const result = schema.safeParse(value ?? {});
  if (result.success) return result.data;
  for (const issue of result.error.issues) {
    issues.push({ in: where, path: issue.path.join("."), issue: issue.code });
  }
  return undefined;
}

export function addRoute<S extends RouteSpec, L extends FastifyBaseLogger>(app: AnyApp<L>, spec: S, handler: Handler<S>): void {
  if (!/^\/v1\/[\w{}/-]+$/.test(spec.path)) {
    throw new Error(`Every route lives under /v1: ${spec.path}`);
  }
  registry.set(app, [...routesOf(app), spec]);

  app.route({
    method: spec.method.toUpperCase(),
    url: fastifyUrl(spec.path),
    handler: async (request) => {
      const issues: FieldIssue[] = [];
      const params = check("params", spec.params, request.params, issues);
      const query = check("query", spec.query, request.query, issues);
      const body = check("body", spec.body, request.body, issues);
      if (issues.length > 0) {
        throw new ApiError(400, "validation_failed", issues);
      }
      const answer = await handler({ params, query, body, request } as RouteInput<S>);
      return spec.response.parse(answer);
    },
  });
}
