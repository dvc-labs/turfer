// Every route of the API is added here: under /v1, with zod schemas for its
// input and its answer. Input that breaks a rule never reaches the handler,
// and the answer carries only the fields of its schema, so a column the
// client must not see cannot slip out. The OpenAPI description is built from
// the same specs, and the IDOR coverage test reads them.
import { type FieldIssue, type RuleCode, ruleOf } from "@turfer/core";
import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest, RawServerDefault } from "fastify";
import type { IncomingMessage, ServerResponse } from "node:http";
import { z } from "zod";
import { ApiError } from "./errors.ts";
import { type BodyLimit, routeBodyLimit, takesLargeBodies } from "./limits.ts";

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
  // test with two users. "session": reaches no profile's data, such as the
  // rewards and tariffs that are the same for everyone, but only a signed-in
  // Turfer needs it, so it asks for the session too. "public": needs no
  // session, and is only whether this browser is signed in. A test keeps the
  // public routes to that one: every route without a session is a door that
  // anyone can knock on.
  access: "profile" | "session" | "public";
  params?: z.ZodObject;
  query?: z.ZodObject;
  body?: z.ZodType;
  response: z.ZodType;
  // What a body may hold, for a route that takes more than an ordinary
  // write, such as an import (http/limits.ts). Only one such body is read at
  // a time.
  bodyLimit?: BodyLimit;
}

type Output<T> = T extends z.ZodType ? z.output<T> : undefined;

export interface RouteInput<S extends RouteSpec> {
  params: Output<S["params"]>;
  query: Output<S["query"]>;
  body: Output<S["body"]>;
  request: FastifyRequest;
  // For headers only, such as a renewed session cookie. The answer itself is
  // what the handler returns.
  reply: FastifyReply;
}

export type Handler<S extends RouteSpec> = (input: RouteInput<S>) => Promise<z.input<S["response"]>>;

const registry = new WeakMap<object, RouteSpec[]>();

// addRoute puts this mark on its routes. Nothing else can: it is not exported.
const viaAddRoute = Symbol("addRoute");
// And the access of the route, for askSessionFirst.
const routeAccess = Symbol("access");

interface SeenRoute {
  // As "GET /v1/rides/:id", with its constraints behind it if it has any.
  label: string;
  marked: boolean;
}

// Every route Fastify itself knows: also one that was added without addRoute,
// in a plugin or by a library.
const table = new WeakMap<object, SeenRoute[]>();

const fastifyUrl = (path: string) => path.replace(/\{(\w+)\}/g, ":$1");

// Call this before the first route is added. Fastify then reports every
// route, and untrackedRoutes can tell which ones went past addRoute.
export function trackRoutes<L extends FastifyBaseLogger>(app: AnyApp<L>): void {
  const seen: SeenRoute[] = [];
  table.set(app, seen);
  app.addHook("onRoute", (route) => {
    // Fastify answers HEAD for every GET by itself, with the handler of that
    // GET. A HEAD route written by hand is another handler, and counts.
    if (route.isGeneratedHeadRoute) return;
    const config: object = route.config ?? {};
    const hasConstraints = route.constraints && Object.keys(route.constraints).length > 0;
    const constraints = hasConstraints ? ` ${JSON.stringify(route.constraints)}` : "";
    for (const method of [route.method].flat()) {
      seen.push({ label: `${method.toUpperCase()} ${route.url}${constraints}`, marked: viaAddRoute in config });
    }
  });
}

// The routes that were not added with addRoute. Such a route has no input
// check, no place in the OpenAPI description and no IDOR test, so a test
// allows only the few that are meant to be outside the API. Each route is
// judged by its own mark, not by its address: Fastify lets two routes share
// a method and an address when a constraint tells them apart.
export function untrackedRoutes(app: object): string[] {
  const seen = table.get(app);
  if (!seen) {
    throw new Error("Call trackRoutes on the app before adding routes");
  }
  return seen.filter((route) => !route.marked).map((route) => route.label);
}

export function routesOf(app: object): readonly RouteSpec[] {
  return registry.get(app) ?? [];
}

// Inside a plugin Fastify hands out a new instance that inherits from the app,
// also when plugins are nested. A route added there belongs to the app too.
function withApp(instance: object): object[] {
  const owners = [instance];
  let parent: unknown = Object.getPrototypeOf(instance);
  while (typeof parent === "object" && parent !== null) {
    if (table.has(parent)) owners.push(parent);
    parent = Object.getPrototypeOf(parent);
  }
  return owners;
}

interface Issues {
  fields: FieldIssue[];
  // The rules of Turfer among them, such as the first day for rides.
  rules: RuleCode[];
  // Input that is simply wrong, such as a field of the wrong type.
  plain: number;
}

// An answer names at most this many fields: enough to see what is wrong,
// and never an answer larger than the request (a list of 10,000 broken
// choices gave one of some 7 MB).
const mostFields = 100;

function check(where: FieldIssue["in"], schema: z.ZodType | undefined, value: unknown, issues: Issues) {
  if (!schema) return undefined;
  let result;
  try {
    result = schema.safeParse(value ?? {});
  } catch {
    // zod lists every broken field; a great many of them made it run out of
    // stack (review of step 3.8). Wrong input, not a fault of the server.
    issues.plain++;
    issues.fields.push({ in: where, path: "", issue: "too_complex" });
    return undefined;
  }
  if (result.success) return result.data;
  for (const issue of result.error.issues.slice(0, mostFields)) {
    const broken = ruleOf(issue);
    if (broken) issues.rules.push(broken);
    else issues.plain++;
    issues.fields.push({ in: where, path: issue.path.join("."), issue: broken ?? issue.code });
  }
  return undefined;
}

// A broken rule of Turfer is answered with its own code, so that the client
// knows which rule. Input that is wrong in another way as well comes first:
// validation_failed, with every field.
function refusal(issues: Issues) {
  const code = issues.plain === 0 && issues.rules[0] ? issues.rules[0] : "validation_failed";
  return new ApiError(400, code, issues.fields);
}

export interface RawInput {
  params: unknown;
  query: unknown;
  body: unknown;
}

// The input of a request, checked against its route: the path, the query
// and the body together, after the limits on its body and the session
// (askSessionFirst), before the work of the route. The played API of the web
// tests checks with this same function, in the same order, so that it
// refuses exactly what the server refuses.
export function checkedInput<S extends RouteSpec>(spec: S, raw: RawInput): Pick<RouteInput<S>, "params" | "query" | "body"> {
  const issues: Issues = { fields: [], rules: [], plain: 0 };
  const params = check("params", spec.params, raw.params, issues);
  const query = check("query", spec.query, raw.query, issues);
  const body = check("body", spec.body, raw.body, issues);
  if (issues.fields.length > 0) {
    throw refusal(issues);
  }
  return { params, query, body } as Pick<RouteInput<S>, "params" | "query" | "body">;
}

// A body checked against a schema of its own, as checkedInput checks one, for
// a route outside addRoute: registration (auth/sign-up.ts).
export function checkedBody<T>(schema: z.ZodType<T>, body: unknown): T {
  const issues: Issues = { fields: [], rules: [], plain: 0 };
  const checked = check("body", schema, body, issues) as T | undefined;
  if (issues.fields.length > 0 || checked === undefined) throw refusal(issues);
  return checked;
}

export function addRoute<S extends RouteSpec, L extends FastifyBaseLogger>(app: AnyApp<L>, spec: S, handler: Handler<S>): void {
  if (!/^\/v1\/[\w{}/-]+$/.test(spec.path)) {
    throw new Error(`Every route lives under /v1: ${spec.path}`);
  }
  // A large body asks for the session before it waits for its turn
  // (limits.ts), so a route without one cannot take it.
  if (spec.access === "public" && spec.bodyLimit !== undefined && takesLargeBodies(spec.bodyLimit)) {
    throw new Error(`A route without a session takes no body larger than an ordinary one: ${spec.path}`);
  }
  for (const owner of withApp(app)) {
    registry.set(owner, [...routesOf(owner), spec]);
  }

  app.route({
    method: spec.method.toUpperCase(),
    url: fastifyUrl(spec.path),
    config: { [viaAddRoute]: true, [routeAccess]: spec.access, ...(spec.bodyLimit === undefined ? {} : { [routeBodyLimit]: spec.bodyLimit }) },
    ...(spec.bodyLimit === undefined ? {} : { bodyLimit: spec.bodyLimit.bytes }),
    handler: async (request, reply) => {
      const input = checkedInput(spec, { params: request.params, query: request.query, body: request.body });
      const answer = await handler({ ...input, request, reply });
      return spec.response.parse(answer);
    },
  });
}

// A route that needs a session asks for it before its input is checked: a
// visitor without a session gets 401 unauthenticated, never which fields a
// route takes (review of phase 3; the input used to come first). The limits
// on a body (limits.ts) still come before it: they need no database, so a
// body that is too large, too deep or too slow is refused without a question
// to it. A large body (an import) is the exception: it asks for the session
// before its turn (limitBodies), and this asks again from the same answer.
// Call this before the first route is added.
export function askSessionFirst<L extends FastifyBaseLogger>(
  app: AnyApp<L>,
  signedIn: (request: FastifyRequest, reply: FastifyReply) => Promise<unknown>,
): void {
  app.addHook("preValidation", async (request, reply) => {
    const config: object = request.routeOptions.config ?? {};
    if (routeAccess in config && config[routeAccess] !== "public") await signedIn(request, reply);
  });
}
